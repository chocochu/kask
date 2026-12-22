import { lstat, mkdtemp, readdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import type { RuntimeEnv } from "../types";
import { getStoreTmpDir } from "./paths";

const ABANDONED_AFTER_MS = 24 * 60 * 60 * 1000;
const WORK_DIR_PATTERN = /^kask-(?:fetch|well-known|copy-digest)-[A-Za-z0-9]{6}$/;
const STAGE_DIR_PATTERN = /^(?:tree|proj|corrupt)-\d+-(\d+)-[a-z0-9]+$/;

export function makeWorkDir(kind: "fetch" | "well-known" | "copy-digest") {
  return mkdtemp(join(tmpdir(), `kask-${kind}-`));
}

export async function listAbandonedTempDirs(env: RuntimeEnv) {
  const cutoff = Date.now() - ABANDONED_AFTER_MS;
  const abandoned: string[] = [];
  const workRoot = tmpdir();

  for (const name of await readdir(workRoot).catch(() => [] as string[])) {
    if (!WORK_DIR_PATTERN.test(name)) continue;

    const dir = join(workRoot, name);

    const st = await lstat(dir).catch(() => null);

    if (st?.isDirectory() && st.uid === (process.getuid?.() ?? st.uid) && st.mtimeMs < cutoff) {
      abandoned.push(dir);
    }
  }

  const stageRoot = getStoreTmpDir(env);

  for (const name of await readdir(stageRoot).catch(() => [] as string[])) {
    const createdAt = STAGE_DIR_PATTERN.exec(name)?.[1];

    if (createdAt && Number(createdAt) < cutoff) abandoned.push(join(stageRoot, name));
  }

  return abandoned.sort();
}
