import { chmod, lstat, mkdir, readdir, rename, rm } from "node:fs/promises";
import { join } from "node:path";
import { computeTreeDigest, copySkillTree } from "./digest";
import { KaskError } from "./errors";
import {
  digestToDirName,
  dirNameToDigest,
  getProjectionDir,
  getStoreProjectionsDir,
  getStoreTmpDir,
  getStoreTreesDir,
  getTreeDir,
} from "./paths";
import type { RuntimeEnv } from "../types";

async function pathExists(p: string) {
  try {
    await lstat(p);

    return true;
  } catch {
    return false;
  }
}

async function makeWritableRecursive(dir: string) {
  try {
    const st = await lstat(dir);

    if (st.isSymbolicLink()) return;

    if (st.isDirectory()) {
      await chmod(dir, 0o755).catch(() => {});

      const entries = await readdir(dir);

      for (const entry of entries) {
        await makeWritableRecursive(join(dir, entry));
      }
    } else if (st.isFile()) {
      const mode = (st.mode & 0o100) !== 0 ? 0o755 : 0o644;

      await chmod(dir, mode).catch(() => {});
    }
  } catch {
    return;
  }
}

async function makeFilesReadOnlyRecursive(dir: string) {
  const st = await lstat(dir);

  if (st.isSymbolicLink()) return;

  if (st.isDirectory()) {
    const entries = await readdir(dir);

    for (const entry of entries) {
      await makeFilesReadOnlyRecursive(join(dir, entry));
    }
  } else if (st.isFile()) {
    const mode = (st.mode & 0o100) !== 0 ? 0o555 : 0o444;

    await chmod(dir, mode).catch(() => {});
  }
}

async function safeRemoveDir(dir: string) {
  await makeWritableRecursive(dir);

  await rm(dir, { recursive: true, force: true });
}

export async function ensureStoreDirs(env: RuntimeEnv = process.env) {
  await mkdir(getStoreTreesDir(env), { recursive: true });

  await mkdir(getStoreProjectionsDir(env), { recursive: true });

  await mkdir(getStoreTmpDir(env), { recursive: true });
}

export async function putTree(sourceDir: string, env: RuntimeEnv = process.env) {
  await ensureStoreDirs(env);

  const stageDir = join(
    getStoreTmpDir(env),
    `tree-${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2)}`,
  );

  try {
    const { digest } = await copySkillTree(sourceDir, stageDir);

    const finalDir = getTreeDir(digest, env);

    if (await pathExists(finalDir)) {
      await safeRemoveDir(stageDir);

      return { digest, dir: finalDir, existed: true };
    }

    await makeFilesReadOnlyRecursive(stageDir);

    try {
      await rename(stageDir, finalDir);

      return { digest, dir: finalDir, existed: false };
    } catch (err) {
      const code = (err as NodeJS.ErrnoException)?.code;

      if ((code === "EEXIST" || code === "ENOTEMPTY") && (await pathExists(finalDir))) {
        await safeRemoveDir(stageDir);

        return { digest, dir: finalDir, existed: true };
      }

      throw err;
    }
  } catch (err) {
    await safeRemoveDir(stageDir).catch(() => {});

    throw err;
  }
}

export async function putProjection(
  buildFn: (stageDir: string) => Promise<void>,
  env: RuntimeEnv = process.env,
) {
  await ensureStoreDirs(env);

  const stageDir = join(
    getStoreTmpDir(env),
    `proj-${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2)}`,
  );

  await mkdir(stageDir, { recursive: true });

  try {
    await buildFn(stageDir);

    const digest = await computeTreeDigest(stageDir, { allowExternalSymlinks: true });

    const finalDir = getProjectionDir(digest, env);

    if (await pathExists(finalDir)) {
      await safeRemoveDir(stageDir);

      return { digest, dir: finalDir, existed: true };
    }

    await makeFilesReadOnlyRecursive(stageDir);

    try {
      await rename(stageDir, finalDir);

      return { digest, dir: finalDir, existed: false };
    } catch (err) {
      const code = (err as NodeJS.ErrnoException)?.code;

      if ((code === "EEXIST" || code === "ENOTEMPTY") && (await pathExists(finalDir))) {
        await safeRemoveDir(stageDir);

        return { digest, dir: finalDir, existed: true };
      }

      throw err;
    }
  } catch (err) {
    await safeRemoveDir(stageDir).catch(() => {});

    throw err;
  }
}

export async function hasTree(digest: string, env: RuntimeEnv = process.env) {
  return pathExists(getTreeDir(digest, env));
}

export async function hasProjection(digest: string, env: RuntimeEnv = process.env) {
  return pathExists(getProjectionDir(digest, env));
}

export async function verifyTree(digest: string, env: RuntimeEnv = process.env) {
  const dir = getTreeDir(digest, env);

  if (!(await pathExists(dir))) {
    return { ok: false, reason: `Missing tree in store: ${digest}` };
  }

  try {
    const actualDigest = await computeTreeDigest(dir);

    if (actualDigest !== digest) {
      return {
        ok: false,
        actualDigest,
        reason: `Store tree integrity mismatch: expected ${digest}, got ${actualDigest}`,
      };
    }

    return { ok: true, actualDigest };
  } catch (err) {
    return {
      ok: false,
      reason: err instanceof Error ? err.message : String(err),
    };
  }
}

export async function listStoredTrees(env: RuntimeEnv = process.env) {
  try {
    const names = await readdir(getStoreTreesDir(env));

    return names
      .filter((n) => n.startsWith("sha256-"))
      .map(dirNameToDigest)
      .sort();
  } catch {
    return [];
  }
}

export async function listStoredProjections(env: RuntimeEnv = process.env) {
  try {
    const names = await readdir(getStoreProjectionsDir(env));

    return names
      .filter((n) => n.startsWith("sha256-"))
      .map(dirNameToDigest)
      .sort();
  } catch {
    return [];
  }
}

export async function removeStoredTree(digest: string, env: RuntimeEnv = process.env) {
  const dir = getTreeDir(digest, env);

  if (!(await pathExists(dir))) return false;

  await safeRemoveDir(dir);

  return true;
}

export async function removeStoredProjection(digest: string, env: RuntimeEnv = process.env) {
  const dir = getProjectionDir(digest, env);

  if (!(await pathExists(dir))) return false;

  await safeRemoveDir(dir);

  return true;
}

export async function assertTreePresent(digest: string, env: RuntimeEnv = process.env) {
  const dir = getTreeDir(digest, env);

  if (!(await pathExists(dir))) {
    throw new KaskError(
      "NOT_FOUND",
      `Skill tree ${digest} (${digestToDirName(digest)}) is not present in the local store.`,
      { details: { digest, dir } },
    );
  }

  return dir;
}
