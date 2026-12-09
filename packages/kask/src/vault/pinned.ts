import { lstat, realpath, stat } from "node:fs/promises";
import { isAbsolute, join, relative, resolve } from "node:path";
import { parseAddress } from "../core/addressing";
import { KaskError } from "../core/errors";
import type { KaskConfig } from "../types";

export async function isGitRepositoryPath(absPath: string) {
  try {
    const st = await stat(absPath);

    if (!st.isDirectory()) return false;

    const dotGit = await lstat(join(absPath, ".git")).catch(() => null);

    if (dotGit) return true;

    const head = await lstat(join(absPath, "HEAD")).catch(() => null);

    const objects = await lstat(join(absPath, "objects")).catch(() => null);

    return Boolean(head?.isFile() && objects?.isDirectory());
  } catch {
    return false;
  }
}

const SAFE_GIT_REMOTE_RE = /^(?:https?:\/\/|ssh:\/\/|git:\/\/|[^@\s/]+@[^:\s/]+:)/i;

function isPathInsideDir(canonicalRoot: string, candidate: string) {
  const rel = relative(canonicalRoot, candidate);

  return rel === "" || (!rel.startsWith("..") && !isAbsolute(rel));
}

export function assertSafeSourcePath(sourcePath: string) {
  if (sourcePath === ".") return;

  if (
    !sourcePath ||
    sourcePath.startsWith("/") ||
    sourcePath.includes("\\") ||
    sourcePath.includes("\0") ||
    isAbsolute(sourcePath)
  ) {
    throw new KaskError(
      "SECURITY_VIOLATION",
      `Invalid pinned sourcePath "${sourcePath}": must be "." or a relative POSIX path inside the source root.`,
      { details: { sourcePath } },
    );
  }

  const segments = sourcePath.split("/");

  if (segments.some((s) => s === "" || s === "." || s === "..")) {
    throw new KaskError(
      "SECURITY_VIOLATION",
      `Invalid pinned sourcePath "${sourcePath}": path traversal segments are not allowed.`,
      { details: { sourcePath } },
    );
  }
}

export async function resolveContainedSkillDir(rootDir: string, sourcePath: string) {
  assertSafeSourcePath(sourcePath);

  const canonicalRoot = await realpath(rootDir);

  const candidate = sourcePath === "." ? canonicalRoot : resolve(canonicalRoot, sourcePath);

  if (!isPathInsideDir(canonicalRoot, candidate)) {
    throw new KaskError(
      "SECURITY_VIOLATION",
      `Pinned sourcePath "${sourcePath}" escapes source root "${canonicalRoot}".`,
      { details: { sourcePath, rootDir: canonicalRoot } },
    );
  }

  let canonicalSkillDir: string;

  try {
    canonicalSkillDir = await realpath(candidate);
  } catch {
    throw new KaskError(
      "NOT_FOUND",
      `Pinned skill path "${sourcePath}" was not found inside "${canonicalRoot}".`,
      { details: { sourcePath, rootDir: canonicalRoot } },
    );
  }

  if (!isPathInsideDir(canonicalRoot, canonicalSkillDir)) {
    throw new KaskError(
      "SECURITY_VIOLATION",
      `Pinned sourcePath "${sourcePath}" resolves to "${canonicalSkillDir}", which escapes source root "${canonicalRoot}".`,
      { details: { sourcePath, resolved: canonicalSkillDir, rootDir: canonicalRoot } },
    );
  }

  return canonicalSkillDir;
}

export async function assertValidPinnedLocator(
  source: {
    type: "git" | "local";
    locator: string;
    host?: string;
    owner?: string;
    repo?: string;
  },
  config?: KaskConfig,
) {
  const trimmed = source.locator.trim();

  if (!trimmed || trimmed.startsWith("-") || trimmed.includes("\0")) {
    throw new KaskError(
      "SECURITY_VIOLATION",
      `Invalid pinned source locator "${source.locator}".`,
      { details: { locator: source.locator } },
    );
  }

  if (source.type === "local" || source.host === "local") {
    if (!isAbsolute(trimmed)) {
      throw new KaskError(
        "SECURITY_VIOLATION",
        `Local pinned source locator "${source.locator}" must be an absolute path.`,
        { details: { locator: source.locator } },
      );
    }

    return;
  }

  if (!SAFE_GIT_REMOTE_RE.test(trimmed)) {
    if (source.host === undefined && isAbsolute(trimmed) && (await isGitRepositoryPath(trimmed))) {
      return;
    }

    throw new KaskError(
      "SECURITY_VIOLATION",
      `Unsupported git locator transport "${source.locator}". Only https://, http://, ssh://, git://, and SCP SSH locators are allowed.`,
      { details: { locator: source.locator } },
    );
  }

  const parsed = parseAddress(trimmed);

  if (parsed.kind !== "git") {
    throw new KaskError(
      "SECURITY_VIOLATION",
      `Pinned git locator "${source.locator}" did not parse as a git repository.`,
      { details: { locator: source.locator } },
    );
  }

  if (config && config.trust.mode === "strict") {
    const hostLower = parsed.host.toLowerCase();
    const orgKey = `${hostLower}/${parsed.owner}`.toLowerCase();
    const repoKeyLower = parsed.repoKey.toLowerCase();

    const isTrusted =
      config.trust.repos.some((r) => r.toLowerCase() === repoKeyLower) ||
      config.trust.orgs.some((o) => o.toLowerCase() === orgKey) ||
      config.trust.hosts.some((h) => h.toLowerCase() === hostLower);

    if (!isTrusted) {
      throw new KaskError(
        "TRUST_DENIED",
        `Pinned source "${parsed.repoKey}" is not in trust allowlist (mode: strict).`,
        { details: { repoKey: parsed.repoKey, locator: source.locator } },
      );
    }
  }
}
