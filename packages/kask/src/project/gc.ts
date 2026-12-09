import { lstat } from "node:fs/promises";
import { resolve } from "node:path";
import { getHomeDir } from "../core/paths";
import {
  listStoredProjections,
  listStoredTrees,
  removeStoredProjection,
  removeStoredTree,
} from "../core/store";
import { readKnownProjects, readVaultLock, withVaultLock } from "../vault/catalog";
import { readProjectLock, readProjectState } from "./io";
import type { RuntimeEnv } from "../types";

export interface GcResult {
  dryRun: boolean;
  keptTrees: number;
  keptProjections: number;
  prunedTrees: string[];
  prunedProjections: string[];
}

export async function runGarbageCollect(options?: {
  dryRun?: boolean | undefined;
  extraProjectDirs?: ReadonlyArray<string> | undefined;
  env?: RuntimeEnv | undefined;
}) {
  const env = options?.env ?? process.env;
  const dryRun = options?.dryRun ?? false;

  return withVaultLock(async () => {
    const referencedTrees = new Set<string>();
    const referencedProjections = new Set<string>();

    const vault = await readVaultLock(env);

    for (const repoRec of Object.values(vault.repos)) {
      for (const skill of Object.values(repoRec.skills)) {
        referencedTrees.add(skill.treeDigest);
      }
    }

    const scopesToInspect = new Set<string>([
      getHomeDir(env),
      ...(await readKnownProjects(env)),
      ...(options?.extraProjectDirs ?? []).map((p) => resolve(p)),
    ]);

    for (const scopeRoot of scopesToInspect) {
      let exists = true;

      try {
        const st = await lstat(scopeRoot);

        exists = st.isDirectory();
      } catch (err) {
        const code = (err as NodeJS.ErrnoException)?.code;

        if (code === "ENOENT") {
          exists = false;
        } else {
          throw err;
        }
      }

      if (!exists) continue;

      const lock = await readProjectLock(scopeRoot);

      if (lock) {
        for (const entry of lock.entries) {
          if (entry.kind === "skill") {
            referencedTrees.add(entry.treeDigest);
          } else {
            if (entry.projectionDigest) {
              referencedProjections.add(entry.projectionDigest);
            }

            for (const m of entry.members) {
              referencedTrees.add(m.treeDigest);
            }
          }
        }
      }

      const state = await readProjectState(scopeRoot);

      for (const rec of Object.values(state.managed)) {
        if (rec.kind === "projection") {
          referencedProjections.add(rec.treeDigest);
        } else if (rec.treeDigest) {
          referencedTrees.add(rec.treeDigest);
        }
      }
    }

    const allTrees = await listStoredTrees(env);

    const allProjections = await listStoredProjections(env);

    const prunedTrees: string[] = [];
    const prunedProjections: string[] = [];

    for (const digest of allTrees) {
      if (!referencedTrees.has(digest)) {
        prunedTrees.push(digest);

        if (!dryRun) {
          await removeStoredTree(digest, env);
        }
      }
    }

    for (const digest of allProjections) {
      if (!referencedProjections.has(digest)) {
        prunedProjections.push(digest);

        if (!dryRun) {
          await removeStoredProjection(digest, env);
        }
      }
    }

    return {
      dryRun,
      keptTrees: allTrees.length - prunedTrees.length,
      keptProjections: allProjections.length - prunedProjections.length,
      prunedTrees,
      prunedProjections,
    } satisfies GcResult;
  }, env);
}
