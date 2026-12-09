import { mkdir, open, readFile, unlink } from "node:fs/promises";
import { dirname } from "node:path";
import { KaskError } from "./errors";

interface LockRecord {
  pid: number;
  createdAt: string;
  token: string;
}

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

async function tryBreakStaleLock(lockPath: string) {
  try {
    const raw = await readFile(lockPath, "utf8");

    const parsed = JSON.parse(raw) as Partial<LockRecord>;

    if (typeof parsed.pid === "number" && !isPidAlive(parsed.pid)) {
      await unlink(lockPath).catch(() => {});

      return true;
    }

    return false;
  } catch (err) {
    const code = (err as NodeJS.ErrnoException)?.code;

    if (code === "ENOENT") return true;

    return false;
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
    try {
      const handle = await open(lockPath, "wx");

      try {
        const payload: LockRecord = {
          pid: process.pid,
          createdAt: new Date().toISOString(),
          token,
        };

        await handle.writeFile(JSON.stringify(payload, null, 2) + "\n", "utf8");
      } finally {
        await handle.close();
      }

      acquired = true;
    } catch (err) {
      const code = (err as NodeJS.ErrnoException)?.code;

      if (code !== "EEXIST") {
        throw err;
      }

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
