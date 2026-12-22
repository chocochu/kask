import { lstat, readdir, readlink, realpath, symlink } from "node:fs/promises";
import { basename, dirname, isAbsolute, join, resolve } from "node:path";

import { writeFile } from "atomically";

export async function writeTextFileAtomic(filePath: string, content: string) {
  await writeFile(filePath, content, { encoding: "utf8" });
}

export async function writeJsonAtomic(filePath: string, data: unknown) {
  await writeTextFileAtomic(filePath, `${JSON.stringify(data, null, 2)}\n`);
}

export async function measureDiskUsage(path: string): Promise<number> {
  const st = await lstat(path).catch(() => null);

  if (!st) return 0;

  let bytes = st.blocks === undefined ? st.size : st.blocks * 512;

  if (st.isDirectory()) {
    for (const name of await readdir(path).catch(() => [] as string[])) {
      bytes += await measureDiskUsage(join(path, name));
    }
  }

  return bytes;
}

export async function createDirSymlink(target: string, linkPath: string) {
  if (process.platform === "win32") {
    const absTarget = isAbsolute(target) ? target : resolve(dirname(linkPath), target);

    await symlink(absTarget, linkPath, "junction");

    return;
  }

  await symlink(target, linkPath);
}

export async function resolveCanonicalPath(targetPath: string) {
  let current = resolve(targetPath);
  const missingTail: string[] = [];
  let hops = 0;

  while (hops < 16) {
    try {
      const canonical = await realpath(current);

      return missingTail.length > 0 ? join(canonical, ...missingTail.reverse()) : canonical;
    } catch (err) {
      const code = (err as NodeJS.ErrnoException)?.code;

      if (code !== "ENOENT") return resolve(targetPath);

      const st = await lstat(current).catch(() => null);

      if (st?.isSymbolicLink()) {
        const linkTarget = await readlink(current).catch(() => null);

        if (linkTarget) {
          current = resolve(dirname(current), linkTarget);

          hops += 1;

          continue;
        }
      }

      const parent = dirname(current);

      if (parent === current) return resolve(targetPath);

      missingTail.push(basename(current));

      current = parent;
    }
  }

  return resolve(targetPath);
}
