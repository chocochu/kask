import { lstat, mkdir, rm } from "node:fs/promises";
import { dirname, isAbsolute, join, relative, resolve } from "node:path";
import { resolveAgentGlobalSkillsDir } from "../agents/capabilities";
import { collectAllowedSkillRoots, resolveActiveAdapters } from "../agents/detect";
import { formatCanonicalSkillId } from "../core/addressing";
import { computeMaterializedCopyDigest, computeTreeDigest, hasGitMetadata } from "../core/digest";
import { KaskError } from "../core/errors";
import { syncGitInfoExclude } from "../core/git-exclude";
import {
  getProjectLockPath,
  getProjectSkillsDir,
  getProjectStatePath,
  getTreeDir,
} from "../core/paths";
import { registerKnownProjectUnlocked, withVaultLock } from "../vault/catalog";
import {
  assertDestinationWithinAllowedRoots,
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
import { buildAliasProjection, buildManualProjection, buildRouterProjection } from "./projections";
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
  sourceIsProjection: boolean;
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
  frozen?: boolean | undefined;
  writeLockfile?: boolean | undefined;
  env?: RuntimeEnv | undefined;
}) {
  const env = options.env ?? process.env;
  const { scopeRoot, globalScope, nextLock, config } = options;
  const force = options.force ?? false;
  const frozen = options.frozen ?? false;
  const writeLockfile = options.writeLockfile ?? true;

  const currentState = await readProjectState(scopeRoot);

  const adapters = await resolveActiveAdapters(config, globalScope, env);

  const allowedSkillRoots = collectAllowedSkillRoots(scopeRoot, globalScope, env);
  const warnings: string[] = [];

  const desired = new Map<string, DesiredDestination>();
  const publicNamesSeen = new Map<string, string>();

  function registerCanonicalAndAdapters(params: {
    publicName: string;
    entryId: string;
    kind: "symlink" | "copy" | "projection";
    sourceDir: string;
    sourceIsProjection: boolean;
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
      sourceIsProjection: params.sourceIsProjection,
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
        sourceIsProjection: false,
        symlinkTarget: relTarget,
        adapter: adapter.id,
      });
    }
  }

  return withVaultLock(async () => {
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
            sourceIsProjection: true,
            delivery: entry.delivery,
            expectedDigest: proj.digest,
          });
        } else {
          const hashIdx = entry.id.lastIndexOf("#");
          const upstreamSkillName = hashIdx !== -1 ? entry.id.slice(hashIdx + 1) : entry.publicName;

          if (entry.publicName !== upstreamSkillName) {
            const proj = await buildAliasProjection({
              treeDigest: entry.treeDigest,
              publicName: entry.publicName,
              env,
            });

            registerCanonicalAndAdapters({
              publicName: entry.publicName,
              entryId: entry.id,
              kind: "projection",
              sourceDir: proj.dir,
              sourceIsProjection: true,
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
              sourceIsProjection: false,
              delivery: entry.delivery,
              expectedDigest: entry.treeDigest,
            });
          }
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

        if (frozen && entry.projectionDigest && entry.projectionDigest !== proj.digest) {
          throw new KaskError(
            "FROZEN_LOCKFILE",
            `Frozen lockfile projection mismatch for pack "${entry.publicName}": lockfile pins ${entry.projectionDigest}, rebuilt ${proj.digest}.`,
            {
              details: {
                publicName: entry.publicName,
                expected: entry.projectionDigest,
                actual: proj.digest,
              },
            },
          );
        }

        entry.projectionDigest = proj.digest;

        warnings.push(...proj.warnings);

        registerCanonicalAndAdapters({
          publicName: entry.publicName,
          entryId: entry.id,
          kind: "projection",
          sourceDir: proj.dir,
          sourceIsProjection: true,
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
            sourceIsProjection: false,
            delivery: entry.delivery,
            expectedDigest: member.treeDigest,
          });
        }
      }
    }

    const staleKeys = Object.keys(currentState.managed).filter((key) => !desired.has(key));

    for (const dest of desired.values()) {
      await assertDestinationWithinAllowedRoots(dest.absPath, scopeRoot, allowedSkillRoots);
    }

    for (const staleKey of staleKeys) {
      const absPath = resolveStateKeyPath(scopeRoot, staleKey);

      await assertDestinationWithinAllowedRoots(absPath, scopeRoot, allowedSkillRoots);
    }

    const copyDigestCache = new Map<string, string>();

    async function getExpectedCopyDigest(dest: DesiredDestination) {
      const cached = copyDigestCache.get(dest.stateKey);

      if (cached) return cached;

      const digest = await computeMaterializedCopyDigest(dest.sourceDir, dest.sourceIsProjection);

      copyDigestCache.set(dest.stateKey, digest);

      return digest;
    }

    if (!force) {
      const conflicts: OwnershipConflict[] = [];

      for (const dest of desired.values()) {
        let adoptableCopyDigest: string | undefined;

        if (dest.kind === "copy" && !currentState.managed[dest.stateKey]) {
          const existingStat = await lstat(dest.absPath).catch(() => null);

          if (existingStat?.isDirectory() && !existingStat.isSymbolicLink()) {
            adoptableCopyDigest = await getExpectedCopyDigest(dest);
          }
        }

        const conflict = await checkDestinationOwnership(
          dest.absPath,
          dest.stateKey,
          currentState,
          adoptableCopyDigest ? { adoptableCopyDigest } : undefined,
        );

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
    const journalManaged: Record<string, ManagedPathRecord> = { ...currentState.managed };
    const installedPaths: string[] = [];
    const removedPaths: string[] = [];
    let mutatedAny = false;

    try {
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
          let alreadyCurrentDigest: string | null = null;

          const existingStat = await lstat(dest.absPath).catch(() => null);

          if (existingStat?.isDirectory() && !existingStat.isSymbolicLink()) {
            const hasGit = await hasGitMetadata(dest.absPath);

            if (!hasGit) {
              const expectedCopyDigest = await getExpectedCopyDigest(dest);

              const currDigest = await computeTreeDigest(dest.absPath).catch(() => null);

              if (currDigest && currDigest === expectedCopyDigest) {
                alreadyCurrentDigest = currDigest;
              }
            }
          }

          const finalDigest =
            alreadyCurrentDigest ??
            (await atomicReplaceWithCopy(dest.absPath, dest.sourceDir, true));

          mutatedAny = true;

          const record: ManagedPathRecord = {
            entryId: dest.entryId,
            kind: "copy",
            treeDigest: finalDigest,
            ...(dest.adapter ? { adapter: dest.adapter } : {}),
            ...(createdDirs.length > 0 ? { createdDirs } : {}),
          };

          nextManaged[dest.stateKey] = record;

          journalManaged[dest.stateKey] = record;

          installedPaths.push(dest.stateKey);
        } else {
          const symlinkTarget = dest.symlinkTarget ?? dest.sourceDir;

          await atomicReplaceWithSymlink(dest.absPath, symlinkTarget);

          mutatedAny = true;

          const record: ManagedPathRecord =
            dest.kind === "projection"
              ? {
                  entryId: dest.entryId,
                  kind: "projection",
                  target: symlinkTarget,
                  treeDigest: dest.expectedDigest ?? "",
                  ...(dest.adapter ? { adapter: dest.adapter } : {}),
                  ...(createdDirs.length > 0 ? { createdDirs } : {}),
                }
              : {
                  entryId: dest.entryId,
                  kind: "symlink",
                  target: symlinkTarget,
                  ...(dest.expectedDigest ? { treeDigest: dest.expectedDigest } : {}),
                  ...(dest.adapter ? { adapter: dest.adapter } : {}),
                  ...(createdDirs.length > 0 ? { createdDirs } : {}),
                };

          nextManaged[dest.stateKey] = record;

          journalManaged[dest.stateKey] = record;

          installedPaths.push(dest.stateKey);
        }
      }

      for (const staleKey of staleKeys) {
        const prev = currentState.managed[staleKey];
        const absPath = resolveStateKeyPath(scopeRoot, staleKey);

        try {
          await rm(absPath, { recursive: true, force: false });
        } catch (err) {
          const code = (err as NodeJS.ErrnoException)?.code;

          if (code !== "ENOENT") {
            throw err;
          }
        }

        mutatedAny = true;

        delete journalManaged[staleKey];

        removedPaths.push(staleKey);

        if (prev?.createdDirs && prev.createdDirs.length > 0) {
          await cleanupEmptyCreatedDirs(prev.createdDirs, scopeRoot, allowedSkillRoots);
        }
      }
    } catch (err) {
      if (mutatedAny) {
        await writeJsonAtomic(getProjectStatePath(scopeRoot), {
          version: 1,
          managed: journalManaged,
        } satisfies ProjectState).catch(() => {});
      }

      throw err;
    }

    const nextState: ProjectState = {
      version: 1,
      managed: nextManaged,
    };

    await writeJsonAtomic(getProjectStatePath(scopeRoot), nextState);

    if (writeLockfile) {
      await writeJsonAtomic(getProjectLockPath(scopeRoot), nextLock);
    }

    if (!globalScope) {
      await registerKnownProjectUnlocked(scopeRoot, env);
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

    return {
      lock: nextLock,
      state: nextState,
      adapters: adapters.map((a) => a.id),
      warnings,
      installedPaths: installedPaths.sort(),
      removedPaths: removedPaths.sort(),
    } satisfies ReconcileResult;
  }, env);
}
