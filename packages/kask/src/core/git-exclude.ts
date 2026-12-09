import { createHash } from "node:crypto";
import { lstat, readFile } from "node:fs/promises";
import { isAbsolute, join, resolve } from "node:path";
import { x } from "tinyexec";
import { writeTextFileAtomic } from "./fs";
import { withFileLock } from "./lock";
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

async function resolveGitExcludeInfo(projectDir: string) {
  try {
    const res = await x(
      "git",
      ["rev-parse", "--git-path", "info/exclude", "--git-dir", "--git-common-dir"],
      {
        throwOnError: false,
        nodePath: false,
        timeout: 5_000,
        nodeOptions: {
          cwd: projectDir,
          stdio: ["ignore", "pipe", "pipe"],
        },
      },
    );

    if (res.exitCode === 0) {
      const lines = res.stdout.trim().split(/\r?\n/);
      const rawExclude = lines[0]?.trim();
      const rawGitDir = lines[1]?.trim();
      const rawCommonDir = lines[2]?.trim();

      if (rawExclude) {
        const excludePath = isAbsolute(rawExclude) ? rawExclude : resolve(projectDir, rawExclude);

        const absGitDir = rawGitDir
          ? isAbsolute(rawGitDir)
            ? rawGitDir
            : resolve(projectDir, rawGitDir)
          : "";

        const absCommonDir = rawCommonDir
          ? isAbsolute(rawCommonDir)
            ? rawCommonDir
            : resolve(projectDir, rawCommonDir)
          : "";

        const isLinkedWorktree = Boolean(absGitDir && absCommonDir && absGitDir !== absCommonDir);

        return { excludePath, isLinkedWorktree, worktreeKey: absGitDir || resolve(projectDir) };
      }
    }
  } catch {
    // WARNING: git binary unavailable, fall back to .git directory inspection
  }

  const gitDir = await resolveGitDir(projectDir);

  if (!gitDir) {
    return null;
  }

  const commondirFile = join(gitDir, "commondir");

  const rawCommon = await readFile(commondirFile, "utf8").catch(() => null);

  if (rawCommon && rawCommon.trim()) {
    const commonDir = resolve(gitDir, rawCommon.trim());

    return {
      excludePath: join(commonDir, "info", "exclude"),
      isLinkedWorktree: resolve(commonDir) !== resolve(gitDir),
      worktreeKey: resolve(gitDir),
    };
  }

  return {
    excludePath: join(gitDir, "info", "exclude"),
    isLinkedWorktree: false,
    worktreeKey: resolve(gitDir),
  };
}

function getBlockMarkers(isLinkedWorktree: boolean, worktreeKey: string) {
  if (!isLinkedWorktree) {
    return { start: MARKER_START, end: MARKER_END };
  }

  const tag = createHash("sha256").update(worktreeKey).digest("hex").slice(0, 12);

  return {
    start: `${MARKER_START} (${tag})`,
    end: `${MARKER_END} (${tag})`,
  };
}

export async function syncGitInfoExclude(
  projectDir: string,
  exactRelativePaths: ReadonlyArray<string>,
) {
  const info = await resolveGitExcludeInfo(projectDir);

  if (!info) {
    return { updated: false };
  }

  const { excludePath, isLinkedWorktree, worktreeKey } = info;
  const markers = getBlockMarkers(isLinkedWorktree, worktreeKey);

  return withFileLock(`${excludePath}.kask.lock`, async () => {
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
      normalizedPaths.length > 0 ? [markers.start, ...normalizedPaths, markers.end].join("\n") : "";

    const startIdx = existing.indexOf(markers.start);
    const endIdx = startIdx !== -1 ? existing.indexOf(markers.end, startIdx) : -1;

    let next: string;

    if (startIdx !== -1 && endIdx !== -1 && endIdx > startIdx) {
      const before = existing.slice(0, startIdx).replace(/\n+$/, "");
      const after = existing.slice(endIdx + markers.end.length).replace(/^\n+/, "");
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
  });
}
