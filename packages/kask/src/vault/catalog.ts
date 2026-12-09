import { lstat, mkdir, readdir, readFile, rename, rm } from "node:fs/promises";
import { dirname, join, relative, resolve } from "node:path";
import { createDirSymlink, writeJsonAtomic } from "../core/fs";
import { withFileLock } from "../core/lock";
import {
  getKaskHome,
  getProjectsRegistryPath,
  getTreeDir,
  getVaultAdvisoryLockPath,
  getVaultDir,
  getVaultLockPath,
} from "../core/paths";
import { KnownProjectsRegistrySchema, VaultLockSchema, parsePersistedJson } from "../schemas";
import type { KnownProjectsRegistry, RuntimeEnv, VaultLock, VaultRepoRecord } from "../types";

export function emptyVaultLock() {
  const lock: VaultLock = { version: 1, repos: {} };

  return lock;
}

export async function readVaultLock(env: RuntimeEnv = process.env) {
  const lockPath = getVaultLockPath(env);

  try {
    const raw = await readFile(lockPath, "utf8");

    return parsePersistedJson(VaultLockSchema, raw, "vault-lock.json", lockPath);
  } catch (err) {
    const code = (err as NodeJS.ErrnoException)?.code;

    if (code === "ENOENT") return emptyVaultLock();

    throw err;
  }
}

export async function withVaultLock<T>(fn: () => Promise<T>, env: RuntimeEnv = process.env) {
  await mkdir(getKaskHome(env), { recursive: true });

  return withFileLock(getVaultAdvisoryLockPath(env), fn);
}

export async function writeVaultLock(vault: VaultLock, env: RuntimeEnv = process.env) {
  await writeJsonAtomic(getVaultLockPath(env), vault);

  await rebuildVaultCatalog(vault, env);
}

export function getVaultCatalogLinkPath(
  repoKey: string,
  repoRec: VaultRepoRecord,
  skillName: string,
  env: RuntimeEnv = process.env,
) {
  const vaultRoot = getVaultDir(env);

  if (repoRec.host === "local" || repoKey.startsWith("_local/")) {
    const skillCount = Object.keys(repoRec.skills).length;

    if (skillCount <= 1 && repoRec.repo === skillName) {
      return join(vaultRoot, "_local", skillName);
    }

    return join(vaultRoot, "_local", repoRec.repo, skillName);
  }

  if (repoRec.host === "github.com") {
    return join(vaultRoot, repoRec.owner, repoRec.repo, skillName);
  }

  return join(vaultRoot, repoRec.host, repoRec.owner, repoRec.repo, skillName);
}

async function removeEmptyDirs(dir: string, stopAt: string) {
  if (resolve(dir) === resolve(stopAt)) return;

  try {
    const entries = await readdir(dir);

    if (entries.length === 0) {
      await rm(dir, { recursive: true, force: true });

      await removeEmptyDirs(dirname(dir), stopAt);
    }
  } catch {
    return;
  }
}

export async function rebuildVaultCatalog(vault: VaultLock, env: RuntimeEnv = process.env) {
  const vaultRoot = getVaultDir(env);

  await mkdir(vaultRoot, { recursive: true });

  const desiredLinks = new Map<string, string>();

  for (const [repoKey, repoRec] of Object.entries(vault.repos)) {
    for (const [skillName, skill] of Object.entries(repoRec.skills)) {
      const linkPath = getVaultCatalogLinkPath(repoKey, repoRec, skillName, env);
      const treeDir = getTreeDir(skill.treeDigest, env);
      const relTarget = relative(dirname(linkPath), treeDir);

      desiredLinks.set(resolve(linkPath), relTarget);
    }
  }

  async function pruneStale(current: string) {
    let entries: string[];

    try {
      entries = await readdir(current);
    } catch {
      return;
    }

    for (const entry of entries) {
      const full = join(current, entry);

      const st = await lstat(full);

      if (st.isSymbolicLink()) {
        if (!desiredLinks.has(resolve(full))) {
          await rm(full, { force: true });
        }
      } else if (st.isDirectory()) {
        await pruneStale(full);

        await removeEmptyDirs(full, vaultRoot);
      }
    }
  }

  await pruneStale(vaultRoot);

  for (const [linkPath, relTarget] of desiredLinks.entries()) {
    await mkdir(dirname(linkPath), { recursive: true });

    const tmpLink = `${linkPath}.kask-tmp-${process.pid}-${Math.random().toString(36).slice(2)}`;

    await createDirSymlink(relTarget, tmpLink);

    try {
      await rename(tmpLink, linkPath);
    } catch {
      await rm(linkPath, { recursive: true, force: true });

      await rename(tmpLink, linkPath);
    }
  }
}

export async function readKnownProjects(env: RuntimeEnv = process.env) {
  const registryPath = getProjectsRegistryPath(env);

  try {
    const raw = await readFile(registryPath, "utf8");

    const parsed = parsePersistedJson(
      KnownProjectsRegistrySchema,
      raw,
      "projects.json",
      registryPath,
    );

    return parsed.projects;
  } catch (err) {
    const code = (err as NodeJS.ErrnoException)?.code;

    if (code === "ENOENT") return [];

    throw err;
  }
}

export async function registerKnownProjectUnlocked(
  projectDir: string,
  env: RuntimeEnv = process.env,
) {
  const abs = resolve(projectDir);

  const existing = await readKnownProjects(env);

  if (existing.includes(abs)) return;

  const next: KnownProjectsRegistry = {
    version: 1,
    projects: [...existing, abs].sort(),
  };

  await writeJsonAtomic(getProjectsRegistryPath(env), next);
}

export async function registerKnownProject(projectDir: string, env: RuntimeEnv = process.env) {
  return withVaultLock(() => registerKnownProjectUnlocked(projectDir, env), env);
}
