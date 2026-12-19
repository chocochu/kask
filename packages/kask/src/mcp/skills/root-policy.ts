import { lstat, realpath } from "node:fs/promises";
import { isAbsolute, join, relative, resolve } from "node:path";

import { computeTreeDigest } from "../../core/digest";

export interface AllowedProjectionTree {
  readonly dir: string;
  readonly expectedDigest: string;
}

export type SkillRootPolicy =
  | { readonly kind: "directory" }
  | { readonly kind: "storeTree"; readonly treesRoot: string; readonly expectedDigest: string }
  | {
      readonly kind: "storeProjection";
      readonly projectionsRoot: string;
      readonly treesRoot: string;
      readonly allowedTrees: ReadonlyArray<AllowedProjectionTree>;
      readonly expectedDigest?: string | undefined;
    }
  | {
      readonly kind: "projectCopy";
      readonly projectRoot: string;
      readonly projectSkillsRoot: string;
      readonly expectedDigest?: string | undefined;
    };

export function isInsideDir(baseDir: string, candidate: string) {
  const rel = relative(baseDir, candidate);

  return rel !== "" && !rel.startsWith("..") && !isAbsolute(rel);
}

export function isWithinOrEqualDir(baseDir: string, candidate: string) {
  return candidate === baseDir || isInsideDir(baseDir, candidate);
}

async function hasEscapingSymlinkAncestor(
  projectRoot: string,
  canonicalProjectRoot: string,
  targetDir: string,
) {
  const resolvedRoot = resolve(projectRoot);
  const resolvedTarget = resolve(targetDir);

  if (!isWithinOrEqualDir(resolvedRoot, resolvedTarget)) return true;

  const rel = relative(resolvedRoot, resolvedTarget);
  const parts = rel ? rel.split(/[\\/]/).filter(Boolean) : [];
  let cursor = resolvedRoot;

  for (const part of parts) {
    cursor = join(cursor, part);

    const st = await lstat(cursor).catch(() => null);

    if (!st) return true;

    if (st.isSymbolicLink()) {
      const resolvedLink = await realpath(cursor).catch(() => null);

      if (!resolvedLink || !isWithinOrEqualDir(canonicalProjectRoot, resolvedLink)) {
        return true;
      }
    }
  }

  return false;
}

export async function resolveValidatedRoot(dir: string, policy: SkillRootPolicy) {
  if (policy.kind === "projectCopy") {
    const rawStat = await lstat(dir).catch(() => null);

    if (!rawStat || rawStat.isSymbolicLink() || !rawStat.isDirectory()) {
      return { ok: false as const, reason: "copied skill root must be a real directory" };
    }

    const [canonicalProjectRoot, canonicalSkillsRoot, canonicalDir] = await Promise.all([
      realpath(policy.projectRoot).catch(() => null),
      realpath(policy.projectSkillsRoot).catch(() => null),
      realpath(dir).catch(() => null),
    ]);

    if (
      !canonicalProjectRoot ||
      !canonicalSkillsRoot ||
      !canonicalDir ||
      !isInsideDir(canonicalProjectRoot, canonicalSkillsRoot) ||
      !isInsideDir(canonicalSkillsRoot, canonicalDir)
    ) {
      return { ok: false as const, reason: "copied skill root escapes project directory" };
    }

    if (await hasEscapingSymlinkAncestor(policy.projectRoot, canonicalProjectRoot, dir)) {
      return { ok: false as const, reason: "copied skill ancestor symlink escapes project" };
    }

    if (policy.expectedDigest) {
      const actual = await computeTreeDigest(canonicalDir).catch(() => null);

      if (actual !== policy.expectedDigest) {
        return { ok: false as const, reason: "copied skill digest mismatch" };
      }
    }

    return {
      ok: true as const,
      canonicalDir,
      allowedSymlinkDirs: [] as string[],
      allowProjectionDirLinks: false,
    };
  }

  if (policy.kind === "storeTree") {
    const [canonicalDir, canonicalTreesRoot] = await Promise.all([
      realpath(dir).catch(() => null),
      realpath(policy.treesRoot).catch(() => null),
    ]);

    if (!canonicalDir || !canonicalTreesRoot || !isInsideDir(canonicalTreesRoot, canonicalDir)) {
      return { ok: false as const, reason: "skill tree is outside store/trees" };
    }

    const actual = await computeTreeDigest(canonicalDir).catch(() => null);

    if (actual !== policy.expectedDigest) {
      return { ok: false as const, reason: "store tree digest mismatch" };
    }

    return {
      ok: true as const,
      canonicalDir,
      allowedSymlinkDirs: [] as string[],
      allowProjectionDirLinks: false,
    };
  }

  if (policy.kind === "storeProjection") {
    const [canonicalDir, canonicalProjRoot, canonicalTreesRoot] = await Promise.all([
      realpath(dir).catch(() => null),
      realpath(policy.projectionsRoot).catch(() => null),
      realpath(policy.treesRoot).catch(() => null),
    ]);

    if (!canonicalDir || !canonicalProjRoot || !isInsideDir(canonicalProjRoot, canonicalDir)) {
      return { ok: false as const, reason: "skill projection is outside store/projections" };
    }

    if (policy.expectedDigest) {
      const actual = await computeTreeDigest(canonicalDir, {
        allowExternalSymlinks: true,
      }).catch(() => null);

      if (actual !== policy.expectedDigest) {
        return { ok: false as const, reason: "store projection digest mismatch" };
      }
    }

    if (policy.allowedTrees.length > 0 && !canonicalTreesRoot) {
      return { ok: false as const, reason: "store trees directory not found" };
    }

    const allowedSymlinkDirs: string[] = [];

    for (const tree of policy.allowedTrees) {
      const canonicalTree = await realpath(tree.dir).catch(() => null);

      if (
        !canonicalTree ||
        !canonicalTreesRoot ||
        !isInsideDir(canonicalTreesRoot, canonicalTree)
      ) {
        return {
          ok: false as const,
          reason: "projection backing tree is missing or outside store/trees",
        };
      }

      const actualTreeDigest = await computeTreeDigest(canonicalTree).catch(() => null);

      if (actualTreeDigest !== tree.expectedDigest) {
        return { ok: false as const, reason: "projection backing tree digest mismatch" };
      }

      allowedSymlinkDirs.push(canonicalTree);
    }

    return {
      ok: true as const,
      canonicalDir,
      allowedSymlinkDirs,
      allowProjectionDirLinks: true,
    };
  }

  const canonicalDir = await realpath(dir).catch(() => null);

  if (!canonicalDir) {
    return { ok: false as const, reason: "skill directory not found" };
  }

  return {
    ok: true as const,
    canonicalDir,
    allowedSymlinkDirs: [] as string[],
    allowProjectionDirLinks: false,
  };
}
