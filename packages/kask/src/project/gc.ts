import { readFile, stat } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";

import { throwIfAborted } from "../core/errors";
import { measureDiskUsage } from "../core/fs";
import { getHomeDir, getProjectionDir, getTreeDir } from "../core/paths";
import { reportProgress, runProgress, runStep } from "../core/progress";
import { parseSkillMarkdown } from "../core/spec";
import {
  listStoredProjections,
  listStoredTrees,
  removeStoredProjection,
  removeStoredTree,
  safeRemoveDir,
} from "../core/store";
import { listAbandonedTempDirs } from "../core/temp";
import { scanLegacyAgentSymlinks } from "../migrate/scan";
import type { RuntimeEnv } from "../types";
import { readKnownProjects, readVaultLock, withVaultLock } from "../vault/catalog";
import { readProjectLock, readProjectState } from "./io";

export interface GcResult {
  dryRun: boolean;
  keptTrees: number;
  keptProjections: number;
  prunedTrees: string[];
  prunedProjections: string[];
  prunedNames: Record<string, string>;
  prunedTempDirs: string[];
  prunedBytes: number;
  danglingAgentLinks: Array<{ dir: string; count: number }>;
}

async function readSkillName(dir: string) {
  const raw = await readFile(join(dir, "SKILL.md"), "utf8").catch(() => "");

  return parseSkillMarkdown(raw).parsed?.frontmatter.name;
}

async function countDanglingAgentLinks(env: RuntimeEnv) {
  const counts = new Map<string, number>();

  for (const link of await scanLegacyAgentSymlinks(env)) {
    if (!link.dangling) continue;

    const dir = dirname(link.linkPath);

    counts.set(dir, (counts.get(dir) ?? 0) + 1);
  }

  return [...counts].map(([dir, count]) => ({ dir, count }));
}

export async function runGarbageCollect(options?: {
  dryRun?: boolean | undefined;
  extraProjectDirs?: ReadonlyArray<string> | undefined;
  signal?: AbortSignal | undefined;
  env?: RuntimeEnv | undefined;
}) {
  const env = options?.env ?? process.env;
  const dryRun = options?.dryRun ?? false;
  const signal = options?.signal;

  return withVaultLock(async () => {
    const { allTrees, allProjections, unreferencedTrees, unreferencedProjections } = await runStep(
      "Scanning vault and project store references",
      async () => {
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

        reportProgress(`checking ${scopesToInspect.size} scope(s)`);

        for (const scopeRoot of scopesToInspect) {
          let exists = true;

          try {
            const st = await stat(scopeRoot);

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

        reportProgress("listing store entries");

        const storedTrees = await listStoredTrees(env);

        const storedProjections = await listStoredProjections(env);

        return {
          allTrees: storedTrees,
          allProjections: storedProjections,
          unreferencedTrees: storedTrees.filter((digest) => !referencedTrees.has(digest)),
          unreferencedProjections: storedProjections.filter(
            (digest) => !referencedProjections.has(digest),
          ),
        };
      },
      {
        done: (res) =>
          `Scanned ${res.allTrees.length} tree(s) and ${res.allProjections.length} projection(s)`,
      },
    );

    const prunedTrees: string[] = [...unreferencedTrees];
    const prunedProjections: string[] = [...unreferencedProjections];

    const prunedTempDirs = await listAbandonedTempDirs(env);

    const pruneTotal = prunedTrees.length + prunedProjections.length + prunedTempDirs.length;
    const prunedNames: Record<string, string> = {};

    let prunedBytes = 0;

    for (const dir of prunedTempDirs) prunedBytes += await measureDiskUsage(dir);

    for (const [digest, dir] of [
      ...prunedTrees.map((digest) => [digest, getTreeDir(digest, env)] as const),
      ...prunedProjections.map((digest) => [digest, getProjectionDir(digest, env)] as const),
    ]) {
      const name = await readSkillName(dir);

      if (name) prunedNames[digest] = name;

      prunedBytes += await measureDiskUsage(dir);
    }

    if (!dryRun && pruneTotal > 0) {
      await runProgress(
        pruneTotal,
        "Pruning unused files",
        async (tracker) => {
          for (const digest of prunedTrees) {
            throwIfAborted(signal);

            await tracker.track(`Removing tree ${digest.slice(0, 19)}`, () =>
              removeStoredTree(digest, env),
            );
          }

          for (const digest of prunedProjections) {
            throwIfAborted(signal);

            await tracker.track(`Removing projection ${digest.slice(0, 19)}`, () =>
              removeStoredProjection(digest, env),
            );
          }

          for (const dir of prunedTempDirs) {
            throwIfAborted(signal);

            await tracker.track(`Removing ${dir}`, () => safeRemoveDir(dir));
          }
        },
        pruneTotal === 1 ? "Pruned unused item" : "Pruned unused items",
      );
    }

    return {
      dryRun,
      keptTrees: allTrees.length - prunedTrees.length,
      keptProjections: allProjections.length - prunedProjections.length,
      prunedTrees,
      prunedProjections,
      prunedNames,
      prunedTempDirs,
      prunedBytes,
      danglingAgentLinks: await countDanglingAgentLinks(env),
    } satisfies GcResult;
  }, env);
}
