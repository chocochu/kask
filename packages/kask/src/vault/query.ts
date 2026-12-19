import { readFile } from "node:fs/promises";
import { join } from "node:path";

import MiniSearch from "minisearch";

import { listSkillTreeFiles } from "../core/digest";
import { KaskError } from "../core/errors";
import { getTreeDir } from "../core/paths";
import { reportProgress, runStep } from "../core/progress";
import { parseSkillMarkdown } from "../core/spec";
import type {
  ProjectLock,
  RuntimeEnv,
  VaultLock,
  VaultRepoRecord,
  VaultSkillRecord,
} from "../types";

interface VaultListItem {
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

interface VaultSearchMatch extends VaultListItem {
  score: number;
  matchedFields: string[];
  matchedTerms: string[];
  snippet?: string;
}

interface SearchDoc extends VaultListItem {
  body: string;
}

const METADATA_FIELDS = ["name", "tags", "description", "repo"];
const SNIPPET_MAX_LENGTH = 160;

const STOPWORDS = new Set([
  "a",
  "an",
  "and",
  "are",
  "as",
  "at",
  "be",
  "by",
  "for",
  "from",
  "how",
  "in",
  "is",
  "it",
  "of",
  "on",
  "or",
  "that",
  "the",
  "this",
  "to",
  "with",
]);

function processTerm(term: string) {
  const lower = term.toLowerCase();

  return STOPWORDS.has(lower) ? null : lower;
}

function wordPattern(word: string) {
  const escaped = word.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

  return new RegExp(`(?<![\\p{L}\\p{N}])${escaped}(?![\\p{L}\\p{N}])`, "u");
}

async function readSkillBody(treeDigest: string, env: RuntimeEnv) {
  const raw = await readFile(join(getTreeDir(treeDigest, env), "SKILL.md"), "utf8").catch(() => "");

  return parseSkillMarkdown(raw).parsed?.body ?? "";
}

function findBodySnippet(body: string, terms: ReadonlyArray<string>) {
  const patterns = terms.map(wordPattern);

  const lines = body
    .split(/\r?\n/)
    .map((raw) => ({
      heading: /^\s*#/.test(raw),
      text: raw.replace(/^\s*(?:(?:#+|[-*+>]|\d+\.)\s+)?/, "").trim(),
    }))
    .filter(({ text }) => patterns.some((pattern) => pattern.test(text.toLowerCase())));

  const line = (lines.find(({ heading }) => !heading) ?? lines[0])?.text;

  if (!line) return undefined;

  if (line.length <= SNIPPET_MAX_LENGTH) return line;

  const lower = line.toLowerCase();
  const matchAt = Math.min(...patterns.map((p) => lower.search(p)).filter((i) => i >= 0));
  const start = Math.max(0, Math.min(matchAt - 40, line.length - SNIPPET_MAX_LENGTH));
  const end = start + SNIPPET_MAX_LENGTH;

  return `${start > 0 ? "..." : ""}${line.slice(start, end)}${end < line.length ? "..." : ""}`;
}

export function activeSkillIds(lock: ProjectLock | null) {
  const ids = new Set<string>();

  for (const entry of lock?.entries ?? []) {
    if (entry.kind === "pack") {
      for (const member of entry.members) ids.add(`${entry.id}#${member.name}`);
    } else {
      ids.add(entry.id);
    }
  }

  return ids;
}

export async function searchVaultSkills(
  vault: VaultLock,
  query: string,
  options?: { limit?: number | undefined; env?: RuntimeEnv | undefined },
) {
  const rawQuery = query.trim();
  const all = flattenVaultSkills(vault);

  if (!rawQuery) {
    const emptyMatches: VaultSearchMatch[] = all.map((item) => ({
      ...item,
      score: 1,
      matchedFields: ["all"],
      matchedTerms: [],
    }));

    return options?.limit ? emptyMatches.slice(0, options.limit) : emptyMatches;
  }

  if (all.length === 0) {
    return [] as VaultSearchMatch[];
  }

  const env = options?.env ?? process.env;

  return runStep(
    "Searching vault skills",
    async () => {
      reportProgress(`reading ${all.length} skill files`);

      const docs: SearchDoc[] = await Promise.all(
        all.map(async (item) => ({ ...item, body: await readSkillBody(item.treeDigest, env) })),
      );

      reportProgress("indexing skills");

      const byId = new Map(docs.map((doc) => [doc.id, doc]));

      const index = new MiniSearch<SearchDoc>({
        idField: "id",
        fields: [...METADATA_FIELDS, "body"],
        tokenize: (text) => text.split(/[^\p{L}\p{N}]+/u).filter(Boolean),
        processTerm,
        extractField: (doc, fieldName) => {
          if (fieldName === "tags") return doc.tags.join(" ");

          if (fieldName === "repo") return `${doc.repoKey} ${doc.owner}/${doc.repo}`;

          return doc[fieldName as "id" | "name" | "description" | "body"];
        },
        logger: () => {},
      });

      index.addAll(docs);

      reportProgress("ranking matches");

      const boost = { name: 4, tags: 2.5, description: 1.5, repo: 1, body: 0.5 };

      const metadataResults = index.search(rawQuery, {
        fields: METADATA_FIELDS,
        boost,
        prefix: true,
        fuzzy: (term) => (term.length >= 4 ? 0.25 : false),
        combineWith: "OR",
      });

      const bodyResults = index.search(rawQuery, { fields: ["body"], boost, combineWith: "OR" });

      const merged = new Map<string, { score: number; fields: Set<string>; terms: Set<string> }>();

      for (const res of [...metadataResults, ...bodyResults]) {
        const entry = merged.get(String(res.id)) ?? {
          score: 0,
          fields: new Set(),
          terms: new Set(),
        };

        entry.score += res.score;

        for (const fields of Object.values(res.match)) for (const f of fields) entry.fields.add(f);

        for (const term of res.terms) entry.terms.add(term);

        merged.set(String(res.id), entry);
      }

      const bodyTermsById = new Map(bodyResults.map((res) => [String(res.id), res.terms]));

      const scored: VaultSearchMatch[] = [];

      for (const [id, entry] of merged) {
        const doc = byId.get(id);

        if (!doc) continue;

        const { body, ...item } = doc;
        const bodyTerms = bodyTermsById.get(id);
        const snippet = bodyTerms ? findBodySnippet(body, bodyTerms) : undefined;

        scored.push({
          ...item,
          score: Math.round(entry.score * 100) / 100,
          matchedFields: [...entry.fields].sort(),
          matchedTerms: [...entry.terms].sort(),
          ...(snippet ? { snippet } : {}),
        });
      }

      scored.sort((a, b) => b.score - a.score || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));

      return options?.limit ? scored.slice(0, options.limit) : scored;
    },
    {
      delayMs: 120,
      done: (matches) => `Found ${matches.length} matching skill${matches.length === 1 ? "" : "s"}`,
    },
  );
}

interface InspectedSkill {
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
