import { realpath } from "node:fs/promises";
import { delimiter, dirname, isAbsolute, join, relative, resolve } from "node:path";
import { KaskError } from "../core/errors";
import { expandTilde } from "../core/paths";
import type { RuntimeEnv } from "../types";

export async function canonicalizePathWithAncestors(inputPath: string, baseDir?: string) {
  const abs = isAbsolute(inputPath)
    ? resolve(inputPath)
    : resolve(baseDir ?? process.cwd(), inputPath);

  const tailSegments: string[] = [];
  let cursor = abs;

  while (true) {
    try {
      const real = await realpath(cursor);

      return tailSegments.length > 0 ? join(real, ...tailSegments.reverse()) : real;
    } catch {
      const parent = dirname(cursor);

      if (parent === cursor) {
        return abs;
      }

      const seg = relative(parent, cursor);

      tailSegments.push(seg);

      cursor = parent;
    }
  }
}

export async function resolveAllowedRoots(options?: {
  cliRoots?: ReadonlyArray<string> | undefined;
  cwd?: string | undefined;
  env?: RuntimeEnv | undefined;
}) {
  const env = options?.env ?? process.env;
  const cwd = options?.cwd ?? process.cwd();

  let rawRoots: string[] = [];

  if (options?.cliRoots && options.cliRoots.length > 0) {
    rawRoots = [...options.cliRoots];
  } else if (env.KASK_MCP_ALLOWED_ROOTS && env.KASK_MCP_ALLOWED_ROOTS.trim() !== "") {
    rawRoots = env.KASK_MCP_ALLOWED_ROOTS.split(new RegExp(`[${delimiter},]`))
      .map((s) => s.trim())
      .filter(Boolean);
  } else {
    rawRoots = [cwd];
  }

  const canonical: string[] = [];

  for (const r of rawRoots) {
    const expanded = expandTilde(r, env);

    canonical.push(await canonicalizePathWithAncestors(expanded, cwd));
  }

  return [...new Set(canonical)];
}

function isWithinCanonicalRoot(root: string, candidate: string) {
  const rel = relative(root, candidate);

  return rel === "" || (!rel.startsWith("..") && !isAbsolute(rel));
}

export async function assertAllowedProjectDir(
  projectDir: string | undefined,
  allowedRoots: ReadonlyArray<string>,
  env: RuntimeEnv = process.env,
) {
  const defaultRoot = allowedRoots[0];

  if (!defaultRoot) {
    throw new KaskError(
      "BOUNDARY_VIOLATION",
      "No --allow-root directories configured for MCP server.",
    );
  }

  const targetRaw = projectDir ? expandTilde(projectDir, env) : defaultRoot;

  const canonicalTarget = await canonicalizePathWithAncestors(targetRaw, defaultRoot);

  const permitted = allowedRoots.some((root) => isWithinCanonicalRoot(root, canonicalTarget));

  if (!permitted) {
    throw new KaskError(
      "BOUNDARY_VIOLATION",
      `Project directory "${projectDir ?? canonicalTarget}" (resolved: "${canonicalTarget}") is outside allowed MCP roots: ${allowedRoots.join(", ")}.`,
      {
        details: {
          requested: projectDir,
          resolved: canonicalTarget,
          allowedRoots,
        },
      },
    );
  }

  return canonicalTarget;
}
