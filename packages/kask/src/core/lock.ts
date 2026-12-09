import { link, mkdir, open, readFile, stat, unlink, writeFile } from "node:fs/promises";
import { dirname } from "node:path";
import { KaskError } from "./errors";

interface LockRecord {
  pid: number;
  createdAt: string;
  token: string;
}

const CORRUPT_LOCK_GRACE_MS = 5_000;

function isPidAlive(pid: number) {
  if (!Number.isInteger(pid) || pid <= 0) return false;

  try {
    process.kill(pid, 0);

    return true;
  } catch (err) {
    const code = (err as NodeJS.ErrnoException)?.code;

    return code === "EPERM";
  }
}

async function inspectLockStaleness(lockPath: string) {
  try {
    const raw = await readFile(lockPath, "utf8");

    try {
      const parsed = JSON.parse(raw) as Partial<LockRecord>;

      if (typeof parsed.pid === "number") {
        return {
          stale: !isPidAlive(parsed.pid),
          token: typeof parsed.token === "string" ? parsed.token : undefined,
        };
      }
    } catch {
      const st = await stat(lockPath).catch(() => null);

      if (!st) return { stale: true, missing: true };

      return { stale: Date.now() - st.mtimeMs >= CORRUPT_LOCK_GRACE_MS };
    }

    const st = await stat(lockPath).catch(() => null);

    if (!st) return { stale: true, missing: true };

    return { stale: Date.now() - st.mtimeMs >= CORRUPT_LOCK_GRACE_MS };
  } catch (err) {
    const code = (err as NodeJS.ErrnoException)?.code;

    if (code === "ENOENT") return { stale: true, missing: true };

    return { stale: false };
  }
}

async function tryBreakStaleLock(lockPath: string) {
  const initial = await inspectLockStaleness(lockPath);

  if (initial.missing) return true;

  if (!initial.stale) return false;

  const reclaimPath = `${lockPath}.reclaim`;
  let reclaimHandle;

  try {
    reclaimHandle = await open(reclaimPath, "wx");

    await reclaimHandle.close();
  } catch (err) {
    const code = (err as NodeJS.ErrnoException)?.code;

    if (code === "EEXIST") {
      const st = await stat(reclaimPath).catch(() => null);

      if (st && Date.now() - st.mtimeMs >= CORRUPT_LOCK_GRACE_MS) {
        await unlink(reclaimPath).catch(() => {});
      }
    }

    return false;
  }

  try {
    const confirmed = await inspectLockStaleness(lockPath);

    if (confirmed.missing) return true;

    if (!confirmed.stale) return false;

    if (initial.token && confirmed.token && initial.token !== confirmed.token) {
      return false;
    }

    await unlink(lockPath).catch(() => {});

    return true;
  } finally {
    await unlink(reclaimPath).catch(() => {});
  }
}

async function tryAtomicPublishLock(lockPath: string, payload: LockRecord) {
  const tmpPath = `${lockPath}.tmp-${process.pid}-${payload.token}`;

  await writeFile(tmpPath, `${JSON.stringify(payload, null, 2)}\n`, {
    encoding: "utf8",
    flag: "wx",
  });

  try {
    await link(tmpPath, lockPath);

    return true;
  } catch (err) {
    const code = (err as NodeJS.ErrnoException)?.code;

    if (code === "EEXIST") {
      return false;
    }

    throw err;
  } finally {
    await unlink(tmpPath).catch(() => {});
  }
}

export async function withFileLock<T>(
  lockPath: string,
  fn: () => Promise<T>,
  options?: { timeoutMs?: number; pollMs?: number },
) {
  const timeoutMs = options?.timeoutMs ?? 15_000;
  const pollMs = options?.pollMs ?? 25;
  const deadline = Date.now() + timeoutMs;
  const token = `${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2)}`;

  await mkdir(dirname(lockPath), { recursive: true });

  let acquired = false;

  while (!acquired) {
    const payload: LockRecord = {
      pid: process.pid,
      createdAt: new Date().toISOString(),
      token,
    };

    acquired = await tryAtomicPublishLock(lockPath, payload);

    if (acquired) break;

    const cleared = await tryBreakStaleLock(lockPath);

    if (cleared) continue;

    if (Date.now() >= deadline) {
      throw new KaskError(
        "LOCK_TIMEOUT",
        `Timed out waiting for advisory lock "${lockPath}" after ${timeoutMs}ms.`,
        { details: { lockPath, timeoutMs } },
      );
    }

    await new Promise((r) => setTimeout(r, pollMs));
  }

  try {
    return await fn();
  } finally {
    try {
      const raw = await readFile(lockPath, "utf8");

      const parsed = JSON.parse(raw) as Partial<LockRecord>;

      if (parsed.token === token) {
        await unlink(lockPath).catch(() => {});
      }
    } catch {
      // WARNING: lock file may already be gone during teardown
    }
  }
}
