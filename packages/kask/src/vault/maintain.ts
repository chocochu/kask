import { resolve } from "node:path";

import { parseAddress } from "../core/addressing";
import { mapWithConcurrency } from "../core/concurrency";
import { readConfig } from "../core/config";
import { computeTreeDigest, computeTreeFileDiff } from "../core/digest";
import { KaskError, throwIfAborted } from "../core/errors";
import { getTreeDir } from "../core/paths";
import { reportProgress, runProgress, setProgressMessage } from "../core/progress";
import { hasTree, verifyTree } from "../core/store";
import { displayRepo } from "../core/text";
import { resolveGitOrWellKnownKey, WELL_KNOWN_REPO } from "../core/well-known-address";
import { getOwn } from "../schemas";
import type { KaskConfig, RuntimeEnv, VaultRepoRecord, VaultSkillRecord } from "../types";
import { readVaultLock, withVaultLock, writeVaultLock } from "./catalog";
import { fetchSource, storeDiscoveredSkills } from "./discover";
import { checkUpstreamHead, needsGitInventoryRefresh } from "./git/index";
import { DISCOVERY_VERSION } from "./git/tree";
import { evaluateTrust, isLocalFilesystemLocator } from "./pinned";
import { detectInstalledRouterSkill } from "./skill-match";
import { formatSkillFrontmatterWarnings, formatUpdateScriptsWarnings } from "./warnings";

const CHECK_UPDATES_CONCURRENCY = 6;
const UPDATE_VAULT_CONCURRENCY = 4;

export interface CheckRepoResult {
  repoKey: string;
  ref: string;
  status: "up-to-date" | "update-available" | "local" | "error";
  currentShas: string[];
  latestSha: string | null;
  error?: string;
}

export interface VaultSkillUpdateDiff {
  repoKey: string;
  skillName: string;
  change: "added" | "updated" | "removed" | "unchanged";
  fromDigest?: string;
  toDigest?: string;
  fromCommit?: string;
  toCommit?: string;
  hasScripts?: boolean;
  fileDiff?: { added: string[]; removed: string[]; modified: string[] };
}

function filterRepoKeys(repos: Record<string, VaultRepoRecord>, filter?: string) {
  const all = Object.keys(repos).sort();

  if (!filter) return all;

  try {
    const parsed = parseAddress(filter);

    if (parsed.kind === "local" && parsed.localPath) {
      const targetLocator = resolve(parsed.localPath);

      for (const [key, rec] of Object.entries(repos))
        if (rec.host === "local" && resolve(rec.source) === targetLocator) return [key];
    }

    if (parsed.kind === "git") {
      const resolvedKey = resolveGitOrWellKnownKey(parsed.repoKey, filter, (key, locator) => {
        const rec = getOwn(repos, key);

        return Boolean(rec && (!locator || rec.source === locator));
      });

      if (getOwn(repos, resolvedKey)) return [resolvedKey];
    } else if (
      parsed.kind !== "preset" &&
      parsed.kind !== "shorthand" &&
      getOwn(repos, parsed.repoKey)
    ) {
      return [parsed.repoKey];
    }
  } catch (err) {
    if (err instanceof KaskError && err.code === "AMBIGUOUS_REF") throw err;
  }

  const lower = filter.toLowerCase();

  const matched = all.filter((key) => {
    const rec = repos[key]!;

    return (
      key.toLowerCase() === lower ||
      `${rec.owner}/${rec.repo}`.toLowerCase() === lower ||
      key.toLowerCase().includes(lower)
    );
  });

  if (matched.length === 0)
    throw new KaskError("NOT_FOUND", `No vault repository matches "${filter}".`);

  return matched;
}

export async function checkVaultUpdates(
  repoFilter?: string,
  env: RuntimeEnv = process.env,
  options?: { signal?: AbortSignal | undefined; allowUntrusted?: boolean | undefined },
) {
  const [vault, config] = await Promise.all([readVaultLock(env), readConfig(env)]);

  const effectiveConfig = options?.allowUntrusted ? undefined : config;

  const repoKeys = filterRepoKeys(vault.repos, repoFilter).filter((k) =>
    Boolean(getOwn(vault.repos, k)),
  );

  return runProgress(
    repoKeys.length,
    "Checking upstream repositories",
    (tracker) =>
      mapWithConcurrency(
        repoKeys,
        CHECK_UPDATES_CONCURRENCY,
        (repoKey, _index, workerSignal) =>
          tracker.track(`Checking ${displayRepo(repoKey)}`, async () => {
            throwIfAborted(workerSignal);

            const r = getOwn(vault.repos, repoKey)!;
            const skillShas = Object.values(r.skills).map((s) => s.commitSha);
            const rawShas = skillShas.length > 0 ? skillShas : r.commitSha ? [r.commitSha] : [];
            const base = { repoKey, ref: r.ref, currentShas: [...new Set(rawShas)].sort() };

            if (!options?.allowUntrusted) {
              const trust = evaluateTrust(toParsedUpdateSource(repoKey, r), config);

              if (trust.action === "deny")
                return {
                  ...base,
                  status: "error",
                  latestSha: null,
                  error: trust.reason ?? `Untrusted source "${repoKey}".`,
                } satisfies CheckRepoResult;
            }

            try {
              const res = await checkUpstreamHead(r, env, {
                config: effectiveConfig,
                signal: workerSignal,
              });

              return { ...base, ...res } satisfies CheckRepoResult;
            } catch (err) {
              if (workerSignal.aborted) throw err;

              return {
                ...base,
                status: "error",
                latestSha: null,
                error: err instanceof Error ? err.message : String(err),
              } satisfies CheckRepoResult;
            }
          }),
        options?.signal,
      ),
    (results) => {
      const failed = results.filter((r) => r.status === "error").length;
      const unit = results.length === 1 ? "repository" : "repositories";

      return failed > 0
        ? {
            outcome: "error",
            message: `Checked ${results.length - failed} of ${results.length} ${unit} (${failed} failed)`,
          }
        : `Checked ${unit}`;
    },
  );
}

function toParsedUpdateSource(repoKey: string, r: VaultRepoRecord) {
  const base = { repoKey, host: r.host, owner: r.owner, repo: r.repo, locator: r.source };

  if (r.sourceType === "well-known")
    return { ...base, kind: "well-known", repo: WELL_KNOWN_REPO } as const;

  if (r.sourceType !== "git" && r.host === "local" && isLocalFilesystemLocator(r.source))
    return {
      ...base,
      kind: "local",
      localPath: r.source,
      owner: "_local",
      host: "local",
      ref: r.ref,
    } as const;

  return { ...base, kind: "git", ref: r.ref } as const;
}

async function isGitRepoAlreadyUpToDate(
  r: VaultRepoRecord,
  env: RuntimeEnv,
  config: KaskConfig | undefined,
  signal?: AbortSignal,
) {
  const skills = Object.values(r.skills);

  if (skills.length === 0 || needsGitInventoryRefresh(r)) return false;

  if ((await checkUpstreamHead(r, env, { config, signal })).status !== "up-to-date") return false;

  for (const s of skills) {
    throwIfAborted(signal);

    if (!(await verifyTree(s.treeDigest, env)).ok) return false;
  }

  return true;
}

export async function updateVault(
  repoFilter?: string,
  options?: {
    diff?: boolean | undefined;
    dryRun?: boolean | undefined;
    allowUntrusted?: boolean | undefined;
    exactRepoKey?: boolean | undefined;
    signal?: AbortSignal | undefined;
    env?: RuntimeEnv | undefined;
  },
) {
  const { diff, dryRun = false, allowUntrusted, exactRepoKey, signal } = options ?? {};
  const env = options?.env ?? process.env;

  const config = await readConfig(env);

  return withVaultLock(async () => {
    const vault = await readVaultLock(env);

    if (exactRepoKey && repoFilter !== undefined && !getOwn(vault.repos, repoFilter))
      throw new KaskError("NOT_FOUND", `Repository "${repoFilter}" not found in the local vault.`);

    const repoKeys =
      exactRepoKey && repoFilter !== undefined
        ? [repoFilter]
        : filterRepoKeys(vault.repos, repoFilter);

    const warnings: string[] = [];
    const updates: VaultSkillUpdateDiff[] = [];

    const targets: Array<{
      repoKey: string;
      repoRec: VaultRepoRecord;
      parsedSource: ReturnType<typeof toParsedUpdateSource>;
    }> = [];

    for (const repoKey of repoKeys) {
      throwIfAborted(signal);

      const repoRec = getOwn(vault.repos, repoKey);

      if (!repoRec) continue;

      const parsedSource = toParsedUpdateSource(repoKey, repoRec);
      const trust = evaluateTrust(parsedSource, config);

      if (trust.action === "deny" && !allowUntrusted)
        throw new KaskError("TRUST_DENIED", trust.reason ?? `Untrusted repo "${repoKey}".`);

      if (trust.action === "warn" && trust.reason) warnings.push(trust.reason);

      targets.push({ repoKey, repoRec, parsedSource });
    }

    const effectiveConfig = allowUntrusted ? undefined : config;

    const repoResults = await runProgress(
      targets.length,
      "Updating vault repositories",
      (tracker) =>
        mapWithConcurrency(
          targets,
          UPDATE_VAULT_CONCURRENCY,
          ({ repoKey, repoRec, parsedSource }, _index, workerSignal) =>
            tracker.track(`Checking ${displayRepo(repoKey)}`, async () => {
              throwIfAborted(workerSignal);

              const isGitRepo = parsedSource.kind === "git" || repoRec.sourceType === "git";

              if (
                isGitRepo &&
                (await isGitRepoAlreadyUpToDate(repoRec, env, effectiveConfig, workerSignal))
              )
                return { repoKey, updates: [], warnings: [], nextRepoRec: undefined };

              setProgressMessage(`Fetching ${displayRepo(repoKey)}`);

              const fetched = await fetchSource(parsedSource, {
                env,
                ...(effectiveConfig ? { config: effectiveConfig } : {}),
                signal: workerSignal,
                known: repoRec.skills,
                ...(repoRec.selection === "all"
                  ? { exclude: repoRec.excludedSkills ?? [] }
                  : { only: repoRec.selection }),
              });

              try {
                const excludedSet = new Set(repoRec.excludedSkills ?? []);

                const selected =
                  repoRec.selection === "all"
                    ? fetched.skills.filter((s) => !excludedSet.has(s.name))
                    : fetched.skills.filter((s) => repoRec.selection.includes(s.name));

                const discoveredByName = new Map(selected.map((s) => [s.name, s]));
                let nextSkills: Record<string, VaultSkillRecord>;

                throwIfAborted(workerSignal);

                if (dryRun) {
                  reportProgress("hashing skills");

                  const now = new Date().toISOString();

                  nextSkills = {};

                  for (const s of selected) {
                    throwIfAborted(workerSignal);

                    const treeDigest = await computeTreeDigest(s.absDir);

                    throwIfAborted(workerSignal);

                    const prev = getOwn(repoRec.skills, s.name);

                    nextSkills[s.name] = {
                      name: s.name,
                      sourcePath: s.sourcePath,
                      commitSha: s.version ?? fetched.commitSha,
                      treeDigest,
                      description: s.description,
                      hasScripts: s.hasScripts,
                      hasNativeInvocationFeatures: s.hasNativeInvocationFeatures,
                      installedAt: prev?.installedAt ?? now,
                      updatedAt: now,
                      ...(s.tags.length > 0 ? { tags: s.tags } : {}),
                    };
                  }
                } else
                  nextSkills = await storeDiscoveredSkills(
                    selected,
                    fetched.commitSha,
                    env,
                    repoRec.skills,
                    workerSignal,
                  );

                const repoUpdates: VaultSkillUpdateDiff[] = [];
                const repoWarnings: string[] = [...fetched.discoveryWarnings];
                const warningEntries: Array<{ name: string; warnings: ReadonlyArray<string> }> = [];
                const newScripts: string[] = [];
                const updatedScripts: string[] = [];

                for (const name of Object.keys(nextSkills).sort()) {
                  const [prev, next, discovered] = [
                    getOwn(repoRec.skills, name),
                    getOwn(nextSkills, name)!,
                    discoveredByName.get(name),
                  ];

                  if (discovered && discovered.warnings.length > 0)
                    warningEntries.push({ name, warnings: discovered.warnings });

                  if (next.hasScripts && (!prev || prev.treeDigest !== next.treeDigest))
                    (prev ? updatedScripts : newScripts).push(name);

                  if (!prev) {
                    repoUpdates.push({
                      repoKey,
                      skillName: name,
                      change: "added",
                      toDigest: next.treeDigest,
                      toCommit: next.commitSha,
                      hasScripts: next.hasScripts,
                    });
                  } else if (
                    prev.treeDigest !== next.treeDigest ||
                    prev.commitSha !== next.commitSha
                  ) {
                    const newDir = dryRun ? discovered?.absDir : getTreeDir(next.treeDigest, env);

                    const fileDiff =
                      diff && newDir && (await hasTree(prev.treeDigest, env))
                        ? await computeTreeFileDiff(getTreeDir(prev.treeDigest, env), newDir)
                        : undefined;

                    repoUpdates.push({
                      repoKey,
                      skillName: name,
                      change: "updated",
                      fromDigest: prev.treeDigest,
                      toDigest: next.treeDigest,
                      fromCommit: prev.commitSha,
                      toCommit: next.commitSha,
                      hasScripts: next.hasScripts,
                      ...(fileDiff ? { fileDiff } : {}),
                    });
                  }
                }

                repoWarnings.push(
                  ...formatUpdateScriptsWarnings(repoKey, [
                    ["new", newScripts],
                    ["updated", updatedScripts],
                  ]),
                );

                repoWarnings.push(...formatSkillFrontmatterWarnings(repoKey, warningEntries));

                for (const name of Object.keys(repoRec.skills).sort()) {
                  if (Object.hasOwn(nextSkills, name)) continue;

                  const prev = getOwn(repoRec.skills, name)!;

                  repoUpdates.push({
                    repoKey,
                    skillName: name,
                    change: "removed",
                    fromDigest: prev.treeDigest,
                    fromCommit: prev.commitSha,
                  });
                }

                const owner = repoRec.sourceType === "well-known" ? undefined : repoRec.owner;

                const detectedRouter = dryRun
                  ? null
                  : await detectInstalledRouterSkill(nextSkills, owner, env);

                const nextRepoRec = dryRun
                  ? undefined
                  : ({
                      ...repoRec,
                      sourceType: fetched.sourceType,
                      ref: fetched.ref,
                      commitSha: fetched.commitSha,
                      discoveryVersion: DISCOVERY_VERSION,
                      detectedRouter,
                      availableSkills: fetched.availableSkills,
                      skills: nextSkills,
                    } satisfies VaultRepoRecord);

                return { repoKey, updates: repoUpdates, warnings: repoWarnings, nextRepoRec };
              } finally {
                await fetched.cleanup();
              }
            }),
          signal,
        ),
      targets.length === 1 ? "Checked repository" : "Checked repositories",
    );

    throwIfAborted(signal);

    for (const res of repoResults) {
      warnings.push(...res.warnings);

      updates.push(...res.updates);

      if (!dryRun && res.nextRepoRec) vault.repos[res.repoKey] = res.nextRepoRec;
    }

    if (!dryRun) await writeVaultLock(vault, env);

    return { dryRun, updates, warnings };
  }, env);
}
