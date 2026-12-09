import { lstat, mkdir, rm } from "node:fs/promises";
import { dirname, isAbsolute, join, relative, resolve } from "node:path";
import { resolveActiveAdapters } from "../agents/detect";
import { resolveAgentGlobalSkillsDir } from "../agents/capabilities";
import { formatCanonicalSkillId } from "../core/addressing";
import { computeTreeDigest } from "../core/digest";
import { KaskError } from "../core/errors";
import { syncGitInfoExclude } from "../core/git-exclude";
import {
  getProjectLockPath,
  getProjectSkillsDir,
  getProjectStatePath,
  getTreeDir,
} from "../core/paths";
import { registerKnownProject } from "../vault/catalog";
import {
  atomicReplaceWithCopy,
  atomicReplaceWithSymlink,
  checkDestinationOwnership,
  cleanupEmptyCreatedDirs,
  ensureDirTrackingCreated,
  makeStateKey,
  readProjectState,
  resolveStateKeyPath,
  writeJsonAtomic,
  type OwnershipConflict,
} from "./io";
import { buildManualProjection, buildRouterProjection } from "./projections";
import type {
  DeliveryMode,
  KaskConfig,
  ManagedPathRecord,
  ProjectLock,
  ProjectState,
  RuntimeEnv,
} from "../types";

interface DesiredDestination {
  stateKey: string;
  absPath: string;
  entryId: string;
  kind: "symlink" | "copy" | "projection";
  sourceDir: string;
  symlinkTarget?: string;
  adapter?: string;
  expectedDigest?: string;
}

export interface ReconcileResult {
  lock: ProjectLock;
  state: ProjectState;
  adapters: string[];
  warnings: string[];
  installedPaths: string[];
  removedPaths: string[];
}

export async function reconcileProject(options: {
  scopeRoot: string;
  globalScope: boolean;
  nextLock: ProjectLock;
  config: KaskConfig;
  force?: boolean | undefined;
  writeLockfile?: boolean | undefined;
  env?: RuntimeEnv | undefined;
}) {
  const env = options.env ?? process.env;
  const { scopeRoot, globalScope, nextLock, config } = options;
  const force = options.force ?? false;
  const writeLockfile = options.writeLockfile ?? true;

  const currentState = await readProjectState(scopeRoot);

  const adapters = await resolveActiveAdapters(config, globalScope, env);

  const warnings: string[] = [];

  const desired = new Map<string, DesiredDestination>();
  const publicNamesSeen = new Map<string, string>();

  function registerCanonicalAndAdapters(params: {
    publicName: string;
    entryId: string;
    kind: "symlink" | "copy" | "projection";
    sourceDir: string;
    delivery: DeliveryMode;
    expectedDigest?: string;
  }) {
    const existingOwner = publicNamesSeen.get(params.publicName);

    if (existingOwner && existingOwner !== params.entryId) {
      throw new KaskError(
        "COLLISION",
        `Public skill name "${params.publicName}" collides between "${existingOwner}" and "${params.entryId}". Use --name to disambiguate.`,
        { details: { publicName: params.publicName, existingOwner, entryId: params.entryId } },
      );
    }

    publicNamesSeen.set(params.publicName, params.entryId);

    const canonicalAbs = join(getProjectSkillsDir(scopeRoot), params.publicName);
    const canonicalKey = makeStateKey(scopeRoot, canonicalAbs);
    const canonicalKind = params.delivery === "copy" ? "copy" : params.kind;

    desired.set(canonicalKey, {
      stateKey: canonicalKey,
      absPath: canonicalAbs,
      entryId: params.entryId,
      kind: canonicalKind,
      sourceDir: params.sourceDir,
      ...(canonicalKind === "copy" ? {} : { symlinkTarget: params.sourceDir }),
      ...(params.expectedDigest !== undefined ? { expectedDigest: params.expectedDigest } : {}),
    });

    for (const adapter of adapters) {
      const adapterBaseDir = globalScope
        ? resolveAgentGlobalSkillsDir(adapter, env)
        : join(scopeRoot, adapter.projectDir);

      if (!adapterBaseDir) continue;

      if (resolve(adapterBaseDir) === resolve(getProjectSkillsDir(scopeRoot))) continue;

      const adapterAbs = join(adapterBaseDir, params.publicName);
      const adapterKey = makeStateKey(scopeRoot, adapterAbs);
      const relTarget = relative(dirname(adapterAbs), canonicalAbs);

      desired.set(adapterKey, {
        stateKey: adapterKey,
        absPath: adapterAbs,
        entryId: params.entryId,
        kind: "symlink",
        sourceDir: canonicalAbs,
        symlinkTarget: relTarget,
        adapter: adapter.id,
      });
    }
  }

  for (const entry of nextLock.entries) {
    if (entry.kind === "skill") {
      if (entry.mode === "manual") {
        const proj = await buildManualProjection({
          treeDigest: entry.treeDigest,
          publicName: entry.publicName,
          env,
        });

        registerCanonicalAndAdapters({
          publicName: entry.publicName,
          entryId: entry.id,
          kind: "projection",
          sourceDir: proj.dir,
          delivery: entry.delivery,
          expectedDigest: proj.digest,
        });
      } else {
        const treeDir = getTreeDir(entry.treeDigest, env);

        registerCanonicalAndAdapters({
          publicName: entry.publicName,
          entryId: entry.id,
          kind: "symlink",
          sourceDir: treeDir,
          delivery: entry.delivery,
          expectedDigest: entry.treeDigest,
        });
      }
    } else if (entry.kind === "pack") {
      const proj = await buildRouterProjection({
        strategy: entry.routerStrategy,
        publicName: entry.publicName,
        repoLabel: entry.id,
        members: entry.members,
        upstreamRouterSkill: entry.upstreamRouterSkill,
        env,
      });

      entry.projectionDigest = proj.digest;

      warnings.push(...proj.warnings);

      registerCanonicalAndAdapters({
        publicName: entry.publicName,
        entryId: entry.id,
        kind: "projection",
        sourceDir: proj.dir,
        delivery: entry.delivery,
        expectedDigest: proj.digest,
      });

      for (const member of entry.members) {
        if (!member.promoted) continue;

        const memberTreeDir = getTreeDir(member.treeDigest, env);

        registerCanonicalAndAdapters({
          publicName: member.name,
          entryId: formatCanonicalSkillId(entry.id, member.name),
          kind: "symlink",
          sourceDir: memberTreeDir,
          delivery: entry.delivery,
          expectedDigest: member.treeDigest,
        });
      }
    }
  }

  const staleKeys = Object.keys(currentState.managed).filter((key) => !desired.has(key));

  if (!force) {
    const conflicts: OwnershipConflict[] = [];

    for (const dest of desired.values()) {
      const conflict = await checkDestinationOwnership(dest.absPath, dest.stateKey, currentState);

      if (conflict) conflicts.push(conflict);
    }

    for (const staleKey of staleKeys) {
      const absPath = resolveStateKeyPath(scopeRoot, staleKey);

      const conflict = await checkDestinationOwnership(absPath, staleKey, currentState);

      if (conflict) conflicts.push(conflict);
    }

    if (conflicts.length > 0) {
      const summary = conflicts.map((c) => `  - ${c.reason}`).join("\n");

      throw new KaskError(
        "OWNERSHIP_CONFLICT",
        `Refusing to overwrite unowned or modified files:\n${summary}\nRe-run with --force to overwrite.`,
        { details: { conflicts } },
      );
    }
  }

  const nextManaged: Record<string, ManagedPathRecord> = {};
  const installedPaths: string[] = [];
  const removedPaths: string[] = [];

  for (const dest of desired.values()) {
    const prev = currentState.managed[dest.stateKey];
    let createdDirs = prev?.createdDirs ?? [];

    if (dest.adapter) {
      const newlyCreated = await ensureDirTrackingCreated(dirname(dest.absPath), scopeRoot);

      if (newlyCreated.length > 0) {
        createdDirs = [...new Set([...createdDirs, ...newlyCreated])];
      }
    } else {
      await mkdir(dirname(dest.absPath), { recursive: true });
    }

    if (dest.kind === "copy") {
      let alreadyCurrent = false;

      const existingStat = await lstat(dest.absPath).catch(() => null);

      if (existingStat?.isDirectory() && !existingStat.isSymbolicLink() && prev?.kind === "copy") {
        if (prev.treeDigest && dest.expectedDigest === prev.treeDigest) {
          const currDigest = await computeTreeDigest(dest.absPath);

          if (currDigest === prev.treeDigest) {
            alreadyCurrent = true;
          }
        }
      }

      const finalDigest = alreadyCurrent
        ? (prev?.treeDigest ?? "")
        : await atomicReplaceWithCopy(dest.absPath, dest.sourceDir, true);

      nextManaged[dest.stateKey] = {
        entryId: dest.entryId,
        kind: "copy",
        treeDigest: finalDigest,
        ...(dest.adapter ? { adapter: dest.adapter } : {}),
        ...(createdDirs.length > 0 ? { createdDirs } : {}),
      };

      installedPaths.push(dest.stateKey);
    } else {
      const symlinkTarget = dest.symlinkTarget ?? dest.sourceDir;

      await atomicReplaceWithSymlink(dest.absPath, symlinkTarget);

      nextManaged[dest.stateKey] = {
        entryId: dest.entryId,
        kind: dest.kind,
        target: symlinkTarget,
        ...(dest.expectedDigest ? { treeDigest: dest.expectedDigest } : {}),
        ...(dest.adapter ? { adapter: dest.adapter } : {}),
        ...(createdDirs.length > 0 ? { createdDirs } : {}),
      };

      installedPaths.push(dest.stateKey);
    }
  }

  for (const staleKey of staleKeys) {
    const prev = currentState.managed[staleKey];
    const absPath = resolveStateKeyPath(scopeRoot, staleKey);

    await rm(absPath, { recursive: true, force: true }).catch(() => {});

    removedPaths.push(staleKey);

    if (prev?.createdDirs && prev.createdDirs.length > 0) {
      await cleanupEmptyCreatedDirs(prev.createdDirs, scopeRoot);
    }
  }

  const nextState: ProjectState = {
    version: 1,
    managed: nextManaged,
  };

  await writeJsonAtomic(getProjectStatePath(scopeRoot), nextState);

  if (writeLockfile) {
    await writeJsonAtomic(getProjectLockPath(scopeRoot), nextLock);
  }

  if (!globalScope && config.defaults.gitExclude) {
    const excludePaths: string[] = [".agents/.kask-state.json", ".agents/.kask.lock"];

    for (const [key, rec] of Object.entries(nextManaged)) {
      if (rec.kind !== "copy" && !isAbsolute(key)) {
        excludePaths.push(key);
      }
    }

    await syncGitInfoExclude(scopeRoot, excludePaths);
  }

  if (!globalScope) {
    await registerKnownProject(scopeRoot, env).catch(() => {});
  }

  return {
    lock: nextLock,
    state: nextState,
    adapters: adapters.map((a) => a.id),
    warnings,
    installedPaths: installedPaths.sort(),
    removedPaths: removedPaths.sort(),
  } satisfies ReconcileResult;
}
