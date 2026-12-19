import { lstat, readdir, readlink, realpath, rm } from "node:fs/promises";
import { dirname, isAbsolute, join, relative, resolve } from "node:path";

import type { JSONPath } from "jsonc-parser/lib/esm/main.js";

import { collectAllowedSkillRoots } from "../agents/detect";
import { KaskError, throwIfAborted } from "../core/errors";
import { writeTextFileAtomic } from "../core/fs";
import { getHomeDir, getKaskHome, isFilesystemRoot } from "../core/paths";
import { reportProgress, runProgress } from "../core/progress";
import type { RuntimeEnv } from "../types";
import { readKnownProjects } from "../vault/catalog";
import { COMPLETION_MARKER_END, COMPLETION_MARKER_START, getCompletionPath } from "./completion";
import {
  patchJsoncFileAtomic,
  readJsoncObjectOrEmpty,
  readTextFileOrNull,
  removeFencedBlock,
} from "./fs";
import { getHookLocations, getOpenCodePluginPath, stripKaskFromHookEntries } from "./hooks";
import {
  CODEX_MCP_MARKER_END,
  CODEX_MCP_MARKER_START,
  getMcpConfigLocations,
  readJsonPath,
} from "./mcp";
import { getShellRcPath, SHELL_MARKER_END, SHELL_MARKER_START } from "./shell";

const KASK_HOME_MARKERS = [
  "bundled",
  "config.json",
  "projects.json",
  "store",
  "update-notifier.json",
  "vault",
  "vault-lock.json",
  "vault.lock",
];

interface ImplodeStep {
  path: string;
  what: string;
}

interface PlannedStep extends ImplodeStep {
  apply: () => Promise<unknown>;
}

interface JsoncTarget {
  mcpSections: string[][];
  hookEvents: string[];
}

function isInside(base: string, candidate: string) {
  const rel = relative(base, candidate);

  return rel === "" || (!rel.startsWith("..") && !isAbsolute(rel));
}

function computeJsoncPatches(data: Record<string, unknown>, target: JsoncTarget) {
  const patches: Array<{ path: JSONPath; value: unknown }> = [];
  const what = new Set<string>();

  for (const section of target.mcpSections) {
    const path = [...section, "kask"];

    if (readJsonPath(data, path) === undefined) continue;

    patches.push({ path, value: undefined });

    what.add("kask MCP server");
  }

  for (const event of target.hookEvents) {
    const list = readJsonPath(data, ["hooks", event]);

    if (!Array.isArray(list)) continue;

    const { preserved, removedAny } = stripKaskFromHookEntries(list);

    if (!removedAny) continue;

    patches.push({ path: ["hooks", event], value: preserved.length > 0 ? preserved : undefined });

    what.add("kask reroute hook");
  }

  return { patches, what };
}

async function planJsoncFile(filePath: string, target: JsoncTarget) {
  const { data } = await readJsoncObjectOrEmpty(filePath);

  const { patches, what } = computeJsoncPatches(data, target);

  if (patches.length === 0) return null;

  return {
    path: filePath,
    what: [...what].join(", "),
    apply: async () => {
      const fresh = await readJsoncObjectOrEmpty(filePath);

      const recomputed = computeJsoncPatches(fresh.data, target);

      if (recomputed.patches.length === 0) return;

      await patchJsoncFileAtomic(filePath, fresh.raw, recomputed.patches);
    },
  } satisfies PlannedStep;
}

interface FencedBlock {
  start: string;
  end: string;
  what: string;
}

const SHELL_BLOCKS: FencedBlock[] = [
  { start: SHELL_MARKER_START, end: SHELL_MARKER_END, what: "kask shell shim" },
  { start: COMPLETION_MARKER_START, end: COMPLETION_MARKER_END, what: "kask tab completion" },
];

function stripFencedBlocks(content: string, blocks: ReadonlyArray<FencedBlock>) {
  let next = content;
  const what: string[] = [];

  for (const block of blocks) {
    const removed = removeFencedBlock(next, block.start, block.end);

    if (removed === null) continue;

    next = removed;

    what.push(block.what);
  }

  return { next, what };
}

async function planFencedFile(filePath: string, blocks: ReadonlyArray<FencedBlock>) {
  const existing = await readTextFileOrNull(filePath);

  if (existing === null) return null;

  const { what } = stripFencedBlocks(existing, blocks);

  if (what.length === 0) return null;

  return {
    path: filePath,
    what: what.join(", "),
    apply: async () => {
      const current = await readTextFileOrNull(filePath);

      if (current === null) return;

      const recomputed = stripFencedBlocks(current, blocks);

      if (recomputed.what.length === 0) return;

      if (recomputed.next === "") {
        await rm(filePath, { force: true });
      } else {
        await writeTextFileAtomic(filePath, recomputed.next);
      }
    },
  } satisfies PlannedStep;
}

async function planAgentConfigs(env: RuntimeEnv, warnings: string[]) {
  const hooks = getHookLocations(env);

  const mcp = await getMcpConfigLocations(env);

  const targets = new Map<string, JsoncTarget>();

  const add = (filePath: string, mcpSections: string[][], hookEvents: string[]) => {
    const prev = targets.get(filePath) ?? { mcpSections: [], hookEvents: [] };

    targets.set(filePath, {
      mcpSections: [...prev.mcpSections, ...mcpSections],
      hookEvents: [...prev.hookEvents, ...hookEvents],
    });
  };

  add(mcp["claude-code"], [["mcpServers"]], []);

  add(mcp.cursor, [["mcpServers"]], []);

  add(mcp["gemini-cli"], [["mcpServers"]], []);

  add(mcp.opencode, [["mcp", "servers"], ["mcp"]], []);

  for (const loc of Object.values(hooks)) add(loc.filePath, [], [loc.eventKey]);

  const steps: Array<PlannedStep | null> = [];

  for (const [filePath, target] of targets) {
    try {
      steps.push(await planJsoncFile(filePath, target));
    } catch (error) {
      warnings.push(
        `Skipped ${filePath}: ${error instanceof Error ? error.message : String(error)}. Remove its kask entries by hand.`,
      );
    }
  }

  try {
    steps.push(
      await planFencedFile(mcp.codex, [
        { start: CODEX_MCP_MARKER_START, end: CODEX_MCP_MARKER_END, what: "kask MCP server" },
      ]),
    );
  } catch (error) {
    warnings.push(
      `Skipped ${mcp.codex}: ${error instanceof Error ? error.message : String(error)}. Remove its kask entries by hand.`,
    );
  }

  const plugin = getOpenCodePluginPath(env);

  if (await lstat(plugin).catch(() => null)) {
    steps.push({ path: plugin, what: "kask reroute plugin", apply: () => rm(plugin) });
  }

  const home = getHomeDir(env);

  const rcFiles = new Set([
    getShellRcPath("zsh", env),
    join(home, ".bashrc"),
    join(home, ".bash_profile"),
    join(home, ".bash_login"),
    join(home, ".profile"),
    getShellRcPath("fish", env),
    getCompletionPath("fish", env),
  ]);

  for (const rc of rcFiles) {
    try {
      steps.push(await planFencedFile(rc, SHELL_BLOCKS));
    } catch (error) {
      warnings.push(
        `Skipped ${rc}: ${error instanceof Error ? error.message : String(error)}. Remove its kask entries by hand.`,
      );
    }
  }

  return steps.filter((s) => s !== null);
}

const canonical = (p: string) => realpath(p).catch(() => resolve(p));

async function resolveLinkTarget(linkPath: string) {
  const real = await realpath(linkPath).catch(() => null);

  if (real) return real;

  return resolve(dirname(linkPath), await readlink(linkPath));
}

async function planSkillLinks(kaskHomes: string[], env: RuntimeEnv, warnings: string[]) {
  const projects = await readKnownProjects(env).catch((error: unknown) => {
    warnings.push(
      `Could not read known projects (${error instanceof Error ? error.message : String(error)}); only global skill links are removed.`,
    );

    return [] as string[];
  });

  const dirs = new Set([
    ...collectAllowedSkillRoots(getHomeDir(env), true, env),
    ...projects.flatMap((p) => collectAllowedSkillRoots(p, false, env)),
  ]);

  const steps: PlannedStep[] = [];

  for (const dir of dirs) {
    const links: string[] = [];

    for (const name of await readdir(dir).catch(() => [] as string[])) {
      const abs = join(dir, name);

      const st = await lstat(abs).catch(() => null);

      if (!st?.isSymbolicLink()) continue;

      const target = await resolveLinkTarget(abs);

      if (kaskHomes.some((home) => isInside(home, target))) links.push(name);
    }

    if (links.length === 0) continue;

    steps.push({
      path: dir,
      what: `${links.length} skill link${links.length === 1 ? "" : "s"} into the vault (${links.join(", ")})`,
      apply: () => Promise.all(links.map((name) => rm(join(dir, name), { force: true }))),
    });
  }

  return steps;
}

async function planKaskHome(kaskHome: string, env: RuntimeEnv, warnings: string[]) {
  const realKaskHome = await canonical(kaskHome);

  if (isFilesystemRoot(realKaskHome) || isInside(realKaskHome, await canonical(getHomeDir(env)))) {
    throw new KaskError(
      "INVALID_ARGS",
      `Refusing to delete KASK_HOME "${kaskHome}": it is the filesystem root or contains your home directory.`,
      { details: { kaskHome } },
    );
  }

  const entries = await readdir(kaskHome).catch(() => null);

  if (entries === null) return [];

  if (entries.length > 0 && !entries.some((e) => KASK_HOME_MARKERS.includes(e))) {
    warnings.push(`Left ${kaskHome} in place: it does not look like a kask home.`);

    return [];
  }

  return [
    {
      path: kaskHome,
      what: "kask home (vault, store, config)",
      apply: () => rm(kaskHome, { recursive: true, force: true }),
    },
  ];
}

export async function planImplode(env: RuntimeEnv = process.env, signal?: AbortSignal) {
  throwIfAborted(signal);

  const warnings: string[] = [];
  const kaskHome = getKaskHome(env);

  reportProgress("scanning agent configs and shims");

  const configSteps = await planAgentConfigs(env, warnings);

  throwIfAborted(signal);

  reportProgress("scanning skill links");

  const linkSteps = await planSkillLinks([kaskHome, await canonical(kaskHome)], env, warnings);

  throwIfAborted(signal);

  reportProgress("checking kask home");

  const homeSteps = await planKaskHome(kaskHome, env, warnings);

  return { steps: [...configSteps, ...linkSteps, ...homeSteps], warnings };
}

export async function applyImplode(steps: ReadonlyArray<PlannedStep>, signal?: AbortSignal) {
  await runProgress(
    steps.length,
    "Removing kask files and integrations",
    async (tracker) => {
      for (const step of steps) {
        throwIfAborted(signal);

        await tracker.track(`Removing ${step.what}`, () => step.apply());
      }
    },
    steps.length === 1 ? "Removed kask item" : "Removed kask items",
  );
}
