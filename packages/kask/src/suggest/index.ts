import { resolve } from "node:path";
import { readProjectLock } from "../project/io";
import { readVaultLock } from "../vault/catalog";
import { flattenVaultSkills } from "../vault/query";
import { detectProjectSignals, type DetectedSignal } from "./signals";
import type { RuntimeEnv } from "../types";

export interface SuggestedSkill {
  id: string;
  repoKey: string;
  name: string;
  description: string;
  score: number;
  matchedSignals: string[];
  alreadyActive: boolean;
}

export interface SuggestReport {
  projectDir: string;
  signals: DetectedSignal[];
  suggestions: SuggestedSkill[];
}

function escapeRegExp(str: string) {
  return str.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function containsSignalWord(haystack: string, signal: string) {
  return new RegExp(`(?:^|[^a-z0-9])${escapeRegExp(signal)}(?:$|[^a-z0-9])`).test(haystack);
}

export async function suggestSkillsForProject(options?: {
  projectDir?: string | undefined;
  limit?: number | undefined;
  env?: RuntimeEnv | undefined;
}) {
  const env = options?.env ?? process.env;
  const projectDir = resolve(options?.projectDir ?? process.cwd());

  const signals = await detectProjectSignals(projectDir);

  const vault = await readVaultLock(env);

  const lock = await readProjectLock(projectDir);

  const activeIds = new Set<string>();
  const activeNames = new Set<string>();

  if (lock) {
    for (const entry of lock.entries) {
      activeIds.add(entry.id);

      activeNames.add(entry.publicName);

      if (entry.kind === "pack") {
        for (const m of entry.members) {
          activeIds.add(`${entry.id}#${m.name}`);

          activeNames.add(m.name);
        }
      }
    }
  }

  const allVaultSkills = flattenVaultSkills(vault);
  const suggestions: SuggestedSkill[] = [];

  for (const skill of allVaultSkills) {
    let score = 0;
    const matchedSignals = new Set<string>();

    const nameLower = skill.name.toLowerCase();
    const descLower = skill.description.toLowerCase();
    const repoLower = `${skill.repoKey} ${skill.owner} ${skill.repo}`.toLowerCase();
    const tagsLower = skill.tags.map((t) => t.toLowerCase());

    for (const sig of signals) {
      let hit = false;

      if (nameLower === sig.signal || containsSignalWord(nameLower, sig.signal)) {
        score += sig.weight * 3;

        hit = true;
      }

      if (tagsLower.some((t) => t === sig.signal || containsSignalWord(t, sig.signal))) {
        score += sig.weight * 2.5;

        hit = true;
      }

      if (containsSignalWord(descLower, sig.signal)) {
        score += sig.weight * 1.5;

        hit = true;
      }

      if (containsSignalWord(repoLower, sig.signal)) {
        score += sig.weight;

        hit = true;
      }

      if (hit) {
        matchedSignals.add(sig.signal);
      }
    }

    if (score > 0) {
      suggestions.push({
        id: skill.id,
        repoKey: skill.repoKey,
        name: skill.name,
        description: skill.description,
        score: Math.round(score),
        matchedSignals: [...matchedSignals].sort(),
        alreadyActive: activeIds.has(skill.id) || activeNames.has(skill.name),
      });
    }
  }

  suggestions.sort((a, b) => {
    if (a.alreadyActive !== b.alreadyActive) return a.alreadyActive ? 1 : -1;

    return b.score - a.score || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
  });

  const limited = options?.limit ? suggestions.slice(0, options.limit) : suggestions;

  return {
    projectDir,
    signals,
    suggestions: limited,
  } satisfies SuggestReport;
}
