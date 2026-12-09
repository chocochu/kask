import { readFile } from "node:fs/promises";
import { join } from "node:path";
import MiniSearch from "minisearch";
import { listSkillTreeFiles } from "../core/digest";
import { KaskError } from "../core/errors";
import { getTreeDir } from "../core/paths";
import { parseSkillMarkdown } from "../core/spec";
import type { RuntimeEnv, VaultLock, VaultRepoRecord, VaultSkillRecord } from "../types";

export interface VaultListItem {
  id: string;
  repoKey: string;
  owner: string;
  repo: string;
  host: string;
  name: string;
  description: string;
  treeDigest: string;
  commitSha: string;
  hasScripts: boolean;
  hasNativeInvocationFeatures: boolean;
  tags: string[];
}

export function flattenVaultSkills(vault: VaultLock, groupFilter?: string) {
  const items: VaultListItem[] = [];
  const filterLower = groupFilter?.trim().toLowerCase();

  for (const [repoKey, repoRec] of Object.entries(vault.repos)) {
    if (filterLower) {
      const matchesGroup =
        repoKey.toLowerCase() === filterLower ||
        repoKey.toLowerCase().includes(filterLower) ||
        `${repoRec.owner}/${repoRec.repo}`.toLowerCase() === filterLower ||
        repoRec.owner.toLowerCase() === filterLower ||
        repoRec.repo.toLowerCase() === filterLower;

      if (!matchesGroup) continue;
    }

    for (const skill of Object.values(repoRec.skills)) {
      items.push({
        id: `${repoKey}#${skill.name}`,
        repoKey,
        owner: repoRec.owner,
        repo: repoRec.repo,
        host: repoRec.host,
        name: skill.name,
        description: skill.description,
        treeDigest: skill.treeDigest,
        commitSha: skill.commitSha,
        hasScripts: skill.hasScripts,
        hasNativeInvocationFeatures: skill.hasNativeInvocationFeatures,
        tags: skill.tags ?? [],
      });
    }
  }

  items.sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));

  return items;
}

export interface VaultSearchMatch extends VaultListItem {
  score: number;
  matchedFields: string[];
}

export function searchVaultSkills(vault: VaultLock, query: string, options?: { limit?: number }) {
  const rawQuery = query.trim();
  const all = flattenVaultSkills(vault);

  if (!rawQuery) {
    const emptyMatches: VaultSearchMatch[] = all.map((item) => ({
      ...item,
      score: 1,
      matchedFields: ["all"],
    }));

    return options?.limit ? emptyMatches.slice(0, options.limit) : emptyMatches;
  }

  if (all.length === 0) {
    return [] as VaultSearchMatch[];
  }

  const byId = new Map(all.map((item) => [item.id, item]));

  const index = new MiniSearch<VaultListItem>({
    idField: "id",
    fields: ["name", "tags", "description", "repo"],
    extractField: (doc, fieldName) => {
      if (fieldName === "tags") return doc.tags.join(" ");

      if (fieldName === "repo") return `${doc.repoKey} ${doc.owner}/${doc.repo}`;

      return doc[fieldName as "name" | "description"];
    },
    logger: () => {},
  });

  index.addAll(all);

  const results = index.search(rawQuery, {
    boost: { name: 4, tags: 2.5, description: 1.5, repo: 1 },
    prefix: true,
    fuzzy: (term) => (term.length >= 4 ? 0.25 : false),
    combineWith: "OR",
  });

  const scored: VaultSearchMatch[] = [];

  for (const res of results) {
    const item = byId.get(String(res.id));

    if (!item) continue;

    const matchedFields = [...new Set(Object.values(res.match).flat())].sort();

    scored.push({
      ...item,
      score: Math.round(res.score * 100) / 100,
      matchedFields,
    });
  }

  scored.sort((a, b) => b.score - a.score || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));

  return options?.limit ? scored.slice(0, options.limit) : scored;
}

export interface InspectedSkill {
  id: string;
  repoKey: string;
  name: string;
  description: string;
  treeDigest: string;
  commitSha: string;
  sourcePath: string;
  source: string;
  ref: string;
  treeDir: string;
  hasScripts: boolean;
  hasNativeInvocationFeatures: boolean;
  nativeInvocationReasons: string[];
  frontmatter: Record<string, unknown>;
  files: Array<{ path: string; kind: "file" | "symlink"; executable?: boolean; target?: string }>;
  directories: {
    scripts: string[];
    references: string[];
    assets: string[];
  };
  body?: string;
}

export async function inspectVaultSkill(
  repoKey: string,
  repoRec: VaultRepoRecord,
  skill: VaultSkillRecord,
  options?: { includeBody?: boolean | undefined; env?: RuntimeEnv | undefined },
) {
  const env = options?.env ?? process.env;
  const treeDir = getTreeDir(skill.treeDigest, env);
  const skillMdPath = join(treeDir, "SKILL.md");

  let raw = "";

  try {
    raw = await readFile(skillMdPath, "utf8");
  } catch {
    throw new KaskError(
      "NOT_FOUND",
      `Skill tree "${skill.treeDigest}" for "${repoKey}#${skill.name}" is missing SKILL.md at "${treeDir}". Run \`kask vault restore\`.`,
    );
  }

  const { parsed } = parseSkillMarkdown(raw);

  const files = await listSkillTreeFiles(treeDir);

  const scripts = files.filter((f) => f.path.startsWith("scripts/")).map((f) => f.path);
  const references = files.filter((f) => f.path.startsWith("references/")).map((f) => f.path);
  const assets = files.filter((f) => f.path.startsWith("assets/")).map((f) => f.path);

  return {
    id: `${repoKey}#${skill.name}`,
    repoKey,
    name: skill.name,
    description: skill.description,
    treeDigest: skill.treeDigest,
    commitSha: skill.commitSha,
    sourcePath: skill.sourcePath,
    source: repoRec.source,
    ref: repoRec.ref,
    treeDir,
    hasScripts: skill.hasScripts || scripts.length > 0,
    hasNativeInvocationFeatures:
      parsed?.hasNativeInvocationFeatures ?? skill.hasNativeInvocationFeatures,
    nativeInvocationReasons: parsed?.nativeInvocationReasons ?? [],
    frontmatter: (parsed?.frontmatter ?? {}) as Record<string, unknown>,
    files,
    directories: { scripts, references, assets },
    ...(options?.includeBody ? { body: parsed?.body ?? raw } : {}),
  } satisfies InspectedSkill;
}
