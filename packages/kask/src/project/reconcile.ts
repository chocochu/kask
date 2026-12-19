import { lstat, rm } from "node:fs/promises";
import { basename, dirname, isAbsolute, join } from "node:path";

import {
  collectAllowedSkillRoots,
  resolveActiveAdapters,
  resolveDistinctAdapterDirs,
} from "../agents/detect";
import { KaskError } from "../core/errors";
import { resolveCanonicalPath } from "../core/fs";
import { syncGitInfoExclude } from "../core/git-exclude";
import { getProjectLockPath, getProjectStatePath } from "../core/paths";
import { reportProgress } from "../core/progress";
import type {
  KaskConfig,
  ManagedPathRecord,
  ProjectLock,
  ProjectState,
  RuntimeEnv,
} from "../types";
import { registerKnownProjectUnlocked, withVaultLock } from "../vault/catalog";
import {
  createCopyDigestCache,
  materializeDestination,
  planDesiredDestinations,
} from "./destinations";
import {
  assertDestinationWithinAllowedRoots,
  assertProjectMetadataWritable,
  checkDestinationOwnership,
  cleanupEmptyCreatedDirs,
  ensureDirTrackingCreated,
  isDestinationWithinAllowedRoots,
  type OwnershipConflict,
  readProjectState,
  resolveStateKeyPath,
  writeJsonAtomic,
} from "./io";

export async function reconcileProject(options: {
  scopeRoot: string;
  globalScope: boolean;
  nextLock: ProjectLock;
  config: KaskConfig;
  force?: boolean | undefined;
  frozen?: boolean | undefined;
  allowCopyAdoption?: boolean | undefined;
  writeLockfile?: boolean | undefined;
  env?: RuntimeEnv | undefined;
}) {
  const env = options.env ?? process.env;

  const {
    scopeRoot,
    globalScope,
    nextLock,
    config,
    force = false,
    frozen = false,
    allowCopyAdoption = false,
    writeLockfile = true,
  } = options;

  const currentState = await readProjectState(scopeRoot);

  reportProgress("detecting active adapters");

  const adapters = await resolveActiveAdapters(config, globalScope, env);

  const activeAdapterDirs = await resolveDistinctAdapterDirs(adapters, scopeRoot, globalScope, env);

  const allowedSkillRoots = collectAllowedSkillRoots(scopeRoot, globalScope, env);

  return withVaultLock(async () => {
    const { desired, warnings } = await planDesiredDestinations({
      scopeRoot,
      nextLock,
      activeAdapterDirs,
      frozen,
      env,
    });

    const statePath = getProjectStatePath(scopeRoot);
    const lockPath = getProjectLockPath(scopeRoot);
    const metadataPaths = writeLockfile ? [statePath, lockPath] : [statePath];

    await assertProjectMetadataWritable(scopeRoot, metadataPaths);

    const desiredCanonicalPaths = new Set<string>();

    for (const dest of desired.values()) {
      await assertDestinationWithinAllowedRoots(dest.absPath, scopeRoot, allowedSkillRoots);

      desiredCanonicalPaths.add(
        join(await resolveCanonicalPath(dirname(dest.absPath)), basename(dest.absPath)),
      );
    }

    const staleKeys: string[] = [];
    const preservedManaged: Record<string, ManagedPathRecord> = {};

    for (const [key, prev] of Object.entries(currentState.managed)) {
      if (desired.has(key)) continue;

      const absPath = resolveStateKeyPath(scopeRoot, key);

      const staleCanonical = join(await resolveCanonicalPath(dirname(absPath)), basename(absPath));

      if (desiredCanonicalPaths.has(staleCanonical)) continue;

      if (
        globalScope &&
        prev.adapter &&
        !isDestinationWithinAllowedRoots(absPath, allowedSkillRoots)
      ) {
        preservedManaged[key] = prev;

        warnings.push(
          `Preserved global ${prev.adapter} entry "${key}" outside current allowed roots; switch back to that profile to reconcile or remove it.`,
        );

        continue;
      }

      await assertDestinationWithinAllowedRoots(absPath, scopeRoot, allowedSkillRoots);

      staleKeys.push(key);
    }

    const getExpectedCopyDigest = createCopyDigestCache();

    if (!force) {
      const conflicts: OwnershipConflict[] = [];

      for (const dest of desired.values()) {
        let adoptableCopyDigest: string | undefined;

        if (allowCopyAdoption && dest.kind === "copy" && !currentState.managed[dest.stateKey]) {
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
          `Refusing to overwrite unowned or modified files:\n${summary}`,
          { details: { conflicts }, hint: "Re-run with --force to overwrite." },
        );
      }
    }

    const nextManaged: Record<string, ManagedPathRecord> = { ...preservedManaged };
    const journalManaged: Record<string, ManagedPathRecord> = { ...currentState.managed };
    const installedPaths: string[] = [];
    const removedPaths: string[] = [];
    let mutatedAny = false;

    const knownCreatedDirs = new Set(
      Object.values(currentState.managed).flatMap((rec) => rec.createdDirs ?? []),
    );

    try {
      reportProgress("materializing skills and links");

      for (const dest of desired.values()) {
        const createdDirs = dest.adapter
          ? await ensureDirTrackingCreated(dirname(dest.absPath), scopeRoot, knownCreatedDirs)
          : [];

        const record = await materializeDestination(
          dest,
          {
            entryId: dest.entryId,
            ...(dest.adapter ? { adapter: dest.adapter } : {}),
            ...(createdDirs.length > 0 ? { createdDirs } : {}),
          },
          getExpectedCopyDigest,
        );

        mutatedAny = true;

        nextManaged[dest.stateKey] = record;

        journalManaged[dest.stateKey] = record;

        installedPaths.push(dest.stateKey);
      }

      for (const staleKey of staleKeys) {
        const prev = currentState.managed[staleKey];
        const absPath = resolveStateKeyPath(scopeRoot, staleKey);

        try {
          await rm(absPath, { recursive: true, force: false });
        } catch (err) {
          if ((err as NodeJS.ErrnoException)?.code !== "ENOENT") throw err;
        }

        mutatedAny = true;

        delete journalManaged[staleKey];

        removedPaths.push(staleKey);

        if (prev?.createdDirs?.length) {
          await cleanupEmptyCreatedDirs(prev.createdDirs, scopeRoot, allowedSkillRoots);
        }
      }
    } catch (err) {
      if (mutatedAny) {
        await assertProjectMetadataWritable(scopeRoot, [statePath])
          .then(() =>
            writeJsonAtomic(statePath, {
              version: 1,
              managed: journalManaged,
            } satisfies ProjectState),
          )
          .catch(() => {});
      }

      throw err;
    }

    const nextState: ProjectState = { version: 1, managed: nextManaged };

    reportProgress("writing lockfile and state");

    await assertProjectMetadataWritable(scopeRoot, metadataPaths);

    await writeJsonAtomic(statePath, nextState);

    if (writeLockfile) await writeJsonAtomic(lockPath, nextLock);

    if (!globalScope) {
      await registerKnownProjectUnlocked(scopeRoot, env);

      if (config.defaults.gitExclude) {
        const excludePaths = [
          ".agents/.kask-state.json",
          ".agents/.kask.lock",
          ...Object.entries(nextManaged)
            .filter(([key, rec]) => rec.kind !== "copy" && !isAbsolute(key))
            .map(([key]) => key),
        ];

        reportProgress("updating git exclude");

        await syncGitInfoExclude(scopeRoot, excludePaths);
      }
    }

    return {
      lock: nextLock,
      state: nextState,
      adapters: activeAdapterDirs.map((a) => a.id),
      warnings,
      installedPaths: installedPaths.sort(),
      removedPaths: removedPaths.sort(),
    };
  }, env);
}
