import { lstat, readFile } from "node:fs/promises";
import { isAbsolute, join, resolve } from "node:path";
import { writeTextFileAtomic } from "./fs";
import { toPosixPath } from "./paths";

const MARKER_START = "# >>> kask managed";
const MARKER_END = "# <<< kask managed";

export async function resolveGitDir(projectDir: string) {
  const dotGit = join(projectDir, ".git");

  try {
    const st = await lstat(dotGit);

    if (st.isDirectory()) {
      return dotGit;
    }

    if (st.isFile()) {
      const content = await readFile(dotGit, "utf8");

      const match = /^gitdir:\s*(.+)$/m.exec(content);

      if (match && match[1]) {
        const raw = match[1].trim();

        return isAbsolute(raw) ? raw : resolve(projectDir, raw);
      }
    }
  } catch {
    return null;
  }

  return null;
}

export async function syncGitInfoExclude(
  projectDir: string,
  exactRelativePaths: ReadonlyArray<string>,
) {
  const gitDir = await resolveGitDir(projectDir);

  if (!gitDir) {
    return { updated: false };
  }

  const excludePath = join(gitDir, "info", "exclude");

  let existing = "";

  try {
    existing = await readFile(excludePath, "utf8");
  } catch {
    existing = "";
  }

  const normalizedPaths = [
    ...new Set(exactRelativePaths.map((p) => toPosixPath(p).replace(/^\/+/, ""))),
  ].sort();

  const block =
    normalizedPaths.length > 0 ? [MARKER_START, ...normalizedPaths, MARKER_END].join("\n") : "";

  const startIdx = existing.indexOf(MARKER_START);
  const endIdx = existing.indexOf(MARKER_END);

  let next: string;

  if (startIdx !== -1 && endIdx !== -1 && endIdx > startIdx) {
    const before = existing.slice(0, startIdx).replace(/\n+$/, "");
    const after = existing.slice(endIdx + MARKER_END.length).replace(/^\n+/, "");
    const parts = [before, block, after].filter((p) => p.length > 0);

    next = parts.length > 0 ? `${parts.join("\n\n")}\n` : "";
  } else if (block) {
    const trimmed = existing.replace(/\n+$/, "");

    next = trimmed.length > 0 ? `${trimmed}\n\n${block}\n` : `${block}\n`;
  } else {
    next = existing;
  }

  if (next === existing) {
    return { updated: false, excludePath };
  }

  await writeTextFileAtomic(excludePath, next);

  return { updated: true, excludePath };
}
