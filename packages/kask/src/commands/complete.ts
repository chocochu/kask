import { AsyncLocalStorage } from "node:async_hooks";
import { resolve } from "node:path";

import type {} from "crustjs/completion";

import { AGENT_CAPABILITIES, needsAdapterLink } from "../agents/capabilities";
import { readConfig } from "../core/config";
import { expandTilde, getScopeRoot } from "../core/paths";
import { displayRepo } from "../core/text";
import { isWellKnownOwner, WELL_KNOWN_OWNER, WELL_KNOWN_REPO } from "../core/well-known-address";
import { readProjectLock } from "../project/io";
import type { ProjectLock, RuntimeEnv, VaultLock } from "../types";
import { readVaultLock } from "../vault/catalog";

const ADAPTER_AGENT_IDS = AGENT_CAPABILITIES.filter(
  (cap) => needsAdapterLink(cap, false) || needsAdapterLink(cap, true),
)
  .map((cap) => cap.id)
  .sort();

const completionContextStore = new AsyncLocalStorage<ReadonlyArray<string>>();

export function runWithCompletionContext<T>(context: ReadonlyArray<string>, fn: () => T) {
  return completionContextStore.run(context, fn);
}

function readVaultQuiet(env: RuntimeEnv) {
  return readVaultLock(env).catch(() => null);
}

function readConfigQuiet(env: RuntimeEnv) {
  return readConfig(env).catch(() => null);
}

function formatBaseRepo(repoKey: string, typed: string) {
  return typed.startsWith("github.") ? repoKey : displayRepo(repoKey);
}

function formatDisambiguatedRepo(repoKey: string, typed: string, allRepoKeys: ReadonlySet<string>) {
  const base = formatBaseRepo(repoKey, typed);

  if (allRepoKeys.has(`${repoKey}/${WELL_KNOWN_OWNER}/${WELL_KNOWN_REPO}`)) {
    return `${base}.git`;
  }

  return base;
}

function hasQualifiedSeparator(typed: string) {
  return typed.includes("/") || typed.includes("#");
}

function shouldExpandRepo(repoLabel: string, typed: string) {
  return hasQualifiedSeparator(typed) || (typed.length > 0 && repoLabel.startsWith(typed));
}

function countSkillNameOccurrences(vault: VaultLock) {
  const counts = new Map<string, number>();

  for (const repoRec of Object.values(vault.repos)) {
    for (const skillName of Object.keys(repoRec.skills)) {
      counts.set(skillName, (counts.get(skillName) ?? 0) + 1);
    }
  }

  return counts;
}

function collectVaultSkillCandidates(vault: VaultLock, typed: string) {
  const counts = countSkillNameOccurrences(vault);
  const repoKeySet = new Set(Object.keys(vault.repos));
  const qualifiedOnly = hasQualifiedSeparator(typed);
  const out = new Set<string>();

  for (const [repoKey, repoRec] of Object.entries(vault.repos)) {
    const repoLabel = formatDisambiguatedRepo(repoKey, typed, repoKeySet);
    const expand = shouldExpandRepo(repoLabel, typed);
    const names = Object.keys(repoRec.skills).sort();

    if (expand && names.length === 1) {
      out.add(repoLabel);
    }

    for (const skillName of names) {
      const isUnique = counts.get(skillName) === 1;

      if (isUnique && !qualifiedOnly) {
        out.add(skillName);
      }

      if (!isUnique || expand) {
        out.add(`${repoLabel}#${skillName}`);
      }
    }
  }

  return [...out].sort();
}

function collectVaultRefCandidates(vault: VaultLock, typed: string) {
  const counts = countSkillNameOccurrences(vault);
  const repoKeySet = new Set(Object.keys(vault.repos));
  const qualifiedOnly = hasQualifiedSeparator(typed);
  const out = new Set<string>();

  for (const [repoKey, repoRec] of Object.entries(vault.repos)) {
    const repoLabel = formatDisambiguatedRepo(repoKey, typed, repoKeySet);
    const expand = shouldExpandRepo(repoLabel, typed);

    out.add(repoLabel);

    for (const skillName of Object.keys(repoRec.skills).sort()) {
      const isUnique = counts.get(skillName) === 1;

      if (isUnique && !qualifiedOnly) {
        out.add(skillName);
      }

      if (!isUnique || expand) {
        out.add(`${repoLabel}#${skillName}`);
      }
    }
  }

  return [...out].sort();
}

function unquoteShellToken(raw: string) {
  if (raw.length >= 2 && raw.startsWith("'") && raw.endsWith("'")) {
    return raw.slice(1, -1).replaceAll("'\\''", "'");
  }

  if (raw.length >= 2 && raw.startsWith('"') && raw.endsWith('"')) {
    return raw.slice(1, -1).replaceAll(/\\(["\\$`])/g, "$1");
  }

  return process.platform === "win32" ? raw : raw.replaceAll(/\\([ '"\\$`])/g, "$1");
}

function parseUnuseContext(context: ReadonlyArray<string>, env: RuntimeEnv) {
  let global = false;
  let unpromote = false;
  let fromPack = false;
  let projectDir: string | undefined;

  for (let i = 0; i < context.length; i++) {
    const token = context[i]!;

    if (token === "--") break;

    if (token === "-g" || token === "--global") {
      global = true;

      continue;
    }

    if (token === "--unpromote") {
      unpromote = true;

      continue;
    }

    if (token === "--from-pack") {
      fromPack = true;

      continue;
    }

    if (token === "--project") {
      const next = context[i + 1];

      if (next !== undefined) {
        const val = unquoteShellToken(next);

        projectDir = val ? expandTilde(val, env) : undefined;

        i++;
      }

      continue;
    }

    if (token.startsWith("--project=")) {
      const val = unquoteShellToken(token.slice("--project=".length));

      projectDir = val ? expandTilde(val, env) : undefined;

      continue;
    }

    if (token.startsWith("-") && !token.startsWith("--") && token.slice(1).includes("g")) {
      global = true;
    }
  }

  return { global, unpromote, fromPack, projectDir };
}

function splitEntrySkillId(id: string) {
  const hashIdx = id.lastIndexOf("#");

  if (hashIdx === -1) return { repoKey: id, skillName: id };

  return { repoKey: id.slice(0, hashIdx), skillName: id.slice(hashIdx + 1) };
}

function countPackMemberNames(lock: ProjectLock) {
  const counts = new Map<string, number>();

  for (const entry of lock.entries) {
    if (entry.kind !== "pack") continue;

    for (const member of entry.members) {
      counts.set(member.name, (counts.get(member.name) ?? 0) + 1);
    }
  }

  return counts;
}

function countAllActiveSkillNames(lock: ProjectLock) {
  const counts = countPackMemberNames(lock);

  for (const entry of lock.entries) {
    if (entry.kind !== "skill") continue;

    const { skillName } = splitEntrySkillId(entry.id);

    counts.set(skillName, (counts.get(skillName) ?? 0) + 1);
  }

  return counts;
}

function collectPackMemberCandidates(
  lock: ProjectLock,
  typed: string,
  activeRepoKeys: ReadonlySet<string>,
  filter: (promoted: boolean) => boolean,
) {
  const memberCounts = countPackMemberNames(lock);
  const qualifiedOnly = hasQualifiedSeparator(typed);
  const out = new Set<string>();

  for (const entry of lock.entries) {
    if (entry.kind !== "pack") continue;

    const repoLabel = formatDisambiguatedRepo(entry.id, typed, activeRepoKeys);
    const expand = shouldExpandRepo(repoLabel, typed);

    for (const member of entry.members) {
      if (!filter(member.promoted)) continue;

      const isUnique = memberCounts.get(member.name) === 1;

      if (isUnique && !qualifiedOnly) {
        out.add(member.name);
      }

      if (!isUnique || expand) {
        out.add(`${repoLabel}#${member.name}`);
      }
    }
  }

  return [...out].sort();
}

function collectStandardActiveCandidates(
  lock: ProjectLock,
  typed: string,
  activeRepoKeys: ReadonlySet<string>,
) {
  const allSkillCounts = countAllActiveSkillNames(lock);
  const topLevelNames = new Set(lock.entries.map((entry) => entry.publicName));
  const qualifiedOnly = hasQualifiedSeparator(typed);
  const out = new Set<string>();

  for (const entry of lock.entries) {
    if (!qualifiedOnly) {
      out.add(entry.publicName);
    }

    if (entry.kind === "skill") {
      const { repoKey, skillName } = splitEntrySkillId(entry.id);
      const repoLabel = formatDisambiguatedRepo(repoKey, typed, activeRepoKeys);

      if (shouldExpandRepo(repoLabel, typed)) {
        out.add(`${repoLabel}#${skillName}`);
      }

      continue;
    }

    const repoLabel = formatDisambiguatedRepo(entry.id, typed, activeRepoKeys);
    const expand = shouldExpandRepo(repoLabel, typed);

    out.add(repoLabel);

    for (const member of entry.members) {
      if (member.promoted) {
        const isUnique = allSkillCounts.get(member.name) === 1 && !topLevelNames.has(member.name);

        if (isUnique && !qualifiedOnly) {
          out.add(member.name);
        }

        if (!isUnique || expand) {
          out.add(`${repoLabel}#${member.name}`);
        }
      } else if (expand) {
        out.add(`${repoLabel}#${member.name}`);
      }
    }
  }

  return [...out].sort();
}

export async function completeVaultTargets(typed: string, env: RuntimeEnv = process.env) {
  if (typed.startsWith("@")) {
    const config = await readConfigQuiet(env);

    return config
      ? Object.keys(config.presets)
          .sort()
          .map((name) => `@${name}`)
      : [];
  }

  const [vault, config] = await Promise.all([readVaultQuiet(env), readConfigQuiet(env)]);

  const out = new Set<string>();

  if (vault) {
    for (const candidate of collectVaultRefCandidates(vault, typed)) {
      out.add(candidate);
    }
  }

  if (config && !hasQualifiedSeparator(typed)) {
    for (const name of Object.keys(config.presets).sort()) {
      out.add(`@${name}`);
    }
  }

  return [...out].sort();
}

export async function completeVaultRefs(typed: string, env: RuntimeEnv = process.env) {
  const vault = await readVaultQuiet(env);

  return vault ? collectVaultRefCandidates(vault, typed) : [];
}

export async function completeVaultSkills(typed: string, env: RuntimeEnv = process.env) {
  const vault = await readVaultQuiet(env);

  return vault ? collectVaultSkillCandidates(vault, typed) : [];
}

export async function completeVaultRepos(typed: string, env: RuntimeEnv = process.env) {
  const vault = await readVaultQuiet(env);

  if (!vault) return [];

  const repoKeySet = new Set(Object.keys(vault.repos));

  return Object.keys(vault.repos)
    .map((repoKey) => formatDisambiguatedRepo(repoKey, typed, repoKeySet))
    .sort();
}

export async function completeVaultGroups(typed: string, env: RuntimeEnv = process.env) {
  const vault = await readVaultQuiet(env);

  if (!vault) return [];

  const out = new Set<string>();

  for (const [repoKey, repoRec] of Object.entries(vault.repos)) {
    out.add(formatBaseRepo(repoKey, typed));

    if (repoRec.owner && repoRec.owner !== "_local" && !isWellKnownOwner(repoRec.owner)) {
      out.add(repoRec.owner);
    }
  }

  return [...out].sort();
}

export interface ActiveCompletionOptions {
  cwd?: string | undefined;
  env?: RuntimeEnv | undefined;
  context?: ReadonlyArray<string> | undefined;
}

export async function completeActiveTargets(typed: string, options: ActiveCompletionOptions = {}) {
  const env = options.env ?? process.env;
  const context = options.context ?? completionContextStore.getStore() ?? [];
  const ctx = parseUnuseContext(context, env);

  const requestedDir = ctx.projectDir
    ? resolve(options.cwd ?? process.cwd(), ctx.projectDir)
    : options.cwd;

  let scopeRoot: string;

  try {
    scopeRoot = getScopeRoot(requestedDir, ctx.global, env);
  } catch {
    return [];
  }

  const lock = await readProjectLock(scopeRoot).catch(() => null);

  if (!lock) return [];

  const activeRepoKeys = new Set(
    lock.entries.map((entry) =>
      entry.kind === "pack" ? entry.id : splitEntrySkillId(entry.id).repoKey,
    ),
  );

  if (ctx.unpromote) {
    return collectPackMemberCandidates(lock, typed, activeRepoKeys, (promoted) => promoted);
  }

  if (ctx.fromPack) {
    return collectPackMemberCandidates(lock, typed, activeRepoKeys, () => true);
  }

  return collectStandardActiveCandidates(lock, typed, activeRepoKeys);
}

export async function completePresetNames(typed: string, env: RuntimeEnv = process.env) {
  const config = await readConfigQuiet(env);

  if (!config) return [];

  const prefix = typed.startsWith("@") ? "@" : "";

  return Object.keys(config.presets)
    .sort()
    .map((name) => `${prefix}${name}`);
}

export function completeAdapterAgents() {
  return ADAPTER_AGENT_IDS;
}

export async function completePinnedAgents(_typed: string, env: RuntimeEnv = process.env) {
  const config = await readConfigQuiet(env);

  return config ? [...config.agents.pinned].sort() : [];
}

export async function completeDisabledAgents(_typed: string, env: RuntimeEnv = process.env) {
  const config = await readConfigQuiet(env);

  return config ? [...config.agents.disabled].sort() : [];
}
