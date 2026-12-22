import { realpath } from "node:fs/promises";
import { delimiter, dirname, join, resolve } from "node:path";
import { isDeepStrictEqual } from "node:util";

import { currentLaunch } from "@crustjs/mcp";
import { parse as parseToml } from "smol-toml";
import { x } from "tinyexec";
import which from "which";

import { writeTextFileAtomic } from "../core/fs";
import { expandTilde, getHomeDir } from "../core/paths";
import type { DetectedAgent, RuntimeEnv } from "../types";
import {
  patchJsoncFileAtomic,
  readJsoncObjectOrEmpty,
  readTextFileOrNull,
  resolveClaudeUserConfigPath,
  resolveCodexHome,
  resolveOpenCodeConfigPath,
  type SetupActionRecord,
  upsertFencedBlock,
} from "./fs";

export const CODEX_MCP_MARKER_START = "# >>> kask mcp";
export const CODEX_MCP_MARKER_END = "# <<< kask mcp";

const EPHEMERAL_CACHE_RE =
  /(?:^|[\\/])(?:_npx|bunx-[^\\/]*|pnpm-dlx[^\\/]*|pnpm[\\/]dlx)(?:[\\/]|$)/i;

export const KASK_NPM_PACKAGE = "@chocockc/kask";

const PACKAGED_KASK_ENTRY_RE =
  /(?:^|[\\/])node_modules[\\/](?:@chocockc[\\/])?kask(?:-(?:darwin|linux|windows)-[a-z0-9-]+)?[\\/]|(?:^|[\\/])\.pnpm[\\/].*kask/i;

const BUN_VIRTUAL_ENTRY_RE = /^(?:\/\$bunfs\/|[A-Z]:[\\/]~BUN[\\/])/i;

export function isStandaloneBinary() {
  return BUN_VIRTUAL_ENTRY_RE.test(process.argv[1] ?? "");
}

export function getCliEntryPath() {
  return isStandaloneBinary() ? process.execPath : process.argv[1];
}

interface ResolvedCliLaunch {
  command: string;
  baseArgs: string[];
  ephemeralCache: boolean;
}

function isPackagedKaskEntry(entryPath: string) {
  const normalized = entryPath.replaceAll("\\", "/");

  if (normalized.endsWith(".ts")) return false;

  if (PACKAGED_KASK_ENTRY_RE.test(entryPath)) return true;

  return normalized.endsWith("/bin/kask.js") && !normalized.includes("/.crust/");
}

export function isEphemeralCachePath(entryPath: string) {
  return EPHEMERAL_CACHE_RE.test(entryPath);
}

function filterGlobalPath(rawPath: string) {
  return rawPath
    .split(delimiter)
    .filter((segment) => {
      if (!segment) return false;

      if (EPHEMERAL_CACHE_RE.test(segment)) return false;

      const normalized = segment.replaceAll("\\", "/").replace(/\/+$/, "");

      return !normalized.endsWith("/node_modules/.bin") && normalized !== "node_modules/.bin";
    })
    .join(delimiter);
}

async function isInstalledOnPath(entry: string, env: RuntimeEnv) {
  if (!env.PATH) return false;

  const globalPath = filterGlobalPath(env.PATH);

  if (!globalPath) return false;

  const onPath = await which("kask", {
    path: globalPath,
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

  if (isPackagedKaskEntry(realEntry)) {
    return true;
  }

  if (process.platform === "win32") {
    const shimDir = dirname(realOnPath);

    return (
      realEntry.startsWith(join(shimDir, "node_modules", "@chocockc", "kask")) ||
      realEntry.startsWith(join(shimDir, "node_modules", "kask")) ||
      realEntry.startsWith(join(shimDir, "global"))
    );
  }

  return false;
}

export async function resolveCliLaunch(env: RuntimeEnv = process.env) {
  const entry = getCliEntryPath();

  if (entry && (await isInstalledOnPath(entry, env))) {
    return {
      command: "kask",
      baseArgs: [],
      ephemeralCache: false,
    } satisfies ResolvedCliLaunch;
  }

  if (entry && isEphemeralCachePath(entry)) {
    return {
      command: "npx",
      baseArgs: ["-y", KASK_NPM_PACKAGE],
      ephemeralCache: true,
    } satisfies ResolvedCliLaunch;
  }

  const fallback = currentLaunch();
  const rawBaseArgs = fallback.args.at(-1) === "mcp" ? fallback.args.slice(0, -1) : fallback.args;

  return {
    command: fallback.command,
    baseArgs: [...rawBaseArgs],
    ephemeralCache: false,
  } satisfies ResolvedCliLaunch;
}

export async function resolveMcpLaunch(env: RuntimeEnv = process.env) {
  const resolved = await resolveCliLaunch(env);

  return {
    command: resolved.command,
    args: [...resolved.baseArgs, "mcp"],
    ephemeralCache: resolved.ephemeralCache,
  };
}

export function readJsonPath(data: Record<string, unknown>, path: ReadonlyArray<string>) {
  let current: unknown = data;

  for (const key of path) {
    if (!current || typeof current !== "object" || Array.isArray(current)) return undefined;

    current = (current as Record<string, unknown>)[key];
  }

  return current;
}

function stripFencedBlock(content: string, startMarker: string, endMarker: string) {
  const startIdx = content.indexOf(startMarker);
  const endIdx = startIdx !== -1 ? content.indexOf(endMarker, startIdx) : -1;

  if (startIdx === -1 || endIdx === -1 || endIdx <= startIdx) {
    return content;
  }

  return `${content.slice(0, startIdx)}\n${content.slice(endIdx + endMarker.length)}`;
}

async function detectOpenCodeMajorVersion(env: RuntimeEnv) {
  if (!env.PATH) return null;

  const bin = await which("opencode", {
    path: env.PATH,
    pathExt: env.PATHEXT,
    nothrow: true,
  });

  if (!bin) return null;

  try {
    const res = await x(bin, ["--version"], {
      timeout: 3_000,
      throwOnError: false,
      nodePath: false,
      nodeOptions: { env, stdio: ["ignore", "pipe", "pipe"] },
    });

    if (res.exitCode !== 0) return null;

    const match = /(\d+)\.\d+/.exec(res.stdout);

    return match?.[1] ? Number.parseInt(match[1], 10) : null;
  } catch {
    return null;
  }
}

async function syncJsoncMcpEntry(options: {
  target: string;
  filePath: string;
  sectionPath: ReadonlyArray<string>;
  entry: Record<string, unknown>;
  legacyEntryPath?: ReadonlyArray<string>;
  note?: string;
  dryRun: boolean;
}) {
  const { raw, data } = await readJsoncObjectOrEmpty(options.filePath);

  const entryPath = [...options.sectionPath, "kask"];

  const hasLegacyEntry =
    options.legacyEntryPath !== undefined &&
    readJsonPath(data, options.legacyEntryPath) !== undefined;

  const alreadySame =
    !hasLegacyEntry && isDeepStrictEqual(readJsonPath(data, entryPath), options.entry);

  const makeRecord = (status: SetupActionRecord["status"]) =>
    ({
      component: "mcp",
      target: options.target,
      path: options.filePath,
      status,
      ...(options.note ? { note: options.note } : {}),
    }) satisfies SetupActionRecord;

  if (alreadySame) {
    return makeRecord("up-to-date");
  }

  if (options.dryRun) {
    return makeRecord("planned");
  }

  await patchJsoncFileAtomic(options.filePath, raw, [
    ...(hasLegacyEntry && options.legacyEntryPath
      ? [{ path: [...options.legacyEntryPath], value: undefined }]
      : []),
    { path: entryPath, value: options.entry },
  ]);

  return makeRecord("installed");
}

export async function getMcpConfigLocations(env: RuntimeEnv) {
  const home = getHomeDir(env);

  return {
    "claude-code": resolveClaudeUserConfigPath(env),
    cursor: join(home, ".cursor", "mcp.json"),
    codex: join(resolveCodexHome(env), "config.toml"),
    "gemini-cli": join(home, ".gemini", "settings.json"),
    opencode: await resolveOpenCodeConfigPath(env),
  };
}

export async function setupMcpConfigs(
  detected: DetectedAgent[],
  options: { dryRun: boolean; allowRoots?: ReadonlyArray<string> | undefined; env: RuntimeEnv },
) {
  const actions: SetupActionRecord[] = [];

  const locations = await getMcpConfigLocations(options.env);

  const detectedIds = new Set(
    detected.filter((a) => (a.detected || a.active) && !a.disabled).map((a) => a.capability.id),
  );

  const launch = await resolveMcpLaunch(options.env);

  const ephemeralNote = launch.ephemeralCache
    ? `kask is not installed globally on PATH; configured via \`npx -y ${KASK_NPM_PACKAGE}\`. Install globally (\`npm i -g ${KASK_NPM_PACKAGE}\`) for faster startup.`
    : undefined;

  const mcpArgs = [...launch.args];

  for (const r of options.allowRoots ?? []) {
    mcpArgs.push("--allow-root", resolve(expandTilde(r, options.env)));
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
        filePath: locations["claude-code"],
        sectionPath: ["mcpServers"],
        entry: stdioEntry,
        ...(ephemeralNote ? { note: ephemeralNote } : {}),
        dryRun: options.dryRun,
      }),
    );
  }

  if (detectedIds.has("cursor")) {
    actions.push(
      await syncJsoncMcpEntry({
        target: "cursor",
        filePath: locations.cursor,
        sectionPath: ["mcpServers"],
        entry: stdioEntry,
        ...(ephemeralNote ? { note: ephemeralNote } : {}),
        dryRun: options.dryRun,
      }),
    );
  }

  if (detectedIds.has("codex")) {
    const filePath = locations.codex;

    const existing = (await readTextFileOrNull(filePath)) ?? "";

    const outsideFence = stripFencedBlock(existing, CODEX_MCP_MARKER_START, CODEX_MCP_MARKER_END);

    let hasUnfencedKask = false;

    if (outsideFence.trim() !== "") {
      try {
        const parsed = parseToml(outsideFence) as Record<string, unknown>;
        const servers = parsed.mcp_servers;

        if (
          servers &&
          typeof servers === "object" &&
          !Array.isArray(servers) &&
          "kask" in servers
        ) {
          hasUnfencedKask = true;
        }
      } catch {
        hasUnfencedKask = /^\s*\[mcp_servers\.kask\]\s*$/m.test(outsideFence);
      }
    }

    if (hasUnfencedKask) {
      actions.push({
        component: "mcp",
        target: "codex",
        path: filePath,
        status: "skipped",
        note: "Existing [mcp_servers.kask] table found outside kask fence; leaving untouched to avoid duplicate TOML table.",
      });
    } else {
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
        actions.push({
          component: "mcp",
          target: "codex",
          path: filePath,
          status: "up-to-date",
          ...(ephemeralNote ? { note: ephemeralNote } : {}),
        });
      } else {
        let validToml = true;

        try {
          parseToml(merged.content);
        } catch {
          validToml = false;
        }

        if (!validToml) {
          actions.push({
            component: "mcp",
            target: "codex",
            path: filePath,
            status: "skipped",
            note: "Existing config.toml would become invalid TOML after merging [mcp_servers.kask]; skipped.",
          });
        } else if (options.dryRun) {
          actions.push({
            component: "mcp",
            target: "codex",
            path: filePath,
            status: "planned",
            ...(ephemeralNote ? { note: ephemeralNote } : {}),
          });
        } else {
          await writeTextFileAtomic(filePath, merged.content);

          actions.push({
            component: "mcp",
            target: "codex",
            path: filePath,
            status: "installed",
            ...(ephemeralNote ? { note: ephemeralNote } : {}),
          });
        }
      }
    }
  }

  if (detectedIds.has("gemini-cli")) {
    actions.push(
      await syncJsoncMcpEntry({
        target: "gemini-cli",
        filePath: locations["gemini-cli"],
        sectionPath: ["mcpServers"],
        entry: { command: launch.command, args: mcpArgs },
        ...(ephemeralNote ? { note: ephemeralNote } : {}),
        dryRun: options.dryRun,
      }),
    );
  }

  if (detectedIds.has("opencode")) {
    const filePath = locations.opencode;

    const { data } = await readJsoncObjectOrEmpty(filePath);

    const mcpSection =
      data.mcp && typeof data.mcp === "object" && !Array.isArray(data.mcp)
        ? (data.mcp as Record<string, unknown>)
        : {};

    const hasV2Servers =
      mcpSection.servers !== undefined &&
      typeof mcpSection.servers === "object" &&
      !Array.isArray(mcpSection.servers);

    const otherTopLevelMcpKeys = Object.keys(mcpSection).filter(
      (k) => k !== "servers" && k !== "kask",
    );

    const majorVersion = await detectOpenCodeMajorVersion(options.env);

    const useV1Schema =
      (majorVersion !== null && majorVersion < 2) ||
      (majorVersion === null && !hasV2Servers && otherTopLevelMcpKeys.length > 0);

    actions.push(
      await syncJsoncMcpEntry({
        target: "opencode",
        filePath,
        sectionPath: useV1Schema ? ["mcp"] : ["mcp", "servers"],
        entry: {
          type: "local",
          command: [launch.command, ...mcpArgs],
        },
        ...(useV1Schema ? {} : { legacyEntryPath: ["mcp", "kask"] }),
        ...(ephemeralNote ? { note: ephemeralNote } : {}),
        dryRun: options.dryRun,
      }),
    );
  }

  return actions;
}
