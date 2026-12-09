import { lstat, mkdir, readdir, readFile, readlink, rename, rm, symlink } from "node:fs/promises";
import { dirname, isAbsolute, join, relative, resolve } from "node:path";
import { computeTreeDigest, copySkillTree } from "../core/digest";
import { writeJsonAtomic } from "../core/fs";
import { withFileLock } from "../core/lock";
import {
  getProjectAdvisoryLockPath,
  getProjectAgentsDir,
  getProjectLockPath,
  getProjectStatePath,
  toPosixPath,
} from "../core/paths";
import { ProjectLockSchema, ProjectStateSchema, parsePersistedJson } from "../schemas";
import type { ProjectLock, ProjectState } from "../types";

export function emptyProjectLock() {
  const lock: ProjectLock = { version: 1, projectionVersion: 1, entries: [] };

  return lock;
}

export function emptyProjectState() {
  const state: ProjectState = { version: 1, managed: {} };

  return state;
}

export { writeJsonAtomic };

export async function readProjectLock(scopeRoot: string) {
  const lockPath = getProjectLockPath(scopeRoot);

  try {
    const raw = await readFile(lockPath, "utf8");

    return parsePersistedJson(ProjectLockSchema, raw, "skills-lock.json", lockPath);
  } catch (err) {
    const code = (err as NodeJS.ErrnoException)?.code;

    if (code === "ENOENT") return null;

    throw err;
  }
}

export async function readProjectState(scopeRoot: string) {
  const statePath = getProjectStatePath(scopeRoot);

  try {
    const raw = await readFile(statePath, "utf8");

    return parsePersistedJson(ProjectStateSchema, raw, ".kask-state.json", statePath);
  } catch (err) {
    const code = (err as NodeJS.ErrnoException)?.code;

    if (code === "ENOENT") return emptyProjectState();

    throw err;
  }
}

export async function withProjectLock<T>(scopeRoot: string, fn: () => Promise<T>) {
  await mkdir(getProjectAgentsDir(scopeRoot), { recursive: true });

  return withFileLock(getProjectAdvisoryLockPath(scopeRoot), fn);
}

export function makeStateKey(scopeRoot: string, absPath: string) {
  const rel = relative(scopeRoot, absPath);

  if (rel && !rel.startsWith("..") && !isAbsolute(rel)) {
    return toPosixPath(rel);
  }

  return toPosixPath(absPath);
}

export function resolveStateKeyPath(scopeRoot: string, stateKey: string) {
  return isAbsolute(stateKey) ? stateKey : resolve(scopeRoot, stateKey);
}

export interface OwnershipConflict {
  path: string;
  stateKey: string;
  reason: string;
}

export async function checkDestinationOwnership(
  absPath: string,
  stateKey: string,
  currentState: ProjectState,
) {
  let st;

  try {
    st = await lstat(absPath);
  } catch (err) {
    const code = (err as NodeJS.ErrnoException)?.code;

    if (code === "ENOENT") return null;

    throw err;
  }

  const prev = currentState.managed[stateKey];

  if (!prev) {
    return {
      path: absPath,
      stateKey,
      reason: `Destination "${stateKey}" already exists and is not owned by kask.`,
    } satisfies OwnershipConflict;
  }

  if (prev.kind === "symlink" || prev.kind === "projection") {
    if (!st.isSymbolicLink()) {
      return {
        path: absPath,
        stateKey,
        reason: `Managed symlink "${stateKey}" was replaced on disk by a non-symlink (${st.isDirectory() ? "directory" : "file"}).`,
      } satisfies OwnershipConflict;
    }

    const currentTarget = await readlink(absPath);

    if (prev.target && currentTarget !== prev.target) {
      const resolvedPrev = resolve(dirname(absPath), prev.target);
      const resolvedCurr = resolve(dirname(absPath), currentTarget);

      if (resolvedPrev !== resolvedCurr) {
        return {
          path: absPath,
          stateKey,
          reason: `Managed symlink "${stateKey}" points to "${currentTarget}" instead of expected "${prev.target}".`,
        } satisfies OwnershipConflict;
      }
    }

    return null;
  }

  if (prev.kind === "copy") {
    if (!st.isDirectory() || st.isSymbolicLink()) {
      return {
        path: absPath,
        stateKey,
        reason: `Managed copied skill "${stateKey}" was replaced on disk by a ${st.isSymbolicLink() ? "symlink" : "file"}.`,
      } satisfies OwnershipConflict;
    }

    if (prev.treeDigest) {
      const actualDigest = await computeTreeDigest(absPath);

      if (actualDigest !== prev.treeDigest) {
        return {
          path: absPath,
          stateKey,
          reason: `Managed copied skill "${stateKey}" has local modifications (digest ${actualDigest} != ${prev.treeDigest}).`,
        } satisfies OwnershipConflict;
      }
    }

    return null;
  }

  return null;
}

export async function ensureDirTrackingCreated(dirPath: string, scopeRoot: string) {
  const missing: string[] = [];
  let cursor = resolve(dirPath);
  const stop = resolve(scopeRoot);

  while (cursor !== stop && cursor !== dirname(cursor)) {
    try {
      await lstat(cursor);

      break;
    } catch {
      missing.push(cursor);

      cursor = dirname(cursor);
    }
  }

  await mkdir(dirPath, { recursive: true });

  return missing.reverse().map((d) => makeStateKey(scopeRoot, d));
}

export async function atomicReplaceWithSymlink(absPath: string, target: string) {
  const parent = dirname(absPath);

  await mkdir(parent, { recursive: true });

  const existing = await lstat(absPath).catch(() => null);

  if (existing?.isSymbolicLink()) {
    const current = await readlink(absPath);

    if (current === target) return;
  }

  const tmpLink = join(
    parent,
    `.kask-link-${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2)}`,
  );

  await symlink(target, tmpLink);

  if (existing && existing.isDirectory() && !existing.isSymbolicLink()) {
    const backup = join(
      parent,
      `.kask-bak-${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2)}`,
    );

    await rename(absPath, backup);

    try {
      await rename(tmpLink, absPath);
    } catch (err) {
      await rm(tmpLink, { force: true }).catch(() => {});

      await rename(backup, absPath).catch(() => {});

      throw err;
    }

    await rm(backup, { recursive: true, force: true }).catch(() => {});

    return;
  }

  try {
    await rename(tmpLink, absPath);
  } catch (err) {
    await rm(tmpLink, { force: true }).catch(() => {});

    throw err;
  }
}

export async function atomicReplaceWithCopy(
  absPath: string,
  sourceDir: string,
  dereferenceExternal: boolean,
) {
  const parent = dirname(absPath);

  await mkdir(parent, { recursive: true });

  const stageDir = join(
    parent,
    `.kask-stage-${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2)}`,
  );

  try {
    const { digest } = await copySkillTree(sourceDir, stageDir, { dereferenceExternal });

    const existing = await lstat(absPath).catch(() => null);

    if (!existing) {
      await rename(stageDir, absPath);

      return digest;
    }

    const backup = join(
      parent,
      `.kask-bak-${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2)}`,
    );

    await rename(absPath, backup);

    try {
      await rename(stageDir, absPath);
    } catch (err) {
      await rm(stageDir, { recursive: true, force: true }).catch(() => {});

      await rename(backup, absPath).catch(() => {});

      throw err;
    }

    await rm(backup, { recursive: true, force: true }).catch(() => {});

    return digest;
  } catch (err) {
    await rm(stageDir, { recursive: true, force: true }).catch(() => {});

    throw err;
  }
}

export async function cleanupEmptyCreatedDirs(
  createdDirs: ReadonlyArray<string>,
  scopeRoot: string,
) {
  const sorted = [...createdDirs].sort((a, b) => b.length - a.length);

  for (const key of sorted) {
    const abs = resolveStateKeyPath(scopeRoot, key);

    try {
      const entries = await readdir(abs);

      if (entries.length === 0) {
        await rm(abs, { recursive: true, force: true });
      }
    } catch {
      continue;
    }
  }
}
