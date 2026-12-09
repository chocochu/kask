import { symlink } from "node:fs/promises";
import { dirname, isAbsolute, resolve } from "node:path";
import { writeFile } from "atomically";

export async function writeTextFileAtomic(filePath: string, content: string) {
  await writeFile(filePath, content, { encoding: "utf8" });
}

export async function writeJsonAtomic(filePath: string, data: unknown) {
  await writeTextFileAtomic(filePath, `${JSON.stringify(data, null, 2)}\n`);
}

export async function createDirSymlink(target: string, linkPath: string) {
  if (process.platform === "win32") {
    const absTarget = isAbsolute(target) ? target : resolve(dirname(linkPath), target);

    await symlink(absTarget, linkPath, "junction");

    return;
  }

  await symlink(target, linkPath);
}
