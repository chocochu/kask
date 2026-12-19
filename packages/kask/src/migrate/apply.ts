import { realpath, rm } from "node:fs/promises";

import { throwIfAborted } from "../core/errors";
import { runProgress } from "../core/progress";
import { putTree } from "../core/store";
import { getOwn } from "../schemas";
import type { RuntimeEnv, VaultRepoRecord, VaultSkillRecord } from "../types";
import { resolveLocalRepoIdentity } from "../vault/add";
import { readVaultLock, withVaultLock, writeVaultLock } from "../vault/catalog";
import type { LegacyLinkCandidate } from "./scan";

export interface MigrationApplyTarget {
  name: string;
  observedPath: string;
  action:
    | "import-local"
    | "verified-existing"
    | "already-in-vault"
    | "conflict"
    | "skip-invalid"
    | "skip-external";
  matchedVaultSkillId?: string;
  hasScripts?: boolean;
  description?: string;
  tags?: string[];
  hasNativeInvocationFeatures?: boolean;
}

export interface MigrationAppliedCounts {
  imported: string[];
  alreadyPresent: string[];
  skipped: string[];
  cleanedLinks: string[];
}

export async function applyMigrationImports(
  items: ReadonlyArray<MigrationApplyTarget>,
  applied: MigrationAppliedCounts,
  env: RuntimeEnv,
  signal?: AbortSignal,
) {
  const toImport = items.filter((item) => item.action === "import-local");

  if (toImport.length > 0) {
    await withVaultLock(async () => {
      const currentVault = await readVaultLock(env);

      const now = new Date().toISOString();

      await runProgress(
        toImport.length,
        "Importing skills into vault",
        async (tracker) => {
          for (const item of toImport) {
            throwIfAborted(signal);

            await tracker.track(`Importing ${item.name}`, async () => {
              const resolvedDir = await realpath(item.observedPath);

              const { repoKey, repoName } = resolveLocalRepoIdentity(
                currentVault,
                `_local/${item.name}`,
                item.name,
                resolvedDir,
              );

              const stored = await putTree(resolvedDir, env);

              const existingRepo = getOwn(currentVault.repos, repoKey);
              const existingSkill = getOwn(existingRepo?.skills, item.name);

              if (existingSkill && existingSkill.treeDigest !== stored.digest) {
                applied.skipped.push(item.observedPath);

                return;
              }

              const skillRec: VaultSkillRecord = {
                name: item.name,
                sourcePath: ".",
                commitSha: "local",
                treeDigest: stored.digest,
                description: item.description ?? `Migrated local skill ${item.name}`,
                hasScripts: item.hasScripts ?? false,
                hasNativeInvocationFeatures: item.hasNativeInvocationFeatures ?? false,
                installedAt: now,
                updatedAt: now,
                ...(item.tags?.length ? { tags: item.tags } : {}),
              };

              if (existingRepo) {
                existingRepo.skills[item.name] = skillRec;

                if (!existingRepo.availableSkills.includes(item.name)) {
                  existingRepo.availableSkills = [
                    ...existingRepo.availableSkills,
                    item.name,
                  ].sort();
                }
              } else {
                currentVault.repos[repoKey] = {
                  source: resolvedDir,
                  sourceType: "local",
                  host: "local",
                  owner: "_local",
                  repo: repoName,
                  ref: "local",
                  selection: "all",
                  detectedRouter: null,
                  availableSkills: [item.name],
                  skills: { [item.name]: skillRec },
                } satisfies VaultRepoRecord;
              }

              applied.imported.push(`${repoKey}#${item.name}`);
            });
          }

          throwIfAborted(signal);

          await writeVaultLock(currentVault, env);
        },
        () => (toImport.length === 1 ? "Imported skill into vault" : "Imported skills into vault"),
      );
    }, env);
  }

  for (const item of items) {
    if (item.action === "already-in-vault" || item.action === "verified-existing") {
      applied.alreadyPresent.push(item.matchedVaultSkillId ?? item.name);
    } else if (
      item.action === "conflict" ||
      item.action === "skip-invalid" ||
      item.action === "skip-external"
    ) {
      applied.skipped.push(item.observedPath);
    }
  }
}

export async function cleanDanglingAgentLinks(
  legacyLinks: ReadonlyArray<LegacyLinkCandidate>,
  applied: MigrationAppliedCounts,
  signal?: AbortSignal,
) {
  const dangling = legacyLinks.filter((c) => c.dangling);
  let failedRemovals = 0;

  await runProgress(
    dangling.length,
    "Cleaning dangling symlinks",
    async (tracker) => {
      for (const c of dangling) {
        throwIfAborted(signal);

        const removed = await tracker.track(`Removing ${c.linkPath}`, async () => {
          try {
            await rm(c.linkPath, { force: true });

            return true;
          } catch (err) {
            if ((err as NodeJS.ErrnoException)?.code === "ENOENT") return true;

            failedRemovals += 1;

            return false;
          }
        });

        if (removed) applied.cleanedLinks.push(c.linkPath);
      }
    },
    () =>
      failedRemovals > 0
        ? {
            outcome: "error",
            message: `Removed ${applied.cleanedLinks.length} of ${dangling.length} dangling symlinks (${failedRemovals} failed)`,
          }
        : dangling.length === 1
          ? "Removed dangling symlink"
          : "Removed dangling symlinks",
  );
}
