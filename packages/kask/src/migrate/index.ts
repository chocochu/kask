import { lstat, readdir, realpath } from "node:fs/promises";
import { basename, join, resolve } from "node:path";

import { computeTreeDigest } from "../core/digest";
import {
  getBundledSkillsDir,
  getGlobalAgentsDir,
  getGlobalSkillsDir,
  getHomeDir,
  getKaskHome,
  getProjectSkillsDir,
  getTreeDir,
} from "../core/paths";
import { reportProgress, runStep } from "../core/progress";
import { extractSkillTags, sanitizeSkillName, validateSkillDirectory } from "../core/spec";
import { readProjectState } from "../project/io";
import { getOwn } from "../schemas";
import type { RuntimeEnv, VaultSkillRecord } from "../types";
import { resolveLocalRepoIdentity } from "../vault/add";
import { readVaultLock } from "../vault/catalog";
import { applyMigrationImports, cleanDanglingAgentLinks } from "./apply";
import {
  type DiscoveredLockfileSource,
  isExternalManagedSymlink,
  type LegacyLinkCandidate,
  scanLegacyAgentSymlinks,
  scanLegacyLockfiles,
} from "./scan";

interface MigrateItemPlan {
  name: string;
  observedPath: string;
  scope: "global" | "project";
  treeDigest: string | null;
  action:
    | "import-local"
    | "verified-existing"
    | "already-in-vault"
    | "conflict"
    | "skip-invalid"
    | "skip-external";
  destinationRepoKey?: string;
  destinationVaultPath?: string;
  matchedVaultSkillId?: string;
  externalTarget?: string;
  reason: string;
  hasScripts?: boolean;
  description?: string;
  tags?: string[];
  hasNativeInvocationFeatures?: boolean;
  warnings?: string[];
}

export interface MigrateReport {
  mode: "dry-run" | "apply";
  cleanLinks: boolean;
  discoveredLockfiles: DiscoveredLockfileSource[];
  items: MigrateItemPlan[];
  legacyLinks: LegacyLinkCandidate[];
  applied: {
    imported: string[];
    alreadyPresent: string[];
    skipped: string[];
    cleanedLinks: string[];
  };
}

export interface MigrateOptions {
  projectDir?: string | undefined;
  apply?: boolean | undefined;
  dryRun?: boolean | undefined;
  cleanLinks?: boolean | undefined;
  includeExternal?: boolean | undefined;
  signal?: AbortSignal | undefined;
  env?: RuntimeEnv | undefined;
}

export async function runMigrate(options: MigrateOptions = {}) {
  const env = options.env ?? process.env;
  const signal = options.signal;
  const apply = Boolean(options.apply) && !options.dryRun;
  const cleanLinks = Boolean(options.cleanLinks) && !options.dryRun;
  const includeExternal = Boolean(options.includeExternal);
  const projectDir = options.projectDir ? resolve(options.projectDir) : undefined;

  const [kaskHome, bundledSkillsDir, globalAgentsDir] = await Promise.all([
    realpath(getKaskHome(env)).catch(() => resolve(getKaskHome(env))),
    realpath(getBundledSkillsDir(env)).catch(() => resolve(getBundledSkillsDir(env))),
    realpath(getGlobalAgentsDir(env)).catch(() => resolve(getGlobalAgentsDir(env))),
  ]);

  const { discoveredLockfiles, items, legacyLinks } = await runStep(
    "Scanning for legacy skills and lockfiles",
    async () => {
      reportProgress("scanning legacy lockfiles");

      const lockfiles = await scanLegacyLockfiles(projectDir, env);

      const vault = await readVaultLock(env);

      const vaultByDigest = new Map<
        string,
        { id: string; repoKey: string; skill: VaultSkillRecord }
      >();

      for (const [repoKey, repoRec] of Object.entries(vault.repos)) {
        for (const skill of Object.values(repoRec.skills)) {
          vaultByDigest.set(skill.treeDigest, {
            id: `${repoKey}#${skill.name}`,
            repoKey,
            skill,
          });
        }
      }

      const scopesToScan: Array<{ scope: "global" | "project"; root: string; skillsDir: string }> =
        [{ scope: "global", root: getHomeDir(env), skillsDir: getGlobalSkillsDir(env) }];

      if (projectDir && resolve(projectDir) !== resolve(getHomeDir(env))) {
        scopesToScan.push({
          scope: "project",
          root: projectDir,
          skillsDir: getProjectSkillsDir(projectDir),
        });
      }

      const found: MigrateItemPlan[] = [];
      const plannedLocalDigests = new Map<string, string>();

      for (const scopeInfo of scopesToScan) {
        reportProgress(`scanning ${scopeInfo.scope} skills`);

        const state = await readProjectState(scopeInfo.root);

        const entries = (await readdir(scopeInfo.skillsDir).catch(() => [] as string[])).sort();

        for (const entry of entries) {
          if (entry.startsWith(".")) continue;

          const observedPath = join(scopeInfo.skillsDir, entry);
          const stateKey = `.agents/skills/${entry}`;

          if (state.managed[stateKey]) continue;

          const st = await lstat(observedPath).catch(() => null);

          if (!st) continue;

          let resolvedDir = observedPath;

          if (st.isSymbolicLink()) {
            try {
              resolvedDir = await realpath(observedPath);

              const targetStat = await lstat(resolvedDir);

              if (!targetStat.isDirectory()) {
                found.push({
                  name: entry,
                  observedPath,
                  scope: scopeInfo.scope,
                  treeDigest: null,
                  action: "skip-invalid",
                  reason: `Symlink "${observedPath}" does not point to a directory.`,
                });

                continue;
              }

              if (
                resolvedDir === bundledSkillsDir ||
                resolvedDir.startsWith(`${bundledSkillsDir}/`) ||
                resolvedDir.startsWith(`${bundledSkillsDir}\\`)
              ) {
                continue;
              }

              if (!includeExternal) {
                const canonicalScopeRoot = await realpath(scopeInfo.root).catch(() =>
                  resolve(scopeInfo.root),
                );

                const external = await isExternalManagedSymlink(observedPath, resolvedDir, {
                  kaskHome,
                  globalAgentsDir,
                  scopeRoot: canonicalScopeRoot,
                });

                if (external) {
                  found.push({
                    name: entry,
                    observedPath,
                    scope: scopeInfo.scope,
                    treeDigest: null,
                    action: "skip-external",
                    externalTarget: resolvedDir,
                    reason: `Externally managed symlink -> "${resolvedDir}". Left untouched (pass --include-external to snapshot into vault).`,
                  });

                  continue;
                }
              }
            } catch (err) {
              const code = (err as NodeJS.ErrnoException)?.code;

              found.push({
                name: entry,
                observedPath,
                scope: scopeInfo.scope,
                treeDigest: null,
                action: "skip-invalid",
                reason:
                  code === "ENOENT"
                    ? `Dangling symlink at "${observedPath}".`
                    : `Unreadable symlink target at "${observedPath}" (${code ?? "error"}).`,
              });

              continue;
            }
          } else if (!st.isDirectory()) {
            continue;
          }

          const validation = await validateSkillDirectory(resolvedDir, {
            expectedName: entry,
            checkDirNameMatch: false,
          });

          if (!validation.valid || !validation.parsed) {
            found.push({
              name: entry,
              observedPath,
              scope: scopeInfo.scope,
              treeDigest: null,
              action: "skip-invalid",
              reason: `Not a valid Agent Skill: ${validation.errors.join("; ")}`,
            });

            continue;
          }

          let digest: string;

          try {
            digest = await computeTreeDigest(resolvedDir);
          } catch (err) {
            found.push({
              name: entry,
              observedPath,
              scope: scopeInfo.scope,
              treeDigest: null,
              action: "conflict",
              reason: `Digest failed: ${err instanceof Error ? err.message : String(err)}`,
            });

            continue;
          }

          const skillName = sanitizeSkillName(
            validation.parsed.frontmatter.name || basename(observedPath),
          );

          const exactMatch = vaultByDigest.get(digest);

          if (exactMatch) {
            const isAlreadyLocalSame =
              exactMatch.repoKey === `_local/${skillName}` ||
              exactMatch.repoKey.startsWith(`_local/${skillName}-`);

            found.push({
              name: skillName,
              observedPath,
              scope: scopeInfo.scope,
              treeDigest: digest,
              action: isAlreadyLocalSame ? "already-in-vault" : "verified-existing",
              destinationRepoKey: exactMatch.repoKey,
              matchedVaultSkillId: exactMatch.id,
              reason: isAlreadyLocalSame
                ? `Already imported into vault as "${exactMatch.id}" with identical bytes.`
                : `Verified byte-identical (${digest.slice(0, 19)}) to existing vault skill "${exactMatch.id}".`,
              hasScripts: validation.hasScripts,
              description: validation.parsed.frontmatter.description,
              tags: extractSkillTags(validation.parsed.frontmatter),
              hasNativeInvocationFeatures: validation.parsed.hasNativeInvocationFeatures,
              ...(validation.frontmatterWarnings.length > 0
                ? { warnings: validation.frontmatterWarnings }
                : {}),
            });

            continue;
          }

          const { repoKey: localRepoKey } = resolveLocalRepoIdentity(
            vault,
            `_local/${skillName}`,
            skillName,
            resolvedDir,
          );

          const existingLocal = getOwn(getOwn(vault.repos, localRepoKey)?.skills, skillName);

          if (existingLocal && existingLocal.treeDigest !== digest) {
            found.push({
              name: skillName,
              observedPath,
              scope: scopeInfo.scope,
              treeDigest: digest,
              action: "conflict",
              destinationRepoKey: localRepoKey,
              reason: `Vault already contains "${localRepoKey}#${skillName}" with different digest (${existingLocal.treeDigest.slice(0, 19)} vs ${digest.slice(0, 19)}).`,
            });

            continue;
          }

          const priorPlannedDigest = plannedLocalDigests.get(localRepoKey);

          if (priorPlannedDigest && priorPlannedDigest !== digest) {
            found.push({
              name: skillName,
              observedPath,
              scope: scopeInfo.scope,
              treeDigest: digest,
              action: "conflict",
              destinationRepoKey: localRepoKey,
              reason: `Another skill in this migration batch already targets "${localRepoKey}#${skillName}" with different bytes (${priorPlannedDigest.slice(0, 19)} vs ${digest.slice(0, 19)}).`,
            });

            continue;
          }

          if (priorPlannedDigest && priorPlannedDigest === digest) {
            found.push({
              name: skillName,
              observedPath,
              scope: scopeInfo.scope,
              treeDigest: digest,
              action: "already-in-vault",
              destinationRepoKey: localRepoKey,
              matchedVaultSkillId: `${localRepoKey}#${skillName}`,
              reason: `Duplicate bytes already scheduled for import as "${localRepoKey}#${skillName}" in this batch.`,
              ...(validation.frontmatterWarnings.length > 0
                ? { warnings: validation.frontmatterWarnings }
                : {}),
            });

            continue;
          }

          plannedLocalDigests.set(localRepoKey, digest);

          found.push({
            name: skillName,
            observedPath,
            scope: scopeInfo.scope,
            treeDigest: digest,
            action: "import-local",
            destinationRepoKey: localRepoKey,
            destinationVaultPath: getTreeDir(digest, env),
            reason: `Import observed bytes into immutable store as "${localRepoKey}#${skillName}" (unverified provenance is never guessed by name).`,
            hasScripts: validation.hasScripts,
            description: validation.parsed.frontmatter.description,
            tags: extractSkillTags(validation.parsed.frontmatter),
            hasNativeInvocationFeatures: validation.parsed.hasNativeInvocationFeatures,
            ...(validation.frontmatterWarnings.length > 0
              ? { warnings: validation.frontmatterWarnings }
              : {}),
          });
        }
      }

      reportProgress("scanning legacy agent symlinks");

      const links = await scanLegacyAgentSymlinks(env);

      return { discoveredLockfiles: lockfiles, items: found, legacyLinks: links };
    },
    { done: "Scanned legacy skills and symlinks" },
  );

  const applied = {
    imported: [] as string[],
    alreadyPresent: [] as string[],
    skipped: [] as string[],
    cleanedLinks: [] as string[],
  };

  if (apply) {
    await applyMigrationImports(items, applied, env, signal);
  }

  if (cleanLinks) {
    await cleanDanglingAgentLinks(legacyLinks, applied, signal);
  }

  return {
    mode: apply ? "apply" : "dry-run",
    cleanLinks,
    discoveredLockfiles,
    items,
    legacyLinks,
    applied,
  } satisfies MigrateReport;
}
