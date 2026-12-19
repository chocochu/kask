import { lstat, realpath } from "node:fs/promises";
import { isAbsolute, relative } from "node:path";

import { computeTreeDigest } from "../../core/digest";

export type SkillRootPolicy =
  | { readonly kind: "directory" }
  | { readonly kind: "storeTree"; readonly treesRoot: string; readonly expectedDigest: string }
  | {
      readonly kind: "storeProjection";
      readonly projectionsRoot: string;
      readonly allowedTreeDirs: ReadonlyArray<string>;
      readonly expectedDigest?: string | undefined;
    }
  | {
      readonly kind: "projectCopy";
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

export async function resolveValidatedRoot(dir: string, policy: SkillRootPolicy) {
  if (policy.kind === "projectCopy") {
    const rawStat = await lstat(dir).catch(() => null);

    if (!rawStat || rawStat.isSymbolicLink() || !rawStat.isDirectory()) {
      return { ok: false as const, reason: "copied skill root must be a real directory" };
    }

    const [canonicalDir, canonicalSkillsRoot] = await Promise.all([
      realpath(dir).catch(() => null),
      realpath(policy.projectSkillsRoot).catch(() => null),
    ]);

    if (!canonicalDir || !canonicalSkillsRoot || !isInsideDir(canonicalSkillsRoot, canonicalDir)) {
      return { ok: false as const, reason: "copied skill root escapes project skills directory" };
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
    const [canonicalDir, canonicalProjRoot] = await Promise.all([
      realpath(dir).catch(() => null),
      realpath(policy.projectionsRoot).catch(() => null),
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

    const resolvedTrees = await Promise.all(
      policy.allowedTreeDirs.map((treeDir) => realpath(treeDir).catch(() => null)),
    );

    const allowedSymlinkDirs = resolvedTrees.filter((item): item is string => item !== null);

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
