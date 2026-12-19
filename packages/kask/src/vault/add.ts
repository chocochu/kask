import { createHash } from "node:crypto";
import { resolve } from "node:path";

import { parseAddress, type ParsedSource } from "../core/addressing";
import { readConfig } from "../core/config";
import { KaskError, throwIfAborted } from "../core/errors";
import { runStep, sanitizeProgressTarget } from "../core/progress";
import { displayRepo } from "../core/text";
import { parseSubpathWellKnownCandidate } from "../core/well-known-address";
import { getOwn } from "../schemas";
import type {
  KaskConfig,
  RuntimeEnv,
  VaultLock,
  VaultRepoRecord,
  VaultSkillRecord,
} from "../types";
import { readVaultLock, withVaultLock, writeVaultLock } from "./catalog";
import { fetchSource, storeDiscoveredSkills } from "./discover";
import { DISCOVERY_VERSION } from "./git/tree";
import { assertWellKnownArtifactTrusted, evaluateTrust } from "./pinned";
import { parseWellKnownLocator } from "./site-pins";
import {
  applySkillExclusions,
  assertPatternsMatched,
  assertSkillsNotAllExcluded,
  detectInstalledRouterSkill,
  matchSkillPatterns,
  parseSkillPatterns,
  pickFromEligibleSkills,
  type SkillCatalogView,
} from "./skill-match";
import { errorMessage, loadWellKnownIndex } from "./well-known";

export function resolveLocalRepoIdentity(
  vault: VaultLock,
  defaultRepoKey: string,
  defaultRepoName: string,
  locator: string,
) {
  const normalizedLocator = resolve(locator);

  for (const [key, rec] of Object.entries(vault.repos))
    if (rec.host === "local" && resolve(rec.source) === normalizedLocator)
      return { repoKey: key, repoName: rec.repo };

  const existing = getOwn(vault.repos, defaultRepoKey);

  if (!existing || resolve(existing.source) === normalizedLocator)
    return { repoKey: defaultRepoKey, repoName: defaultRepoName };

  const suffix = createHash("sha256").update(normalizedLocator).digest("hex").slice(0, 6);
  const disambiguatedRepo = `${defaultRepoName}-${suffix}`;

  return { repoKey: `_local/${disambiguatedRepo}`, repoName: disambiguatedRepo };
}

export interface AddToVaultOptions {
  skills?: string[] | undefined;
  exclude?: string[] | undefined;
  all?: boolean | undefined;
  pickSkills?:
    | ((available: Array<{ name: string; description: string }>) => Promise<string[] | "all">)
    | undefined;
  allowUntrusted?: boolean | undefined;
  signal?: AbortSignal | undefined;
  cwd?: string | undefined;
  env?: RuntimeEnv | undefined;
}

async function selectSkillsToAdd(
  entries: ReadonlyArray<{ name: string; description: string }>,
  catalog: SkillCatalogView,
  opts: {
    wholeRepoRequested: boolean;
    requestedPatterns: ReadonlyArray<string>;
    excludePatterns: ReadonlyArray<string>;
    pickSkills: AddToVaultOptions["pickSkills"];
  },
) {
  const validNames = entries.map((e) => e.name).sort();
  const requested = !opts.wholeRepoRequested && opts.requestedPatterns.length > 0;
  let baseNames = validNames;

  if (requested) {
    const { matched, unmatched } = matchSkillPatterns(validNames, opts.requestedPatterns);

    assertPatternsMatched(unmatched, catalog);

    baseNames = matched;
  }

  const res = applySkillExclusions(baseNames, catalog.availableSkills, opts.excludePatterns);

  if (baseNames.length > 0) assertSkillsNotAllExcluded(res, opts.excludePatterns, catalog.repoKey);

  if (!requested && !opts.wholeRepoRequested && opts.pickSkills) {
    const picked = await pickFromEligibleSkills(entries, res.kept, opts.pickSkills);

    if (picked !== "all") {
      const afterPick = applySkillExclusions(picked, catalog.availableSkills, opts.excludePatterns);

      assertSkillsNotAllExcluded(afterPick, opts.excludePatterns, catalog.repoKey);

      return {
        targetSkillNames: afterPick.kept,
        excludedSkillNames: afterPick.excluded,
        isWholeRepoRequest: false,
      };
    }
  }

  return {
    targetSkillNames: res.kept,
    excludedSkillNames: res.excluded,
    isWholeRepoRequest: !requested,
  };
}

function loadTrustedWellKnownIndex(
  rawLocator: string,
  config: KaskConfig,
  allowUntrusted: boolean | undefined,
  signal?: AbortSignal,
) {
  const locator = parseWellKnownLocator(rawLocator).locator;

  const assertUrl = (url: string) =>
    assertWellKnownArtifactTrusted(allowUntrusted ? undefined : config, locator, url);

  return loadWellKnownIndex(locator, assertUrl, signal);
}

type FetchableSource = Extract<ParsedSource, { kind: "git" | "local" | "well-known" }>;

async function resolveAddSource(
  rawSource: string,
  parsed: FetchableSource,
  config: KaskConfig,
  env: RuntimeEnv,
  allowUntrusted: boolean | undefined,
  warnings: string[],
  signal?: AbortSignal,
) {
  const wkCandidate = parsed.kind === "git" ? parseSubpathWellKnownCandidate(rawSource) : null;

  if (!wkCandidate) {
    const trust = evaluateTrust(parsed, config);

    if (trust.action === "deny" && !allowUntrusted)
      throw new KaskError("TRUST_DENIED", trust.reason ?? `Untrusted source: ${parsed.repoKey}`);

    if (trust.action === "warn" && trust.reason) warnings.push(trust.reason);

    const preloadedIndex =
      parsed.kind === "well-known"
        ? await runStep(
            `Loading index from ${sanitizeProgressTarget(parsed.locator)}`,
            () => loadTrustedWellKnownIndex(parsed.locator, config, allowUntrusted, signal),
            { done: `Loaded index from ${sanitizeProgressTarget(parsed.locator)}` },
          )
        : undefined;

    return { source: parsed, preloadedIndex, wkProbeError: undefined };
  }

  const gitTrust = evaluateTrust(parsed, config);
  const wkTrust = evaluateTrust(wkCandidate, config);
  const gitAllowed = Boolean(allowUntrusted) || gitTrust.action !== "deny";
  const wkAllowed = Boolean(allowUntrusted) || wkTrust.action !== "deny";

  if (!gitAllowed && !wkAllowed)
    throw new KaskError(
      "TRUST_DENIED",
      `Source "${parsed.repoKey}" (or "${wkCandidate.repoKey}") is not in trust allowlist (mode: ${config.trust.mode}).`,
    );

  let wkProbeError: unknown;

  if (wkAllowed) {
    const target = sanitizeProgressTarget(wkCandidate.locator);

    const probe = await runStep(
      `Checking ${target}`,
      async () => {
        try {
          const index = await loadTrustedWellKnownIndex(
            wkCandidate.locator,
            config,
            allowUntrusted,
            signal,
          );

          return { ok: true as const, index };
        } catch (err) {
          if (signal?.aborted || !gitAllowed) throw err;

          if (
            err instanceof KaskError &&
            (err.code === "TRUST_DENIED" ||
              (err.code === "INVALID_SCHEMA" && err.details?.["schema"] !== undefined))
          )
            throw err;

          const existingVault = await readVaultLock(env).catch(() => null);

          const existingWk = existingVault
            ? getOwn(existingVault.repos, wkCandidate.repoKey)
            : undefined;

          if (existingWk?.sourceType === "well-known") throw err;

          return { ok: false as const, error: err };
        }
      },
      {
        delayMs: 120,
        done: (res) => (res.ok ? `Loaded index from ${target}` : `Using git for ${target}`),
      },
    );

    if (probe.ok) {
      if (wkTrust.action === "warn" && wkTrust.reason) warnings.push(wkTrust.reason);

      return { source: wkCandidate, preloadedIndex: probe.index, wkProbeError: undefined };
    }

    wkProbeError = probe.error;
  }

  if (gitTrust.action === "warn" && gitTrust.reason) warnings.push(gitTrust.reason);

  return { source: parsed, preloadedIndex: undefined, wkProbeError };
}

export async function addToVault(rawSource: string, options: AddToVaultOptions = {}) {
  const env = options.env ?? process.env;
  const cwd = options.cwd ?? process.cwd();
  const parsed = parseAddress(rawSource, { cwd, env });

  if (parsed.kind === "preset" || parsed.kind === "shorthand")
    throw new KaskError(
      "INVALID_REF",
      `Cannot add "${rawSource}": specify a repository (<owner>/<repo>, git URL, or local path) or a website publishing /.well-known/agent-skills/ (<domain> or https://<domain>[/<path>]).`,
    );

  const [config, warnings] = [await readConfig(env), [] as string[]];

  const { source, preloadedIndex, wkProbeError } = await resolveAddSource(
    rawSource,
    parsed,
    config,
    env,
    options.allowUntrusted,
    warnings,
    options.signal,
  );

  throwIfAborted(options.signal);

  const selectionOpts = {
    wholeRepoRequested: options.all === true,
    requestedPatterns: parseSkillPatterns([
      ...(options.skills ?? []),
      ...(source.skillName ? [source.skillName] : []),
    ]),
    excludePatterns: parseSkillPatterns(options.exclude),
    pickSkills: options.pickSkills,
  };

  const preloadedSelection =
    source.kind === "well-known" && preloadedIndex
      ? await selectSkillsToAdd(
          preloadedIndex.entries,
          {
            repoKey: source.repoKey,
            availableSkills: preloadedIndex.entries.map((e) => e.name).sort(),
            invalidSkills: [],
          },
          selectionOpts,
        )
      : undefined;

  const only =
    preloadedSelection && !preloadedSelection.isWholeRepoRequest
      ? { only: preloadedSelection.targetSkillNames }
      : {};

  const exclude =
    preloadedSelection?.isWholeRepoRequest && preloadedSelection.excludedSkillNames.length > 0
      ? { exclude: preloadedSelection.excludedSkillNames }
      : {};

  const fetchOpts = {
    env,
    skipFailedSkills: true,
    ...(options.allowUntrusted ? {} : { config }),
    ...(options.signal ? { signal: options.signal } : {}),
    ...(preloadedIndex ? { preloadedIndex } : {}),
    ...only,
    ...exclude,
  };

  let fetched: Awaited<ReturnType<typeof fetchSource>>;

  try {
    const label = displayRepo(source.repoKey);

    fetched = await runStep(`Fetching ${label}`, () => fetchSource(source, fetchOpts), {
      done: (res) =>
        `Fetched ${label} (${res.skills.length} skill${res.skills.length === 1 ? "" : "s"})`,
    });
  } catch (err) {
    if (wkProbeError !== undefined && err instanceof KaskError && err.code === "FETCH_FAILED") {
      throw new KaskError(
        "FETCH_FAILED",
        `${err.summary}\n  well-known check failed: ${errorMessage(wkProbeError)}`,
        {
          cause: err,
          ...(err.details ? { details: err.details } : {}),
          ...(err.hint ? { hint: err.hint } : {}),
        },
      );
    }

    throw err;
  }

  try {
    const validNames = fetched.skills.map((s) => s.name);
    const validSet = new Set(validNames);

    if (preloadedSelection && !preloadedSelection.isWholeRepoRequest) {
      const missing = preloadedSelection.targetSkillNames.filter((req) => !validSet.has(req));

      assertPatternsMatched(missing, fetched);
    }

    if (fetched.skills.length === 0) {
      if (
        !preloadedSelection &&
        !selectionOpts.wholeRepoRequested &&
        selectionOpts.requestedPatterns.length > 0
      ) {
        assertPatternsMatched(
          matchSkillPatterns(fetched.availableSkills, selectionOpts.requestedPatterns).unmatched,
          fetched,
        );
      }

      const invalidDetail =
        fetched.invalidSkills.length > 0
          ? `\nInvalid SKILL.md entries:\n${fetched.invalidSkills.map((x) => `  - ${x.path}: ${x.errors.join("; ")}`).join("\n")}`
          : "";

      throw new KaskError(
        "SPEC_INVALID",
        `No valid Agent Skills found in "${rawSource}".${invalidDetail}`,
      );
    }

    for (const bad of fetched.invalidSkills)
      warnings.push(
        bad.name
          ? `Skipped "${bad.name}" (${bad.path}) in "${fetched.repoKey}": ${bad.errors.join("; ")}`
          : `Skipped invalid SKILL.md at "${bad.path}" in "${fetched.repoKey}": ${bad.errors.join("; ")}`,
      );

    warnings.push(...fetched.discoveryWarnings);

    const { targetSkillNames, excludedSkillNames, isWholeRepoRequest } = preloadedSelection
      ? {
          ...preloadedSelection,
          targetSkillNames: preloadedSelection.isWholeRepoRequest
            ? validNames
            : preloadedSelection.targetSkillNames,
        }
      : await selectSkillsToAdd(fetched.skills, fetched, selectionOpts);

    const selectedDiscovered = fetched.skills.filter((s) => targetSkillNames.includes(s.name));

    for (const s of selectedDiscovered) {
      if (s.hasScripts)
        warnings.push(
          `Skill "${fetched.repoKey}#${s.name}" contains a scripts/ directory; inspect scripts with \`kask inspect ${fetched.repoKey}#${s.name}\`.`,
        );

      for (const warning of s.warnings)
        if (!warning.startsWith("Skill contains a scripts/ directory"))
          warnings.push(`Skill "${fetched.repoKey}#${s.name}": ${warning}`);
    }

    return await withVaultLock(async () => {
      throwIfAborted(options.signal);

      const vault = await readVaultLock(env);

      const { repoKey: targetRepoKey, repoName } =
        fetched.host === "local"
          ? resolveLocalRepoIdentity(vault, fetched.repoKey, fetched.repo, fetched.locator)
          : { repoKey: fetched.repoKey, repoName: fetched.repo };

      const existingRepo = getOwn(vault.repos, targetRepoKey);

      const storedNewSkills = await storeDiscoveredSkills(
        selectedDiscovered,
        fetched.commitSha,
        env,
        existingRepo?.skills,
        options.signal,
      );

      const mergedSkills: Record<string, VaultSkillRecord> = {
        ...existingRepo?.skills,
        ...storedNewSkills,
      };

      const staleExcludedNames =
        isWholeRepoRequest && existingRepo && selectionOpts.excludePatterns.length > 0
          ? matchSkillPatterns(Object.keys(existingRepo.skills), selectionOpts.excludePatterns)
              .matched
          : [];

      const effectiveExcluded = [...new Set([...excludedSkillNames, ...staleExcludedNames])];

      if (isWholeRepoRequest) for (const name of effectiveExcluded) delete mergedSkills[name];
      else if (existingRepo && fetched.sourceType === "git") {
        const movedExisting = Object.entries(existingRepo.skills)
          .filter(
            ([name, prev]) =>
              !targetSkillNames.includes(name) && prev.commitSha !== fetched.commitSha,
          )
          .map(([name]) => name);

        if (movedExisting.length > 0)
          warnings.push(
            `Upstream "${targetRepoKey}" moved to ${fetched.commitSha.slice(0, 12)} since previously added skill(s) [${movedExisting.join(", ")}] were fetched. Existing pinned skills were preserved; run \`kask update ${targetRepoKey}\` to align all skills.`,
          );
      }

      const nextSelection: "all" | string[] =
        isWholeRepoRequest || existingRepo?.selection === "all"
          ? "all"
          : [...new Set([...(existingRepo?.selection ?? []), ...targetSkillNames])].sort();

      const priorExcluded = (existingRepo?.excludedSkills ?? []).filter(
        (name) => !targetSkillNames.includes(name) && !Object.hasOwn(mergedSkills, name),
      );

      const remainingExcluded = isWholeRepoRequest
        ? [...new Set([...priorExcluded, ...effectiveExcluded])]
            .filter((name) => !Object.hasOwn(mergedSkills, name))
            .sort()
        : priorExcluded;

      const routerOwner = fetched.sourceType === "well-known" ? undefined : fetched.owner;

      const detectedRouter = await detectInstalledRouterSkill(mergedSkills, routerOwner, env);

      throwIfAborted(options.signal);

      vault.repos[targetRepoKey] = {
        source: fetched.locator,
        sourceType: fetched.sourceType,
        host: fetched.host,
        owner: fetched.owner,
        repo: repoName,
        ref: fetched.ref,
        commitSha: fetched.commitSha,
        selection: nextSelection,
        discoveryVersion: DISCOVERY_VERSION,
        ...(remainingExcluded.length > 0 ? { excludedSkills: remainingExcluded } : {}),
        detectedRouter,
        availableSkills: fetched.availableSkills,
        skills: mergedSkills,
      } satisfies VaultRepoRecord;

      await writeVaultLock(vault, env);

      return {
        repoKey: targetRepoKey,
        source: fetched.locator,
        ref: fetched.ref,
        commitSha: fetched.commitSha,
        addedSkills: targetSkillNames
          .map((n) => getOwn(mergedSkills, n))
          .filter((s): s is VaultSkillRecord => s !== undefined),
        selection: nextSelection,
        wholeRepoSelected: isWholeRepoRequest,
        detectedRouter,
        warnings,
      };
    }, env);
  } finally {
    await fetched.cleanup();
  }
}
