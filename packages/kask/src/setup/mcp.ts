import { readFile, realpath } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { isDeepStrictEqual } from "node:util";
import { currentLaunch } from "@crustjs/mcp";
import which from "which";
import { writeTextFileAtomic } from "../core/fs";
import { getHomeDir } from "../core/paths";
import {
  patchJsoncFileAtomic,
  readJsoncObjectOrEmpty,
  resolveClaudeUserConfigPath,
  resolveCodexHome,
  resolveOpenCodeConfigPath,
  upsertFencedBlock,
  type SetupActionRecord,
} from "./fs";
import type { DetectedAgent, RuntimeEnv } from "../types";

const CODEX_MCP_MARKER_START = "# >>> kask mcp";
const CODEX_MCP_MARKER_END = "# <<< kask mcp";

async function isInstalledOnPath(entry: string, env: RuntimeEnv) {
  if (!env.PATH) return false;

  const onPath = await which("kask", {
    path: env.PATH,
    pathExt: env.PATHEXT,
    nothrow: true,
  });

  if (!onPath) return false;

  const [realEntry, realOnPath] = await Promise.all([
    realpath(entry).catch(() => null),
    realpath(onPath).catch(() => null),
  ]);

  if (!realEntry || !realOnPath) return false;

  if (realEntry === realOnPath) return true;

  if (process.platform === "win32") {
    const shimDir = dirname(realOnPath);

    return realEntry.startsWith(join(shimDir, "node_modules", "kask"));
  }

  return false;
}

export async function resolveMcpLaunch(env: RuntimeEnv = process.env) {
  const entry = process.argv[1];

  if (entry && (await isInstalledOnPath(entry, env))) {
    return { command: "kask", args: ["mcp"] };
  }

  return currentLaunch();
}

function readJsonPath(data: Record<string, unknown>, path: ReadonlyArray<string>) {
  let current: unknown = data;

  for (const key of path) {
    if (!current || typeof current !== "object" || Array.isArray(current)) return undefined;

    current = (current as Record<string, unknown>)[key];
  }

  return current;
}

async function syncJsoncMcpEntry(options: {
  target: string;
  filePath: string;
  sectionPath: ReadonlyArray<string>;
  entry: Record<string, unknown>;
  legacyEntryPath?: ReadonlyArray<string>;
  dryRun: boolean;
}) {
  const { raw, data } = await readJsoncObjectOrEmpty(options.filePath);

  const entryPath = [...options.sectionPath, "kask"];

  const hasLegacyEntry =
    options.legacyEntryPath !== undefined &&
    readJsonPath(data, options.legacyEntryPath) !== undefined;

  const alreadySame =
    !hasLegacyEntry && isDeepStrictEqual(readJsonPath(data, entryPath), options.entry);

  if (alreadySame) {
    return {
      component: "mcp",
      target: options.target,
      path: options.filePath,
      status: "up-to-date",
    } satisfies SetupActionRecord;
  }

  if (options.dryRun) {
    return {
      component: "mcp",
      target: options.target,
      path: options.filePath,
      status: "planned",
    } satisfies SetupActionRecord;
  }

  await patchJsoncFileAtomic(options.filePath, raw, [
    ...(hasLegacyEntry && options.legacyEntryPath
      ? [{ path: [...options.legacyEntryPath], value: undefined }]
      : []),
    { path: entryPath, value: options.entry },
  ]);

  return {
    component: "mcp",
    target: options.target,
    path: options.filePath,
    status: "installed",
  } satisfies SetupActionRecord;
}

export async function setupMcpConfigs(
  detected: DetectedAgent[],
  options: { dryRun: boolean; allowRoots?: ReadonlyArray<string> | undefined; env: RuntimeEnv },
) {
  const actions: SetupActionRecord[] = [];
  const home = getHomeDir(options.env);

  const detectedIds = new Set(
    detected.filter((a) => a.detected || a.active).map((a) => a.capability.id),
  );

  const launch = await resolveMcpLaunch(options.env);

  const mcpArgs = [...launch.args];

  for (const r of options.allowRoots ?? []) {
    mcpArgs.push("--allow-root", resolve(r));
  }

  const stdioEntry = {
    type: "stdio",
    command: launch.command,
    args: mcpArgs,
  };

  if (detectedIds.has("claude-code")) {
    actions.push(
      await syncJsoncMcpEntry({
        target: "claude-code",
        filePath: resolveClaudeUserConfigPath(options.env),
        sectionPath: ["mcpServers"],
        entry: stdioEntry,
        dryRun: options.dryRun,
      }),
    );
  }

  if (detectedIds.has("cursor")) {
    actions.push(
      await syncJsoncMcpEntry({
        target: "cursor",
        filePath: join(home, ".cursor", "mcp.json"),
        sectionPath: ["mcpServers"],
        entry: stdioEntry,
        dryRun: options.dryRun,
      }),
    );
  }

  if (detectedIds.has("codex")) {
    const filePath = join(resolveCodexHome(options.env), "config.toml");

    const existing = await readFile(filePath, "utf8").catch(() => "");

    const tomlBlock = [
      "[mcp_servers.kask]",
      `command = ${JSON.stringify(launch.command)}`,
      `args = [${mcpArgs.map((a) => JSON.stringify(a)).join(", ")}]`,
    ].join("\n");

    const merged = upsertFencedBlock(
      existing,
      CODEX_MCP_MARKER_START,
      CODEX_MCP_MARKER_END,
      tomlBlock,
    );

    if (!merged.changed) {
      actions.push({ component: "mcp", target: "codex", path: filePath, status: "up-to-date" });
    } else if (options.dryRun) {
      actions.push({ component: "mcp", target: "codex", path: filePath, status: "planned" });
    } else {
      await writeTextFileAtomic(filePath, merged.content);

      actions.push({ component: "mcp", target: "codex", path: filePath, status: "installed" });
    }
  }

  if (detectedIds.has("gemini-cli")) {
    actions.push(
      await syncJsoncMcpEntry({
        target: "gemini-cli",
        filePath: join(home, ".gemini", "settings.json"),
        sectionPath: ["mcpServers"],
        entry: { command: launch.command, args: mcpArgs },
        dryRun: options.dryRun,
      }),
    );
  }

  if (detectedIds.has("opencode")) {
    actions.push(
      await syncJsoncMcpEntry({
        target: "opencode",
        filePath: await resolveOpenCodeConfigPath(options.env),
        sectionPath: ["mcp", "servers"],
        entry: {
          type: "local",
          command: [launch.command, ...mcpArgs],
        },
        legacyEntryPath: ["mcp", "kask"],
        dryRun: options.dryRun,
      }),
    );
  }

  return actions;
}
