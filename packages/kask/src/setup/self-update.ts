import { realpath } from "node:fs/promises";
import { isAbsolute, relative } from "node:path";

import { x } from "tinyexec";

import { KaskError, throwIfAborted } from "../core/errors";
import type { RuntimeEnv } from "../types";
import { getCliEntryPath, isEphemeralCachePath, isStandaloneBinary, KASK_NPM_PACKAGE } from "./mcp";

export type InstallMethod =
  "npm" | "pnpm" | "bun" | "yarn" | "ephemeral" | "source" | "project" | "standalone" | "unknown";

const PACKAGE_SPEC = `${KASK_NPM_PACKAGE}@latest`;

const UPDATE_COMMANDS: Partial<Record<InstallMethod, string[]>> = {
  npm: ["npm", "install", "-g", PACKAGE_SPEC],
  pnpm: ["pnpm", "add", "-g", PACKAGE_SPEC],
  bun: ["bun", "add", "-g", PACKAGE_SPEC],
  yarn: ["yarn", "global", "add", PACKAGE_SPEC],
};

const UNINSTALL_COMMANDS: Partial<Record<InstallMethod, string[]>> = {
  npm: ["npm", "uninstall", "-g", KASK_NPM_PACKAGE],
  pnpm: ["pnpm", "remove", "-g", KASK_NPM_PACKAGE],
  bun: ["bun", "remove", "-g", KASK_NPM_PACKAGE],
  yarn: ["yarn", "global", "remove", KASK_NPM_PACKAGE],
};

const GLOBAL_LAYOUTS = [
  ["bun", /[\\/]install[\\/]global[\\/]node_modules[\\/]/],
  ["pnpm", /[\\/]pnpm[\\/](?:global[\\/]|store[\\/]v\d+[\\/]links[\\/])/i],
  ["yarn", /[\\/]yarn[\\/](?:data[\\/])?global[\\/]node_modules[\\/]/i],
] as const satisfies ReadonlyArray<readonly [InstallMethod, RegExp]>;

const REGISTRY_LATEST_URL = `https://registry.npmjs.org/${KASK_NPM_PACKAGE}/latest`;

function isWithin(path: string, root: string) {
  const rel = relative(root, path);

  return rel !== "" && !rel.startsWith("..") && !isAbsolute(rel);
}

function dependentProjectRoot(entryPath: string) {
  const root = /^(.+?)[\\/]node_modules[\\/]/.exec(entryPath)?.[1];

  return root && !/(?:[\\/](?:lib|npm)|\.zip)$/i.test(root) ? root : null;
}

export function classifyInstall(entryPath: string, npmGlobalRoot: string | null) {
  if (isEphemeralCachePath(entryPath)) return "ephemeral";

  if (entryPath.endsWith(".ts") || /[\\/]\.crust[\\/]/.test(entryPath)) return "source";

  const layout = GLOBAL_LAYOUTS.find(([, pattern]) => pattern.test(entryPath));

  if (layout) return layout[0];

  if (npmGlobalRoot && isWithin(entryPath, npmGlobalRoot)) return "npm";

  if (dependentProjectRoot(entryPath)) return "project";

  return "unknown";
}

async function readNpmGlobalRoot(env: RuntimeEnv, signal?: AbortSignal) {
  throwIfAborted(signal);

  try {
    const res = await x("npm", ["root", "-g"], {
      timeout: 10_000,
      ...(signal ? { signal } : {}),
      throwOnError: false,
      nodePath: false,
      nodeOptions: { env, stdio: ["ignore", "pipe", "pipe"] },
    });

    throwIfAborted(signal);

    if (res.exitCode !== 0) return null;

    return await realpath(res.stdout.trim());
  } catch {
    throwIfAborted(signal);

    return null;
  }
}

export async function detectInstall(env: RuntimeEnv = process.env, signal?: AbortSignal) {
  throwIfAborted(signal);

  const entry = getCliEntryPath() ?? "";

  const entryPath = entry ? await realpath(entry).catch(() => entry) : entry;

  const quick = classifyInstall(entryPath, null);

  const classified: InstallMethod =
    quick === "unknown" || quick === "project"
      ? classifyInstall(entryPath, await readNpmGlobalRoot(env, signal))
      : quick;

  const method: InstallMethod =
    classified === "unknown" && isStandaloneBinary() ? "standalone" : classified;

  return {
    method,
    entryPath,
    command: UPDATE_COMMANDS[method] ?? null,
    uninstallCommand: UNINSTALL_COMMANDS[method] ?? null,
  };
}

export async function fetchLatestVersion(signal?: AbortSignal) {
  throwIfAborted(signal);

  const timeoutSignal = AbortSignal.timeout(10_000);
  const fetchSignal = signal ? AbortSignal.any([timeoutSignal, signal]) : timeoutSignal;

  const res = await fetch(REGISTRY_LATEST_URL, { signal: fetchSignal });

  throwIfAborted(signal);

  if (!res.ok) throw new Error(`npm registry responded with HTTP ${res.status}`);

  const body = (await res.json()) as { version?: unknown };

  if (typeof body.version !== "string") throw new Error("npm registry response has no version");

  return body.version;
}

export function isUpToDate(current: string, latest: string) {
  return current.localeCompare(latest, "en", { numeric: true }) >= 0;
}

export function unsupportedInstallError(method: InstallMethod, entryPath: string) {
  const projectRoot = method === "project" ? dependentProjectRoot(entryPath) : null;

  const hint =
    method === "ephemeral"
      ? `kask is running through a one-off runner (npx/bunx/pnpm dlx). Run \`npx ${PACKAGE_SPEC}\` to use the latest version, or install it globally with \`npm install -g ${KASK_NPM_PACKAGE}\`.`
      : method === "standalone"
        ? `kask is installed as a standalone binary (${entryPath}). Replace it and the folders beside it with the latest download from https://github.com/chocochu/kask/releases.`
        : method === "source"
          ? `kask is running from a source checkout (${entryPath}). Update it with \`git pull && bun install\` in that repository.`
          : projectRoot
            ? `kask is installed as a dependency of the project at ${projectRoot}. Update it there with that project's package manager, e.g. \`npm install ${PACKAGE_SPEC}\`, \`pnpm add ${PACKAGE_SPEC}\`, or \`bun add ${PACKAGE_SPEC}\`.`
            : `Could not tell how kask was installed (${entryPath}). Update it with the package manager you installed it with, e.g. \`npm install -g ${PACKAGE_SPEC}\`.`;

  return new KaskError("SELF_UPDATE_FAILED", hint, { details: { method, entryPath } });
}

export async function runPackageManager(
  command: ReadonlyArray<string>,
  env: RuntimeEnv,
  code: "SELF_UPDATE_FAILED" | "UNINSTALL_FAILED",
  signal?: AbortSignal,
) {
  throwIfAborted(signal);

  const [bin = "", ...args] = command;

  let res;

  try {
    res = await x(bin, args, {
      ...(signal ? { signal } : {}),
      throwOnError: false,
      nodePath: false,
      nodeOptions: { env, stdio: ["ignore", 2, 2] },
    });
  } catch (error) {
    throwIfAborted(signal);

    throw new KaskError(code, `Could not run \`${bin}\`: is it on your PATH?`, {
      details: { command },
      cause: error,
    });
  }

  throwIfAborted(signal);

  if (res.exitCode !== 0) {
    throw new KaskError(
      code,
      `\`${command.join(" ")}\` exited with code ${res.exitCode ?? "unknown"}. Re-run it manually to see the full error (global installs may need elevated permissions).`,
      { details: { command, exitCode: res.exitCode } },
    );
  }
}
