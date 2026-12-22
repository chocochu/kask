import { lstat, readdir, readFile, readlink, realpath } from "node:fs/promises";
import { dirname, isAbsolute, join, relative, resolve } from "node:path";

import { parse as parseToml } from "smol-toml";

import { AGENT_CAPABILITIES, resolveAgentGlobalSkillsDir } from "../agents/capabilities";
import {
  getBundledSkillsDir,
  getGlobalAgentsDir,
  getGlobalSkillsDir,
  getHomeDir,
  getKaskHome,
} from "../core/paths";
import { resolveCodexHome } from "../setup/fs";
import type { RuntimeEnv } from "../types";

export interface DiscoveredLockfileSource {
  format: "vercel-global" | "vercel-project" | "sentry-agents-toml" | "sentry-agents-lock";
  path: string;
  entries: Array<{
    name: string;
    source?: string;
    skillPath?: string;
    hash?: string;
  }>;
}

export interface LegacyLinkCandidate {
  agent: string;
  linkPath: string;
  target: string;
  dangling: boolean;
  pointsToGlobalAgents: boolean;
}

async function readJsonSafe(path: string) {
  try {
    const raw = await readFile(path, "utf8");

    const parsed = JSON.parse(raw);

    return parsed && typeof parsed === "object" && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : null;
  } catch {
    return null;
  }
}

function parseVercelSkillLock(
  obj: Record<string, unknown>,
  path: string,
  format: "vercel-global" | "vercel-project",
) {
  if (Array.isArray(obj.entries) && obj.projectionVersion !== undefined) {
    return null;
  }

  const skillsField = obj.skills;

  if (!skillsField || typeof skillsField !== "object") return null;

  const entries: DiscoveredLockfileSource["entries"] = [];

  if (Array.isArray(skillsField)) {
    for (const item of skillsField) {
      if (item && typeof item === "object") {
        const rec = item as Record<string, unknown>;
        const name = typeof rec.name === "string" ? rec.name : "";

        if (!name) continue;

        const source =
          typeof rec.source === "string"
            ? rec.source
            : typeof rec.sourceUrl === "string"
              ? rec.sourceUrl
              : undefined;

        const skillPath = typeof rec.skillPath === "string" ? rec.skillPath : undefined;

        const hash =
          typeof rec.skillFolderHash === "string"
            ? rec.skillFolderHash
            : typeof rec.treeDigest === "string"
              ? rec.treeDigest
              : undefined;

        entries.push({
          name,
          ...(source !== undefined ? { source } : {}),
          ...(skillPath !== undefined ? { skillPath } : {}),
          ...(hash !== undefined ? { hash } : {}),
        });
      }
    }
  } else {
    for (const [name, val] of Object.entries(skillsField as Record<string, unknown>)) {
      if (!val || typeof val !== "object") continue;

      const rec = val as Record<string, unknown>;

      const source =
        typeof rec.source === "string"
          ? rec.source
          : typeof rec.sourceUrl === "string"
            ? rec.sourceUrl
            : undefined;

      const skillPath = typeof rec.skillPath === "string" ? rec.skillPath : undefined;

      const hash =
        typeof rec.skillFolderHash === "string"
          ? rec.skillFolderHash
          : typeof rec.treeDigest === "string"
            ? rec.treeDigest
            : undefined;

      entries.push({
        name,
        ...(source !== undefined ? { source } : {}),
        ...(skillPath !== undefined ? { skillPath } : {}),
        ...(hash !== undefined ? { hash } : {}),
      });
    }
  }

  return { format, path, entries } satisfies DiscoveredLockfileSource;
}

function extractSentrySkillEntry(rec: Record<string, unknown>, fallbackName?: string) {
  const name = typeof rec.name === "string" && rec.name.trim() ? rec.name.trim() : fallbackName;

  if (!name) return null;

  const source =
    typeof rec.source === "string"
      ? rec.source
      : typeof rec.repo === "string"
        ? rec.repo
        : typeof rec.url === "string"
          ? rec.url
          : undefined;

  const skillPath =
    typeof rec.path === "string"
      ? rec.path
      : typeof rec.skill_path === "string"
        ? rec.skill_path
        : undefined;

  const hash =
    typeof rec.sha === "string"
      ? rec.sha
      : typeof rec.commit === "string"
        ? rec.commit
        : typeof rec.digest === "string"
          ? rec.digest
          : typeof rec.hash === "string"
            ? rec.hash
            : undefined;

  return {
    name,
    ...(source !== undefined ? { source } : {}),
    ...(skillPath !== undefined ? { skillPath } : {}),
    ...(hash !== undefined ? { hash } : {}),
  };
}

function parseSentryAgentsToml(
  raw: string,
  path: string,
  format: "sentry-agents-toml" | "sentry-agents-lock",
) {
  const entries: DiscoveredLockfileSource["entries"] = [];

  let parsed: Record<string, unknown>;

  try {
    parsed = parseToml(raw);
  } catch {
    return { format, path, entries } satisfies DiscoveredLockfileSource;
  }

  const skillsField = parsed.skills;

  if (Array.isArray(skillsField)) {
    for (const item of skillsField) {
      if (!item || typeof item !== "object" || Array.isArray(item)) continue;

      const entry = extractSentrySkillEntry(item as Record<string, unknown>);

      if (entry) entries.push(entry);
    }
  } else if (skillsField && typeof skillsField === "object") {
    for (const [key, val] of Object.entries(skillsField as Record<string, unknown>)) {
      if (!val || typeof val !== "object" || Array.isArray(val)) continue;

      const entry = extractSentrySkillEntry(val as Record<string, unknown>, key);

      if (entry) entries.push(entry);
    }
  }

  return { format, path, entries } satisfies DiscoveredLockfileSource;
}

export async function scanLegacyLockfiles(projectDir: string | undefined, env: RuntimeEnv) {
  const found: DiscoveredLockfileSource[] = [];
  const home = getHomeDir(env);

  const vercelGlobalPath = join(getGlobalAgentsDir(env), ".skill-lock.json");

  const vercelGlobalJson = await readJsonSafe(vercelGlobalPath);

  if (vercelGlobalJson) {
    const parsed = parseVercelSkillLock(vercelGlobalJson, vercelGlobalPath, "vercel-global");

    if (parsed) found.push(parsed);
  }

  if (projectDir) {
    for (const rel of ["skills-lock.json", ".agents/skills-lock.json"]) {
      const candidate = join(projectDir, rel);

      const json = await readJsonSafe(candidate);

      if (json) {
        const parsed = parseVercelSkillLock(json, candidate, "vercel-project");

        if (parsed) found.push(parsed);
      }
    }
  }

  const sentryLocations: Array<{
    path: string;
    format: "sentry-agents-toml" | "sentry-agents-lock";
  }> = [
    { path: join(home, ".agents", "agents.toml"), format: "sentry-agents-toml" },
    { path: join(home, ".agents", "agents.lock"), format: "sentry-agents-lock" },
  ];

  if (projectDir) {
    sentryLocations.push(
      { path: join(projectDir, "agents.toml"), format: "sentry-agents-toml" },
      { path: join(projectDir, "agents.lock"), format: "sentry-agents-lock" },
      { path: join(projectDir, ".agents", "agents.toml"), format: "sentry-agents-toml" },
      { path: join(projectDir, ".agents", "agents.lock"), format: "sentry-agents-lock" },
    );
  }

  const seenPaths = new Set<string>();

  for (const loc of sentryLocations) {
    const abs = resolve(loc.path);

    if (seenPaths.has(abs)) continue;

    seenPaths.add(abs);

    try {
      const raw = await readFile(abs, "utf8");

      found.push(parseSentryAgentsToml(raw, abs, loc.format));
    } catch {
      continue;
    }
  }

  return found;
}

function isPathInsideDir(root: string, candidate: string) {
  const rel = relative(root, candidate);

  return rel === "" || (!rel.startsWith("..") && !isAbsolute(rel));
}

async function canonicalOrResolve(p: string) {
  return realpath(p).catch(() => resolve(p));
}

export async function isExternalManagedSymlink(
  linkPath: string,
  resolvedTarget: string,
  roots: { kaskHome: string; globalAgentsDir: string; scopeRoot: string },
) {
  const st = await lstat(linkPath).catch(() => null);

  if (!st || !st.isSymbolicLink()) return false;

  const canonicalTarget = await canonicalOrResolve(resolvedTarget);

  if (isPathInsideDir(roots.kaskHome, canonicalTarget)) return false;

  if (isPathInsideDir(roots.globalAgentsDir, canonicalTarget)) return false;

  if (
    resolve(roots.scopeRoot) !== resolve(dirname(roots.globalAgentsDir)) &&
    isPathInsideDir(roots.scopeRoot, canonicalTarget)
  ) {
    return false;
  }

  return true;
}

export async function scanLegacyAgentSymlinks(env: RuntimeEnv) {
  const candidates: LegacyLinkCandidate[] = [];
  const globalAgentsSkills = resolve(getGlobalSkillsDir(env));

  const kaskHome = await canonicalOrResolve(getKaskHome(env));

  const bundledSkillsDir = await canonicalOrResolve(getBundledSkillsDir(env));

  const globalAgentsDir = await canonicalOrResolve(getGlobalAgentsDir(env));

  const homeDir = await canonicalOrResolve(getHomeDir(env));

  const seenDirs = new Set<string>();

  const agentSkillDirs = [
    { agent: "codex", dir: join(resolveCodexHome(env), "skills") },
    ...AGENT_CAPABILITIES.map((cap) => ({
      agent: cap.id,
      dir: resolveAgentGlobalSkillsDir(cap, env),
    })),
  ];

  for (const { agent, dir } of agentSkillDirs) {
    if (!dir) continue;

    const absDir = resolve(dir);

    if (absDir === globalAgentsSkills || seenDirs.has(absDir)) continue;

    seenDirs.add(absDir);

    const entries = await readdir(absDir).catch(() => [] as string[]);

    for (const entry of entries) {
      if (entry.startsWith(".")) continue;

      const linkPath = join(absDir, entry);

      const st = await lstat(linkPath).catch(() => null);

      if (!st || !st.isSymbolicLink()) continue;

      const target = await readlink(linkPath);

      const resolvedTarget = resolve(dirname(linkPath), target);

      let canonicalTarget: string | null = null;
      let isDangling = false;

      try {
        canonicalTarget = await realpath(linkPath);
      } catch (err) {
        const code = (err as NodeJS.ErrnoException)?.code;

        if (code === "ENOENT") {
          isDangling = true;
        } else {
          continue;
        }
      }

      const pointsToGlobalAgents = isPathInsideDir(globalAgentsSkills, resolvedTarget);

      if (canonicalTarget && isPathInsideDir(bundledSkillsDir, canonicalTarget)) {
        continue;
      }

      if (canonicalTarget && pointsToGlobalAgents) {
        const targetIsExternal = await isExternalManagedSymlink(resolvedTarget, canonicalTarget, {
          kaskHome,
          globalAgentsDir,
          scopeRoot: homeDir,
        });

        if (targetIsExternal) continue;
      }

      if (isDangling || pointsToGlobalAgents) {
        candidates.push({
          agent,
          linkPath,
          target,
          dangling: isDangling,
          pointsToGlobalAgents,
        });
      }
    }
  }

  candidates.sort((a, b) => a.linkPath.localeCompare(b.linkPath));

  return candidates;
}
