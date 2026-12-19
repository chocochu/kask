import { realpathSync } from "node:fs";
import { homedir } from "node:os";
import { join, parse, resolve } from "node:path";

import type { RuntimeEnv } from "../types";
import { KaskError } from "./errors";

function canonicalizeSyncOrResolve(absPath: string) {
  try {
    return realpathSync(absPath);
  } catch {
    return resolve(absPath);
  }
}

export function getHomeDir(env: RuntimeEnv = process.env) {
  const fromEnv = env.HOME || env.USERPROFILE;

  if (fromEnv && fromEnv.trim() !== "") {
    return resolve(fromEnv);
  }

  return resolve(homedir());
}

export function expandTilde(input: string, env: RuntimeEnv = process.env) {
  if (input === "~") return getHomeDir(env);

  if (input.startsWith("~/") || input.startsWith("~\\")) {
    return join(getHomeDir(env), input.slice(2));
  }

  return input;
}

export function getKaskHome(env: RuntimeEnv = process.env) {
  const override = env.KASK_HOME;

  if (override && override.trim() !== "") {
    return resolve(expandTilde(override.trim(), env));
  }

  return join(getHomeDir(env), ".kask");
}

export function getConfigPath(env: RuntimeEnv = process.env) {
  return join(getKaskHome(env), "config.json");
}

export function getVaultLockPath(env: RuntimeEnv = process.env) {
  return join(getKaskHome(env), "vault-lock.json");
}

export function getVaultAdvisoryLockPath(env: RuntimeEnv = process.env) {
  return join(getKaskHome(env), "vault.lock");
}

export function getProjectsRegistryPath(env: RuntimeEnv = process.env) {
  return join(getKaskHome(env), "projects.json");
}

function getStoreDir(env: RuntimeEnv = process.env) {
  return join(getKaskHome(env), "store");
}

export function getStoreTreesDir(env: RuntimeEnv = process.env) {
  return join(getStoreDir(env), "trees");
}

export function getStoreProjectionsDir(env: RuntimeEnv = process.env) {
  return join(getStoreDir(env), "projections");
}

export function getStoreTmpDir(env: RuntimeEnv = process.env) {
  return join(getStoreDir(env), ".tmp");
}

export function getVaultDir(env: RuntimeEnv = process.env) {
  return join(getKaskHome(env), "vault");
}

export function getBundledSkillsDir(env: RuntimeEnv = process.env) {
  return join(getKaskHome(env), "bundled");
}

export function digestToDirName(digest: string) {
  if (digest.startsWith("sha256:")) {
    return `sha256-${digest.slice("sha256:".length)}`;
  }

  if (digest.startsWith("sha256-")) {
    return digest;
  }

  return `sha256-${digest}`;
}

export function dirNameToDigest(dirName: string) {
  if (dirName.startsWith("sha256-")) {
    return `sha256:${dirName.slice("sha256-".length)}`;
  }

  if (dirName.startsWith("sha256:")) {
    return dirName;
  }

  return `sha256:${dirName}`;
}

export function getTreeDir(digest: string, env: RuntimeEnv = process.env) {
  return join(getStoreTreesDir(env), digestToDirName(digest));
}

export function getProjectionDir(digest: string, env: RuntimeEnv = process.env) {
  return join(getStoreProjectionsDir(env), digestToDirName(digest));
}

export function isFilesystemRoot(absPath: string) {
  const resolved = resolve(absPath);

  return resolved === parse(resolved).root;
}

export function getScopeRoot(
  projectDir: string | undefined,
  globalScope: boolean,
  env: RuntimeEnv = process.env,
) {
  const homeDir = getHomeDir(env);

  if (globalScope) {
    return homeDir;
  }

  const scopeRoot = resolve(projectDir ?? process.cwd());
  const canonicalHome = canonicalizeSyncOrResolve(homeDir);
  const canonicalScope = canonicalizeSyncOrResolve(scopeRoot);

  if (scopeRoot === homeDir || canonicalScope === canonicalHome) {
    throw new KaskError(
      "INVALID_ARGS",
      `Refusing to use home directory "${homeDir}" as a project scope.`,
      {
        details: { scopeRoot, homeDir },
        hint: "Pass -g / --global to operate on global skills, or specify --project <dir>.",
      },
    );
  }

  if (isFilesystemRoot(scopeRoot) || isFilesystemRoot(canonicalScope)) {
    throw new KaskError(
      "INVALID_ARGS",
      `Refusing to use filesystem root "${scopeRoot}" as a project scope.`,
      { details: { scopeRoot }, hint: "Run from a project directory or pass --project <dir>." },
    );
  }

  return scopeRoot;
}

export function getProjectAgentsDir(scopeRoot: string) {
  return join(scopeRoot, ".agents");
}

export function getProjectSkillsDir(scopeRoot: string) {
  return join(scopeRoot, ".agents", "skills");
}

export function getProjectLockPath(scopeRoot: string) {
  return join(scopeRoot, ".agents", "skills-lock.json");
}

export function getProjectStatePath(scopeRoot: string) {
  return join(scopeRoot, ".agents", ".kask-state.json");
}

export function getProjectAdvisoryLockPath(scopeRoot: string) {
  return join(scopeRoot, ".agents", ".kask.lock");
}

export function getGlobalAgentsDir(env: RuntimeEnv = process.env) {
  return join(getHomeDir(env), ".agents");
}

export function getGlobalSkillsDir(env: RuntimeEnv = process.env) {
  return join(getGlobalAgentsDir(env), "skills");
}

export function toPosixPath(p: string) {
  return p.replaceAll("\\", "/");
}
