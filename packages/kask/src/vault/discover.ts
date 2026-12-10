import { lstat, readdir, stat } from "node:fs/promises";
import { basename, join, relative, resolve } from "node:path";
import type { ParsedSource } from "../core/addressing";
import { KaskError } from "../core/errors";
import { toPosixPath } from "../core/paths";
import { extractSkillTags, validateSkillDirectory } from "../core/spec";
import { putTree } from "../core/store";
import { cloneGitRepoToTemp } from "./git";
import { isGitRepositoryPath } from "./pinned";
import type { KaskConfig, RuntimeEnv, VaultSkillRecord } from "../types";

interface TrustDecision {
  trusted: boolean;
  action: "allow" | "warn" | "deny";
  reason?: string;
}

export function evaluateTrust(
  source: Pick<
    ParsedSource & { kind: "git" | "local" },
    "kind" | "host" | "owner" | "repo" | "repoKey"
  >,
  config: KaskConfig,
) {
  if (source.kind === "local" || source.host === "local") {
    return { trusted: true, action: "allow" } satisfies TrustDecision;
  }

  if (config.trust.mode === "open") {
    return { trusted: true, action: "allow" } satisfies TrustDecision;
  }

  const hostLower = source.host.toLowerCase();
  const orgKey = `${hostLower}/${source.owner}`.toLowerCase();
  const repoKeyLower = source.repoKey.toLowerCase();

  const isTrusted =
    config.trust.repos.some((r) => r.toLowerCase() === repoKeyLower) ||
    config.trust.orgs.some((o) => o.toLowerCase() === orgKey) ||
    config.trust.hosts.some((h) => h.toLowerCase() === hostLower);

  if (isTrusted) {
    return { trusted: true, action: "allow" } satisfies TrustDecision;
  }

  const reason = `Source "${source.repoKey}" is not in trust allowlist (mode: ${config.trust.mode}).`;

  if (config.trust.mode === "strict") {
    return { trusted: false, action: "deny", reason } satisfies TrustDecision;
  }

  return { trusted: false, action: "warn", reason } satisfies TrustDecision;
}

export interface DiscoveredSkill {
  name: string;
  sourcePath: string;
  absDir: string;
  description: string;
  hasScripts: boolean;
  hasNativeInvocationFeatures: boolean;
  nativeInvocationReasons: string[];
  tags: string[];
  body: string;
  warnings: string[];
}

const SKIP_SCAN_DIRS = new Set([".git", "node_modules", ".crust", "dist", "target", "__pycache__"]);

async function discoverSkillsInDirectory(rootDir: string) {
  const skills: DiscoveredSkill[] = [];
  const invalid: Array<{ path: string; errors: string[] }> = [];
  const warnings: string[] = [];
  const seenPaths = new Map<string, string>();

  async function scan(dir: string, depth: number) {
    if (depth > 5) return;

    const skillMd = join(dir, "SKILL.md");

    const hasSkillMd = await lstat(skillMd)
      .then((s) => s.isFile())
      .catch(() => false);

    if (hasSkillMd) {
      const relPath = toPosixPath(relative(rootDir, dir)) || ".";

      const validation = await validateSkillDirectory(dir, { checkDirNameMatch: false });

      if (validation.valid && validation.parsed) {
        const name = validation.parsed.frontmatter.name;
        const firstPath = seenPaths.get(name);

        if (firstPath !== undefined) {
          warnings.push(
            `Skipped "${relPath}": skill name "${name}" is already used by "${firstPath}".`,
          );
        } else {
          seenPaths.set(name, relPath);

          if (relPath !== "." && basename(dir) !== name) {
            warnings.push(`Added "${relPath}" as "${name}", the name its SKILL.md declares.`);
          }

          skills.push({
            name,
            sourcePath: relPath,
            absDir: dir,
            description: validation.parsed.frontmatter.description,
            hasScripts: validation.hasScripts,
            hasNativeInvocationFeatures: validation.parsed.hasNativeInvocationFeatures,
            nativeInvocationReasons: validation.parsed.nativeInvocationReasons,
            tags: extractSkillTags(validation.parsed.frontmatter),
            body: validation.parsed.body,
            warnings: validation.warnings,
          });
        }
      } else {
        invalid.push({ path: relPath, errors: validation.errors });
      }

      if (relPath !== ".") return;
    }

    let entries: string[];

    try {
      entries = (await readdir(dir)).sort();
    } catch {
      return;
    }

    for (const entry of entries) {
      if (SKIP_SCAN_DIRS.has(entry) || entry.startsWith(".kask")) continue;

      if (entry === "references" || entry === "scripts" || entry === "assets") continue;

      const full = join(dir, entry);

      const st = await lstat(full).catch(() => null);

      if (st?.isDirectory()) {
        await scan(full, depth + 1);
      }
    }
  }

  await scan(rootDir, 0);

  skills.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));

  return { skills, invalid, warnings };
}

function detectUpstreamRouterSkill(skills: ReadonlyArray<DiscoveredSkill>, owner?: string) {
  if (skills.length < 2) return null;

  const skillNames = skills.map((s) => s.name);
  let bestCandidate: { name: string; score: number } | null = null;

  for (const skill of skills) {
    let score = 0;
    const text = `${skill.description}\n${skill.body}`.toLowerCase();
    const otherNames = skillNames.filter((n) => n !== skill.name);
    let referencedCount = 0;

    for (const other of otherNames) {
      if (text.includes(other.toLowerCase())) {
        referencedCount++;
      }
    }

    if (referencedCount >= 2) {
      score += referencedCount * 10;
    }

    if (
      skill.name.startsWith("ask-") ||
      skill.name.endsWith("-router") ||
      skill.name === "router" ||
      (owner && skill.name === owner.toLowerCase())
    ) {
      score += 15;
    }

    if (skill.sourcePath === ".") {
      score += 10;
    }

    if (score >= 20 && (!bestCandidate || score > bestCandidate.score)) {
      bestCandidate = { name: skill.name, score };
    }
  }

  return bestCandidate?.name ?? null;
}

interface FetchedRepoResult {
  repoKey: string;
  sourceType: "git" | "local";
  locator: string;
  host: string;
  owner: string;
  repo: string;
  ref: string;
  commitSha: string;
  skills: DiscoveredSkill[];
  invalidSkills: Array<{ path: string; errors: string[] }>;
  discoveryWarnings: string[];
  detectedRouter: string | null;
  cleanup: () => Promise<void>;
}

export async function fetchSource(
  parsed: Extract<ParsedSource, { kind: "git" | "local" }>,
  options?: { sparsePaths?: string[]; env?: RuntimeEnv },
) {
  const env = options?.env ?? process.env;

  if (parsed.kind === "local") {
    const absPath = resolve(parsed.localPath);

    const exists = await stat(absPath)
      .then((s) => s.isDirectory())
      .catch(() => false);

    if (!exists) {
      throw new KaskError(
        "NOT_FOUND",
        `Local skill source directory does not exist: "${absPath}".`,
      );
    }

    if (await isGitRepositoryPath(absPath)) {
      const refOpt = parsed.ref && parsed.ref !== "local" ? parsed.ref : undefined;

      const cloned = await cloneGitRepoToTemp(absPath, refOpt, options?.sparsePaths, env);

      const { skills, invalid, warnings } = await discoverSkillsInDirectory(cloned.dir);

      const detectedRouter = detectUpstreamRouterSkill(skills, parsed.owner);

      return {
        repoKey: parsed.repoKey,
        sourceType: "git",
        locator: absPath,
        host: parsed.host,
        owner: parsed.owner,
        repo: parsed.repo,
        ref: cloned.resolvedRef,
        commitSha: cloned.commitSha,
        skills,
        invalidSkills: invalid,
        discoveryWarnings: warnings,
        detectedRouter,
        cleanup: cloned.cleanup,
      } satisfies FetchedRepoResult;
    }

    const { skills, invalid, warnings } = await discoverSkillsInDirectory(absPath);

    const detectedRouter = detectUpstreamRouterSkill(skills, parsed.owner);

    return {
      repoKey: parsed.repoKey,
      sourceType: "local",
      locator: absPath,
      host: "local",
      owner: "_local",
      repo: parsed.repo || basename(absPath),
      ref: "local",
      commitSha: "local",
      skills,
      invalidSkills: invalid,
      discoveryWarnings: warnings,
      detectedRouter,
      cleanup: async () => {},
    } satisfies FetchedRepoResult;
  }

  const cloned = await cloneGitRepoToTemp(parsed.locator, parsed.ref, options?.sparsePaths, env);

  const { skills, invalid, warnings } = await discoverSkillsInDirectory(cloned.dir);

  const detectedRouter = detectUpstreamRouterSkill(skills, parsed.owner);

  return {
    repoKey: parsed.repoKey,
    sourceType: "git",
    locator: parsed.locator,
    host: parsed.host,
    owner: parsed.owner,
    repo: parsed.repo,
    ref: cloned.resolvedRef,
    commitSha: cloned.commitSha,
    skills,
    invalidSkills: invalid,
    discoveryWarnings: warnings,
    detectedRouter,
    cleanup: cloned.cleanup,
  } satisfies FetchedRepoResult;
}

export async function storeDiscoveredSkills(
  discovered: ReadonlyArray<DiscoveredSkill>,
  commitSha: string,
  env: RuntimeEnv = process.env,
  existingSkills?: Record<string, VaultSkillRecord>,
) {
  const now = new Date().toISOString();
  const stored: Record<string, VaultSkillRecord> = {};

  for (const skill of discovered) {
    const { digest } = await putTree(skill.absDir, env);

    const prev = existingSkills?.[skill.name];

    stored[skill.name] = {
      name: skill.name,
      sourcePath: skill.sourcePath,
      commitSha,
      treeDigest: digest,
      description: skill.description,
      hasScripts: skill.hasScripts,
      hasNativeInvocationFeatures: skill.hasNativeInvocationFeatures,
      installedAt: prev?.installedAt ?? now,
      updatedAt:
        prev && prev.treeDigest === digest && prev.commitSha === commitSha ? prev.updatedAt : now,
      ...(skill.tags.length > 0 ? { tags: skill.tags } : {}),
    };
  }

  return stored;
}
