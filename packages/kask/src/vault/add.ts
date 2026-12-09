import { parseAddress } from "../core/addressing";
import { readConfig } from "../core/config";
import { KaskError } from "../core/errors";
import { readVaultLock, withVaultLock, writeVaultLock } from "./catalog";
import { evaluateTrust, fetchSource, storeDiscoveredSkills } from "./discover";
import type { RuntimeEnv, VaultRepoRecord, VaultSkillRecord } from "../types";

export interface AddToVaultOptions {
  skills?: string[] | undefined;
  all?: boolean | undefined;
  pickSkills?:
    ((available: Array<{ name: string; description: string }>) => Promise<string[]>) | undefined;
  allowUntrusted?: boolean | undefined;
  cwd?: string | undefined;
  env?: RuntimeEnv | undefined;
}

export interface AddToVaultResult {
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

  if (parsed.kind !== "git" && parsed.kind !== "local") {
    throw new KaskError(
      "INVALID_REF",
      `Cannot add "${rawSource}": specify a repository (<owner>/<repo>, git URL, or local path).`,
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

  const fetched = await fetchSource(parsed, { env });

  try {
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

    const requestedSkills = new Set<string>(options.skills ?? []);

    if (parsed.skillName) {
      requestedSkills.add(parsed.skillName);
    }

    let targetSkillNames: string[];
    let isWholeRepoRequest = false;

    if (options.all) {
      targetSkillNames = fetched.skills.map((s) => s.name);

      isWholeRepoRequest = true;
    } else if (requestedSkills.size > 0) {
      const availableSet = new Set(fetched.skills.map((s) => s.name));

      for (const req of requestedSkills) {
        if (!availableSet.has(req)) {
          throw new KaskError(
            "NOT_FOUND",
            `Skill "${req}" not found in "${fetched.repoKey}". Available: ${[...availableSet].sort().join(", ")}.`,
          );
        }
      }

      targetSkillNames = [...requestedSkills].sort();
    } else if (options.pickSkills && fetched.skills.length > 1) {
      const picked = await options.pickSkills(
        fetched.skills.map((s) => ({ name: s.name, description: s.description })),
      );

      if (picked.length === 0) {
        throw new KaskError("INVALID_ARGS", "No skills selected.");
      }

      targetSkillNames = [...new Set(picked)].sort();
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

      const existingRepo = vault.repos[fetched.repoKey];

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
            fetched.commitSha !== "local"
          ) {
            movedExisting.push(name);
          }
        }

        if (movedExisting.length > 0) {
          warnings.push(
            `Upstream "${fetched.repoKey}" moved to ${fetched.commitSha.slice(0, 12)} since previously added skill(s) [${movedExisting.join(", ")}] were fetched. Existing pinned skills were preserved; run \`kask update ${fetched.repoKey}\` to align all skills.`,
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

      const nextRepoRec: VaultRepoRecord = {
        source: fetched.locator,
        sourceType: fetched.sourceType,
        host: fetched.host,
        owner: fetched.owner,
        repo: fetched.repo,
        ref: fetched.ref,
        selection: nextSelection,
        detectedRouter: fetched.detectedRouter,
        availableSkills: fetched.skills.map((s) => s.name),
        skills: mergedSkills,
      };

      vault.repos[fetched.repoKey] = nextRepoRec;

      await writeVaultLock(vault, env);

      return {
        repoKey: fetched.repoKey,
        source: fetched.locator,
        ref: fetched.ref,
        commitSha: fetched.commitSha,
        addedSkills: targetSkillNames
          .map((n) => mergedSkills[n])
          .filter((s): s is VaultSkillRecord => s !== undefined),
        selection: nextSelection,
        detectedRouter: fetched.detectedRouter,
        warnings,
      } satisfies AddToVaultResult;
    }, env);
  } finally {
    await fetched.cleanup();
  }
}
