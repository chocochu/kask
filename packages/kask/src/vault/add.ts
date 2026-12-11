import { createHash } from "node:crypto";
import { resolve } from "node:path";
import { parseAddress } from "../core/addressing";
import { readConfig } from "../core/config";
import { KaskError } from "../core/errors";
import { readVaultLock, withVaultLock, writeVaultLock } from "./catalog";
import { evaluateTrust, fetchSource, storeDiscoveredSkills } from "./discover";
import { loadWellKnownIndex } from "./well-known";
import type { RuntimeEnv, VaultLock, VaultRepoRecord, VaultSkillRecord } from "../types";

export function resolveLocalRepoIdentity(
  vault: VaultLock,
  defaultRepoKey: string,
  defaultRepoName: string,
  locator: string,
) {
  const normalizedLocator = resolve(locator);

  for (const [key, rec] of Object.entries(vault.repos)) {
    if (rec.host === "local" && resolve(rec.source) === normalizedLocator) {
      return { repoKey: key, repoName: rec.repo };
    }
  }

  const existing = vault.repos[defaultRepoKey];

  if (!existing || resolve(existing.source) === normalizedLocator) {
    return { repoKey: defaultRepoKey, repoName: defaultRepoName };
  }

  const suffix = createHash("sha256").update(normalizedLocator).digest("hex").slice(0, 6);
  const disambiguatedRepo = `${defaultRepoName}-${suffix}`;

  return {
    repoKey: `_local/${disambiguatedRepo}`,
    repoName: disambiguatedRepo,
  };
}

export interface AddToVaultOptions {
  skills?: string[] | undefined;
  all?: boolean | undefined;
  pickSkills?:
    | ((available: Array<{ name: string; description: string }>) => Promise<string[] | "all">)
    | undefined;
  allowUntrusted?: boolean | undefined;
  cwd?: string | undefined;
  env?: RuntimeEnv | undefined;
}

interface AddToVaultResult {
  repoKey: string;
  source: string;
  ref: string;
  commitSha: string;
  addedSkills: VaultSkillRecord[];
  selection: "all" | string[];
  detectedRouter: string | null;
  warnings: string[];
}

export async function addToVault(rawSource: string, options: AddToVaultOptions = {}) {
  const env = options.env ?? process.env;
  const cwd = options.cwd ?? process.cwd();
  const parsed = parseAddress(rawSource, { cwd, env });

  if (parsed.kind === "preset" || parsed.kind === "shorthand") {
    throw new KaskError(
      "INVALID_REF",
      `Cannot add "${rawSource}": specify a repository (<owner>/<repo>, git URL, or local path) or a website publishing /.well-known/agent-skills/ (<domain> or https://<domain>).`,
    );
  }

  const config = await readConfig(env);

  const trust = evaluateTrust(parsed, config);
  const warnings: string[] = [];

  if (trust.action === "deny" && !options.allowUntrusted) {
    throw new KaskError("TRUST_DENIED", trust.reason ?? `Untrusted source: ${parsed.repoKey}`);
  }

  if (trust.action === "warn" && trust.reason) {
    warnings.push(trust.reason);
  }

  const requestedSkills = new Set<string>(options.skills ?? []);

  if (parsed.skillName) {
    requestedSkills.add(parsed.skillName);
  }

  let wholeRepoRequested = options.all === true;

  if (parsed.kind === "well-known" && !wholeRepoRequested && requestedSkills.size === 0) {
    const index = await loadWellKnownIndex(parsed.locator);

    const picked =
      options.pickSkills && index.entries.length > 1
        ? await options.pickSkills(
            index.entries.map(({ name, description }) => ({ name, description })),
          )
        : "all";

    if (picked !== "all" && picked.length === 0) {
      throw new KaskError("INVALID_ARGS", "No skills selected.");
    }

    wholeRepoRequested = picked === "all";

    for (const name of picked === "all" ? [] : picked) requestedSkills.add(name);
  }

  const fetched = await fetchSource(parsed, {
    env,
    skipFailedSkills: true,
    ...(options.allowUntrusted ? {} : { config }),
    ...(!wholeRepoRequested && requestedSkills.size > 0 ? { only: [...requestedSkills] } : {}),
  });

  try {
    for (const req of wholeRepoRequested ? [] : requestedSkills) {
      const failure = fetched.invalidSkills.find((x) => x.name === req);

      if (failure) {
        throw new KaskError(
          "SPEC_INVALID",
          `Skill "${req}" from "${fetched.repoKey}" could not be added: ${failure.errors.join("; ")}`,
        );
      }

      if (!fetched.availableSkills.includes(req)) {
        throw new KaskError(
          "NOT_FOUND",
          `Skill "${req}" not found in "${fetched.repoKey}". Available: ${fetched.availableSkills.join(", ")}.`,
        );
      }
    }

    if (fetched.skills.length === 0) {
      const invalidDetail =
        fetched.invalidSkills.length > 0
          ? `\nInvalid SKILL.md entries:\n${fetched.invalidSkills.map((x) => `  - ${x.path}: ${x.errors.join("; ")}`).join("\n")}`
          : "";

      throw new KaskError(
        "SPEC_INVALID",
        `No valid Agent Skills found in "${rawSource}".${invalidDetail}`,
      );
    }

    for (const bad of fetched.invalidSkills) {
      warnings.push(
        bad.name
          ? `Skipped "${bad.name}" (${bad.path}) in "${fetched.repoKey}": ${bad.errors.join("; ")}`
          : `Skipped invalid SKILL.md at "${bad.path}" in "${fetched.repoKey}": ${bad.errors.join("; ")}`,
      );
    }

    warnings.push(...fetched.discoveryWarnings);

    let targetSkillNames: string[];
    let isWholeRepoRequest = false;

    if (wholeRepoRequested) {
      targetSkillNames = fetched.skills.map((s) => s.name);

      isWholeRepoRequest = true;
    } else if (requestedSkills.size > 0) {
      const availableSet = new Set(fetched.skills.map((s) => s.name));

      for (const req of requestedSkills) {
        if (!availableSet.has(req)) {
          throw new KaskError(
            "NOT_FOUND",
            `Skill "${req}" not found in "${fetched.repoKey}". Available: ${fetched.availableSkills.join(", ")}.`,
          );
        }
      }

      targetSkillNames = [...requestedSkills].sort();
    } else if (options.pickSkills && fetched.skills.length > 1) {
      const picked = await options.pickSkills(
        fetched.skills.map((s) => ({ name: s.name, description: s.description })),
      );

      if (picked !== "all" && picked.length === 0) {
        throw new KaskError("INVALID_ARGS", "No skills selected.");
      }

      isWholeRepoRequest = picked === "all";

      targetSkillNames =
        picked === "all" ? fetched.skills.map((s) => s.name) : [...new Set(picked)].sort();
    } else {
      targetSkillNames = fetched.skills.map((s) => s.name);

      isWholeRepoRequest = true;
    }

    const selectedDiscovered = fetched.skills.filter((s) => targetSkillNames.includes(s.name));

    for (const s of selectedDiscovered) {
      if (s.hasScripts) {
        warnings.push(
          `Skill "${fetched.repoKey}#${s.name}" contains a scripts/ directory; inspect scripts with \`kask inspect ${fetched.repoKey}#${s.name}\`.`,
        );
      }
    }

    return await withVaultLock(async () => {
      const vault = await readVaultLock(env);

      const identity =
        fetched.host === "local"
          ? resolveLocalRepoIdentity(vault, fetched.repoKey, fetched.repo, fetched.locator)
          : { repoKey: fetched.repoKey, repoName: fetched.repo };

      const targetRepoKey = identity.repoKey;
      const existingRepo = vault.repos[targetRepoKey];

      const storedNewSkills = await storeDiscoveredSkills(
        selectedDiscovered,
        fetched.commitSha,
        env,
        existingRepo?.skills,
      );

      let mergedSkills: Record<string, VaultSkillRecord>;
      let nextSelection: "all" | string[];

      if (!existingRepo) {
        mergedSkills = storedNewSkills;

        nextSelection = isWholeRepoRequest ? "all" : targetSkillNames;
      } else if (isWholeRepoRequest) {
        mergedSkills = {
          ...existingRepo.skills,
          ...storedNewSkills,
        };

        nextSelection = "all";
      } else {
        mergedSkills = { ...existingRepo.skills };

        const movedExisting: string[] = [];

        for (const [name, prevSkill] of Object.entries(existingRepo.skills)) {
          if (
            !targetSkillNames.includes(name) &&
            prevSkill.commitSha !== fetched.commitSha &&
            fetched.sourceType === "git"
          ) {
            movedExisting.push(name);
          }
        }

        if (movedExisting.length > 0) {
          warnings.push(
            `Upstream "${targetRepoKey}" moved to ${fetched.commitSha.slice(0, 12)} since previously added skill(s) [${movedExisting.join(", ")}] were fetched. Existing pinned skills were preserved; run \`kask update ${targetRepoKey}\` to align all skills.`,
          );
        }

        for (const [name, rec] of Object.entries(storedNewSkills)) {
          mergedSkills[name] = rec;
        }

        nextSelection =
          existingRepo.selection === "all"
            ? "all"
            : [...new Set([...existingRepo.selection, ...targetSkillNames])].sort();
      }

      const remainingExcluded = (existingRepo?.excludedSkills ?? []).filter(
        (name) => !targetSkillNames.includes(name),
      );

      const detectedRouter =
        fetched.detectedRouter === undefined
          ? (existingRepo?.detectedRouter ?? null)
          : fetched.detectedRouter;

      const nextRepoRec: VaultRepoRecord = {
        source: fetched.locator,
        sourceType: fetched.sourceType,
        host: fetched.host,
        owner: fetched.owner,
        repo: identity.repoName,
        ref: fetched.ref,
        selection: nextSelection,
        ...(remainingExcluded.length > 0 ? { excludedSkills: remainingExcluded } : {}),
        detectedRouter,
        availableSkills: fetched.availableSkills,
        skills: mergedSkills,
      };

      vault.repos[targetRepoKey] = nextRepoRec;

      await writeVaultLock(vault, env);

      return {
        repoKey: targetRepoKey,
        source: fetched.locator,
        ref: fetched.ref,
        commitSha: fetched.commitSha,
        addedSkills: targetSkillNames
          .map((n) => mergedSkills[n])
          .filter((s): s is VaultSkillRecord => s !== undefined),
        selection: nextSelection,
        detectedRouter,
        warnings,
      } satisfies AddToVaultResult;
    }, env);
  } finally {
    await fetched.cleanup();
  }
}
