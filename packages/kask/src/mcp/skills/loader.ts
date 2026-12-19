import { createHash } from "node:crypto";
import { createReadStream } from "node:fs";
import { lstat, readdir, readFile, realpath, stat } from "node:fs/promises";
import { join } from "node:path";

import {
  ProtocolError,
  ProtocolErrorCode,
  type Resource,
  ResourceNotFoundError,
} from "@modelcontextprotocol/server";
import {
  DIRECTORY_MIME_TYPE,
  type Skill,
  SKILL_LIMITS,
  skillEntry,
} from "@modelcontextprotocol/server/ext/skills";

import {
  isInsideDir,
  isWithinOrEqualDir,
  resolveValidatedRoot,
  type SkillRootPolicy,
} from "./root-policy";
import {
  canonicalizeSkillUri,
  compareSkillUris,
  encodeSkillPathSegment,
  mimeTypeForSkillFile,
} from "./uri";

export type { SkillRootPolicy };

export interface LoadedSkillFile {
  readonly relPath: string;
  readonly absPath: string;
  readonly uri: string;
  readonly digest: string;
  readonly size: number;
  readonly mimeType: string;
}

export interface LoadedSkillDir {
  readonly skill: Skill;
  readonly rootUri: string;
  readonly dir: string;
  readonly allowedSymlinkDirs: ReadonlyArray<string>;
  readonly files: ReadonlyMap<string, LoadedSkillFile>;
  readonly dirs: ReadonlyMap<string, ReadonlyArray<Resource>>;
  readonly manifestResource: Resource;
}

export type LoadSkillResult =
  | { readonly ok: true; readonly loaded: LoadedSkillDir }
  | { readonly ok: false; readonly reason: string };

interface WalkChild {
  readonly kind: "file" | "directory";
  readonly relPath: string;
  readonly name: string;
}

function sha256Hex(bytes: Uint8Array) {
  return `sha256:${createHash("sha256").update(bytes).digest("hex")}`;
}

async function hashFileStreaming(absPath: string, maxBytes: number) {
  const hash = createHash("sha256");
  let size = 0;

  for await (const chunk of createReadStream(absPath)) {
    const buf = typeof chunk === "string" ? Buffer.from(chunk) : chunk;

    size += buf.byteLength;

    if (size > maxBytes) {
      return { ok: false as const, reason: `exceeds ${SKILL_LIMITS.bytes} byte limit` };
    }

    hash.update(buf);
  }

  return { ok: true as const, digest: `sha256:${hash.digest("hex")}`, size };
}

function decodeUtf8Lossless(bytes: Uint8Array) {
  try {
    return new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(bytes);
  } catch {
    return undefined;
  }
}

function splitBaseAndSkillPath(rootUri: string) {
  if (rootUri.startsWith("skill://vault/")) {
    return { baseUri: "skill://vault", skillPath: rootUri.slice("skill://vault/".length) };
  }

  if (rootUri.startsWith("skill://active/")) {
    return { baseUri: "skill://active", skillPath: rootUri.slice("skill://active/".length) };
  }

  return { baseUri: "skill://", skillPath: rootUri.slice("skill://".length) };
}

function decodeSegmentSafe(seg: string) {
  try {
    return decodeURIComponent(seg);
  } catch {
    return seg;
  }
}

function encodeRelPathUri(rootUri: string, relPath: string) {
  return `${rootUri}/${relPath.split("/").map(encodeSkillPathSegment).join("/")}`;
}

export async function loadSkillFromDirectory(options: {
  rootUri: string;
  dir: string;
  policy: SkillRootPolicy;
  immutableKey?: string | undefined;
  cache?: Map<string, LoadSkillResult> | undefined;
}) {
  if (options.immutableKey && options.cache?.has(options.immutableKey)) {
    return options.cache.get(options.immutableKey)!;
  }

  const finish = (result: LoadSkillResult) => {
    if (result.ok && options.immutableKey && options.cache) {
      options.cache.set(options.immutableKey, result);
    }

    return result;
  };

  const validated = await resolveValidatedRoot(options.dir, options.policy);

  if (!validated.ok) return finish(validated);

  const { canonicalDir, allowedSymlinkDirs, allowProjectionDirLinks } = validated;

  const isAllowedTarget = (target: string) =>
    isInsideDir(canonicalDir, target) ||
    allowedSymlinkDirs.some((tree) => isWithinOrEqualDir(tree, target));

  const manifestEntryPath = join(canonicalDir, "SKILL.md");

  const manifestLstat = await lstat(manifestEntryPath).catch(() => null);

  if (!manifestLstat || (!manifestLstat.isFile() && !manifestLstat.isSymbolicLink())) {
    return finish({ ok: false, reason: "SKILL.md is missing" });
  }

  const manifestResolved = manifestLstat.isSymbolicLink()
    ? await realpath(manifestEntryPath).catch(() => null)
    : manifestEntryPath;

  if (!manifestResolved || !isAllowedTarget(manifestResolved)) {
    return finish({ ok: false, reason: "SKILL.md target is outside allowed root" });
  }

  const manifestStat = manifestLstat.isSymbolicLink()
    ? await stat(manifestResolved).catch(() => null)
    : manifestLstat;

  if (!manifestStat || !manifestStat.isFile()) {
    return finish({ ok: false, reason: "SKILL.md is not a regular file" });
  }

  if (manifestStat.size > SKILL_LIMITS.bytes) {
    return finish({ ok: false, reason: `SKILL.md exceeds ${SKILL_LIMITS.bytes} byte limit` });
  }

  const manifestBuf = await readFile(manifestResolved).catch(() => null);

  if (!manifestBuf) {
    return finish({ ok: false, reason: "SKILL.md could not be read" });
  }

  const manifestBytes = new Uint8Array(
    manifestBuf.buffer,
    manifestBuf.byteOffset,
    manifestBuf.byteLength,
  );

  const { baseUri, skillPath } = splitBaseAndSkillPath(options.rootUri);
  const decodedSkillPath = skillPath.split("/").map(decodeSegmentSafe).join("/");

  let validatedManifest: Skill;

  try {
    validatedManifest = await skillEntry(
      decodedSkillPath,
      { "SKILL.md": manifestBytes },
      { baseUri },
    );
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);

    return finish({ ok: false, reason: message });
  }

  if (
    canonicalizeSkillUri(validatedManifest.uri) !== `${options.rootUri}/SKILL.md` ||
    validatedManifest.resources === "dynamic"
  ) {
    return finish({ ok: false, reason: "skill URI does not match canonical manifest URI" });
  }

  const manifestMeta = validatedManifest.resources[0];

  if (!manifestMeta) {
    return finish({ ok: false, reason: "manifest resource missing" });
  }

  const files = new Map<string, LoadedSkillFile>();
  const dirChildren = new Map<string, WalkChild[]>();
  const visitedDirs = new Set<string>([canonicalDir]);
  let totalFiles = 0;
  let totalBytes = 0;
  let abortedReason: string | undefined;

  const visit = async (absDir: string, relDir: string, allowDirSymlinks: boolean) => {
    const rawEntries = await readdir(absDir).catch(() => null);

    if (!rawEntries) return;

    const children: WalkChild[] = [];

    for (const name of rawEntries.sort(compareSkillUris)) {
      if (abortedReason) return;

      if (name.startsWith(".")) continue;

      const absEntry = join(absDir, name);
      const relPath = relDir ? `${relDir}/${name}` : name;

      const st = await lstat(absEntry).catch(() => null);

      if (!st) continue;

      if (st.isDirectory()) {
        const dirUri = encodeRelPathUri(options.rootUri, relPath);

        if (canonicalizeSkillUri(dirUri) !== dirUri) continue;

        const canonicalChildDir = await realpath(absEntry).catch(() => null);

        if (!canonicalChildDir || visitedDirs.has(canonicalChildDir)) continue;

        visitedDirs.add(canonicalChildDir);

        children.push({ kind: "directory", relPath, name });

        await visit(canonicalChildDir, relPath, allowDirSymlinks);
      } else if (st.isFile() || st.isSymbolicLink()) {
        const resolved = st.isSymbolicLink()
          ? await realpath(absEntry).catch(() => null)
          : absEntry;

        if (!resolved || !isAllowedTarget(resolved)) continue;

        const targetStat = st.isSymbolicLink() ? await stat(resolved).catch(() => null) : st;

        if (!targetStat) continue;

        if (targetStat.isDirectory()) {
          if (
            !allowDirSymlinks ||
            !allowedSymlinkDirs.some((tree) => isWithinOrEqualDir(tree, resolved)) ||
            visitedDirs.has(resolved)
          ) {
            continue;
          }

          const dirUri = encodeRelPathUri(options.rootUri, relPath);

          if (canonicalizeSkillUri(dirUri) !== dirUri) continue;

          visitedDirs.add(resolved);

          children.push({ kind: "directory", relPath, name });

          await visit(resolved, relPath, false);

          visitedDirs.delete(resolved);

          continue;
        }

        if (!targetStat.isFile()) continue;

        const fileUri = encodeRelPathUri(options.rootUri, relPath);

        if (canonicalizeSkillUri(fileUri) !== fileUri) continue;

        totalFiles += 1;

        if (totalFiles > SKILL_LIMITS.files) {
          abortedReason = `exceeds limit of ${SKILL_LIMITS.files} files`;

          return;
        }

        if (totalBytes + targetStat.size > SKILL_LIMITS.bytes) {
          abortedReason = `exceeds limit of ${SKILL_LIMITS.bytes} bytes`;

          return;
        }

        let digest: string;
        let size: number;

        if (relPath === "SKILL.md") {
          digest = manifestMeta.digest;

          size = manifestMeta.size;
        } else {
          const hashed = await hashFileStreaming(resolved, SKILL_LIMITS.bytes - totalBytes).catch(
            () => null,
          );

          if (!hashed) continue;

          if (!hashed.ok) {
            abortedReason = hashed.reason;

            return;
          }

          digest = hashed.digest;

          size = hashed.size;
        }

        totalBytes += size;

        files.set(fileUri, {
          relPath,
          absPath: resolved,
          uri: fileUri,
          digest,
          size,
          mimeType: mimeTypeForSkillFile(name),
        });

        children.push({ kind: "file", relPath, name });
      }
    }

    dirChildren.set(relDir, children);
  };

  await visit(canonicalDir, "", allowProjectionDirLinks);

  if (abortedReason) {
    return finish({ ok: false, reason: abortedReason });
  }

  const manifestFile = files.get(validatedManifest.uri);

  if (!manifestFile) {
    return finish({ ok: false, reason: "SKILL.md not indexed" });
  }

  const resources = [...files.values()]
    .map((file) => ({ uri: file.uri, digest: file.digest, size: file.size }))
    .sort((a, b) => compareSkillUris(a.uri, b.uri));

  const skill: Skill = {
    uri: validatedManifest.uri,
    frontmatter: validatedManifest.frontmatter,
    resources,
  };

  const dirs = new Map<string, Resource[]>();

  for (const [relDir, children] of dirChildren) {
    const dirUri = relDir ? encodeRelPathUri(options.rootUri, relDir) : options.rootUri;
    const mapped: Resource[] = [];

    for (const child of children) {
      const childUri = encodeRelPathUri(options.rootUri, child.relPath);

      if (child.kind === "directory") {
        mapped.push({ uri: childUri, name: child.name, mimeType: DIRECTORY_MIME_TYPE });
      } else {
        const file = files.get(childUri);

        if (!file) continue;

        mapped.push({ uri: file.uri, name: child.name, mimeType: file.mimeType, size: file.size });
      }
    }

    mapped.sort((a, b) => compareSkillUris(a.uri, b.uri));

    dirs.set(dirUri, mapped);
  }

  const loaded: LoadedSkillDir = {
    skill,
    rootUri: options.rootUri,
    dir: canonicalDir,
    allowedSymlinkDirs,
    files,
    dirs,
    manifestResource: {
      uri: skill.uri,
      name: skill.frontmatter.name,
      description: skill.frontmatter.description,
      mimeType: "text/markdown",
      size: manifestFile.size,
    },
  };

  return finish({ ok: true, loaded });
}

export async function readVerifiedSkillFile(loaded: LoadedSkillDir, canonicalUri: string) {
  const file = loaded.files.get(canonicalUri);

  if (!file) {
    if (loaded.dirs.has(canonicalUri)) {
      throw new ResourceNotFoundError(
        canonicalUri,
        `${canonicalUri} is a directory; use resources/directory/read`,
      );
    }

    return undefined;
  }

  const resolved = await realpath(file.absPath).catch(() => null);

  const permitted =
    resolved !== null &&
    (isInsideDir(loaded.dir, resolved) ||
      loaded.allowedSymlinkDirs.some((tree) => isInsideDir(tree, resolved)));

  if (!resolved || !permitted) {
    throw new ProtocolError(ProtocolErrorCode.InternalError, `${canonicalUri} could not be read`);
  }

  let raw: Buffer;

  try {
    raw = await readFile(resolved);
  } catch {
    throw new ProtocolError(ProtocolErrorCode.InternalError, `${canonicalUri} could not be read`);
  }

  const bytes = new Uint8Array(raw.buffer, raw.byteOffset, raw.byteLength);

  if (bytes.byteLength !== file.size || sha256Hex(bytes) !== file.digest) {
    throw new ProtocolError(
      ProtocolErrorCode.InternalError,
      `${canonicalUri} changed since its skill manifest was loaded`,
    );
  }

  const text = decodeUtf8Lossless(bytes);

  return text === undefined
    ? { bytes, mimeType: file.mimeType }
    : { text, mimeType: file.mimeType };
}
