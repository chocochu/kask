import { readFile } from "node:fs/promises";
import { join, posix } from "node:path";

import { KaskError } from "../core/errors";
import { getTreeDir } from "../core/paths";
import { parseSkillMarkdown } from "../core/spec";
import type { RuntimeEnv, VaultSkillRecord } from "../types";

export const isGlobPattern = (pattern: string) => /[*?[{]/.test(pattern);

export function parseSkillPatterns(rawPatterns: ReadonlyArray<string> | undefined) {
  if (!rawPatterns || rawPatterns.length === 0) return [] as string[];

  const result: string[] = [];
  const seen = new Set<string>();

  for (const raw of rawPatterns) {
    let brace = 0;
    let inBracket = false;
    let start = 0;
    let count = 0;

    for (let i = 0; i <= raw.length; i += 1) {
      const ch = i < raw.length ? raw[i] : ",";

      if (ch === "\\" && i + 1 < raw.length) {
        i += 1;

        continue;
      }

      if (ch === "[" && !inBracket) inBracket = true;
      else if (ch === "]" && inBracket) inBracket = false;
      else if (ch === "{" && !inBracket) brace += 1;
      else if (ch === "}" && !inBracket) {
        if (brace === 0)
          throw new KaskError("INVALID_ARGS", `Invalid skill pattern "${raw}": unmatched "}".`);

        brace -= 1;
      } else if (ch === "," && !inBracket && brace === 0) {
        const part = raw.slice(start, i).trim();

        if (part) {
          count += 1;

          if (!seen.has(part)) {
            seen.add(part);

            result.push(part);
          }
        }

        start = i + 1;
      }
    }

    if (inBracket || brace > 0) {
      throw new KaskError(
        "INVALID_ARGS",
        `Invalid skill pattern "${raw.slice(start).trim() || raw}": unclosed "${inBracket ? "[" : "{"}".`,
      );
    }

    if (count === 0) throw new KaskError("INVALID_ARGS", "Skill selector cannot be empty.");
  }

  return result;
}

export function matchSkillPatterns(avail: ReadonlyArray<string>, patterns: ReadonlyArray<string>) {
  const availSet = new Set(avail);
  const matched = new Set<string>();
  const unmatched = new Set<string>();

  for (const pat of parseSkillPatterns(patterns)) {
    if (availSet.has(pat)) {
      matched.add(pat);

      continue;
    }

    const hits = isGlobPattern(pat) ? avail.filter((n) => posix.matchesGlob(n, pat)) : [];

    if (hits.length === 0) unmatched.add(pat);
    else for (const n of hits) matched.add(n);
  }

  return { matched: [...matched].sort(), unmatched: [...unmatched].sort() };
}

export function applySkillExclusions(
  selected: ReadonlyArray<string>,
  available: ReadonlyArray<string>,
  excludePatterns: ReadonlyArray<string>,
) {
  const patterns = parseSkillPatterns(excludePatterns);

  if (patterns.length === 0)
    return { kept: [...new Set(selected)].sort(), excluded: [] as string[] };

  const { matched } = matchSkillPatterns([...new Set([...available, ...selected])], patterns);
  const ex = new Set(matched);

  return { kept: [...new Set(selected)].filter((n) => !ex.has(n)).sort(), excluded: matched };
}

export function assertSkillsNotAllExcluded(
  res: { kept: string[]; excluded: string[] },
  excludePatterns: ReadonlyArray<string>,
  repoKey: string,
) {
  if (excludePatterns.length > 0 && res.kept.length === 0) {
    throw new KaskError(
      "INVALID_ARGS",
      `All matching skills in "${repoKey}" were excluded (${res.excluded.join(", ") || excludePatterns.join(", ")}).`,
    );
  }
}

export async function pickFromEligibleSkills(
  entries: ReadonlyArray<{ name: string; description: string }>,
  eligibleNames: ReadonlyArray<string>,
  pickSkills: (
    available: Array<{ name: string; description: string }>,
  ) => Promise<string[] | "all">,
) {
  const set = new Set(eligibleNames);
  const eligible = entries.filter((e) => set.has(e.name));

  if (eligible.length === 0 || entries.length <= 1) return "all" as const;

  const picked = await pickSkills(eligible.map(({ name, description }) => ({ name, description })));

  if (picked !== "all" && picked.length === 0)
    throw new KaskError("INVALID_ARGS", "No skills selected.");

  return picked;
}

export interface SkillCatalogView {
  repoKey: string;
  availableSkills: ReadonlyArray<string>;
  invalidSkills: ReadonlyArray<{ name?: string; errors: string[] }>;
}

export function assertPatternsMatched(unmatched: ReadonlyArray<string>, catalog: SkillCatalogView) {
  const invalidNames = catalog.invalidSkills
    .map((x) => x.name)
    .filter((n): n is string => n !== undefined);

  for (const pat of unmatched) {
    const matchedInvalid = matchSkillPatterns(invalidNames, [pat]).matched[0];

    const failure = matchedInvalid
      ? catalog.invalidSkills.find((x) => x.name === matchedInvalid)
      : undefined;

    if (failure)
      throw new KaskError(
        "SPEC_INVALID",
        `Skill "${failure.name ?? pat}" from "${catalog.repoKey}" could not be added: ${failure.errors.join("; ")}`,
      );

    const prefix = isGlobPattern(pat)
      ? `Skill pattern "${pat}" matched no skills`
      : `Skill "${pat}" not found`;

    throw new KaskError(
      "NOT_FOUND",
      `${prefix} in "${catalog.repoKey}". Available: ${catalog.availableSkills.join(", ")}.`,
    );
  }
}

export async function detectInstalledRouterSkill(
  skills: Record<string, VaultSkillRecord>,
  owner: string | undefined,
  env: RuntimeEnv = process.env,
) {
  const records = Object.values(skills).sort((a, b) =>
    a.name < b.name ? -1 : a.name > b.name ? 1 : 0,
  );

  if (records.length < 2) return null;

  const skillNames = records.map((s) => s.name);
  let bestCandidate: { name: string; score: number } | null = null;

  for (const rec of records) {
    const raw = await readFile(join(getTreeDir(rec.treeDigest, env), "SKILL.md"), "utf8").catch(
      () => null,
    );

    const parsed = raw ? parseSkillMarkdown(raw).parsed : undefined;
    const desc = parsed?.frontmatter.description ?? rec.description;
    const text = `${desc}\n${parsed?.body ?? ""}`.toLowerCase();
    const otherNames = skillNames.filter((n) => n !== rec.name);
    const referencedCount = otherNames.filter((other) => text.includes(other.toLowerCase())).length;
    let score = referencedCount >= 2 ? referencedCount * 10 : 0;

    if (
      rec.name.startsWith("ask-") ||
      rec.name.endsWith("-router") ||
      rec.name === "router" ||
      (owner && rec.name === owner.toLowerCase())
    )
      score += 15;

    if (rec.sourcePath === ".") score += 10;

    if (score >= 20 && (!bestCandidate || score > bestCandidate.score))
      bestCandidate = { name: rec.name, score };
  }

  return bestCandidate?.name ?? null;
}
