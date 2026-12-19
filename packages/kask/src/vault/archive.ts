import { chmod, mkdir, symlink, writeFile } from "node:fs/promises";
import { dirname, join, posix } from "node:path";

import { unzipSync } from "fflate";
import { unpackTar } from "modern-tar";

import { KaskError } from "../core/errors";

export const MAX_UNPACKED_BYTES = 100 * 1024 * 1024;

const MAX_ARCHIVE_ENTRIES = 10_000;
const MAX_LINK_HOPS = 40;
const S_IFMT = 0o170000;
const S_IFLNK = 0o120000;
const S_IFDIR = 0o040000;

type ArchiveFormat = "tar.gz" | "tar" | "zip";

interface ArchiveEntry {
  path: string;
  kind: "file" | "directory" | "symlink";
  data: Uint8Array;
  executable: boolean;
  linkTarget?: string;
}

function startsWithBytes(bytes: Uint8Array, signature: number[], offset = 0) {
  return signature.every((b, i) => bytes[offset + i] === b);
}

export function sniffArchiveFormat(bytes: Uint8Array) {
  if (startsWithBytes(bytes, [0x1f, 0x8b])) return "tar.gz" satisfies ArchiveFormat;

  if (startsWithBytes(bytes, [0x50, 0x4b, 0x03, 0x04])) return "zip" satisfies ArchiveFormat;

  if (startsWithBytes(bytes, [0x75, 0x73, 0x74, 0x61, 0x72], 257)) {
    return "tar" satisfies ArchiveFormat;
  }

  return null;
}

function archiveError(message: string, details?: Record<string, unknown>) {
  return new KaskError(
    "SECURITY_VIOLATION",
    `Unsafe skill archive: ${message}`,
    details ? { details } : {},
  );
}

function normalizeEntryPath(rawName: string) {
  if (rawName.includes("\0") || rawName.includes("\\")) {
    throw archiveError(`invalid entry name "${rawName}".`, { entry: rawName });
  }

  if (rawName.startsWith("/") || /^[a-zA-Z]:/.test(rawName)) {
    throw archiveError(`absolute path "${rawName}" is not allowed.`, { entry: rawName });
  }

  const segments = rawName.split("/").filter((s) => s !== "" && s !== ".");

  if (segments.includes("..")) {
    throw archiveError(`path traversal in "${rawName}" is not allowed.`, { entry: rawName });
  }

  return segments.join("/");
}

function resolveLinkTarget(entries: Map<string, ArchiveEntry>, path: string, target: string) {
  const stack = posix
    .dirname(path)
    .split("/")
    .filter((s) => s !== "" && s !== ".");

  let pending = target.split("/");
  let hops = 0;

  while (pending.length > 0) {
    const [segment = "", ...rest] = pending;

    pending = rest;

    if (segment === "" || segment === ".") continue;

    if (segment === "..") {
      if (stack.length === 0) return null;

      stack.pop();

      continue;
    }

    stack.push(segment);

    const linked = entries.get(stack.join("/"));

    if (linked?.kind === "symlink") {
      hops += 1;

      if (hops > MAX_LINK_HOPS) return null;

      stack.pop();

      pending = [...(linked.linkTarget ?? "").split("/"), ...pending];
    }
  }

  return stack.join("/");
}

function assertContainedLinkTarget(
  entries: Map<string, ArchiveEntry>,
  path: string,
  target: string,
) {
  const malformed =
    target === "" ||
    target.includes("\0") ||
    target.includes("\\") ||
    posix.isAbsolute(target) ||
    /^[a-zA-Z]:/.test(target);

  if (malformed || resolveLinkTarget(entries, path, target) === null) {
    throw archiveError(`symlink "${path}" -> "${target}" escapes the skill directory.`, {
      entry: path,
      target,
    });
  }
}

function createSizeLimiter() {
  let total = 0;

  return new TransformStream<Uint8Array, Uint8Array>({
    transform(chunk, controller) {
      total += chunk.byteLength;

      if (total > MAX_UNPACKED_BYTES) {
        controller.error(
          archiveError(`unpacked size exceeds ${MAX_UNPACKED_BYTES} bytes.`, { total }),
        );

        return;
      }

      controller.enqueue(chunk);
    },
  });
}

async function readTarEntries(bytes: Uint8Array, gzipped: boolean) {
  const raw = new Blob([bytes]).stream();

  const decompressed = gzipped ? raw.pipeThrough(new DecompressionStream("gzip")) : raw;

  const tarEntries = await unpackTar(decompressed.pipeThrough(createSizeLimiter()), {
    strict: true,
  });

  return tarEntries.map((entry) => {
    const { name, type = "file", mode = 0o644, linkname } = entry.header;

    if (type === "directory") {
      return { path: name, kind: "directory", data: new Uint8Array(), executable: false };
    }

    if (type === "symlink") {
      return {
        path: name,
        kind: "symlink",
        data: new Uint8Array(),
        executable: false,
        linkTarget: linkname ?? "",
      };
    }

    if (type !== "file") {
      throw archiveError(`entry "${name}" has unsupported type "${type}".`, { entry: name, type });
    }

    return {
      path: name,
      kind: "file",
      data: entry.data ?? new Uint8Array(),
      executable: (mode & 0o100) !== 0,
    };
  }) satisfies ArchiveEntry[];
}

function readZipEntries(bytes: Uint8Array) {
  const attrsByName = new Map<string, number>();
  let declaredTotal = 0;
  let count = 0;

  const files = unzipSync(bytes, {
    filter(info) {
      count += 1;

      declaredTotal += info.compression === 0 ? info.size : Math.max(info.size, info.originalSize);

      if (count > MAX_ARCHIVE_ENTRIES) {
        throw archiveError(`more than ${MAX_ARCHIVE_ENTRIES} entries.`, { count });
      }

      if (declaredTotal > MAX_UNPACKED_BYTES) {
        throw archiveError(`unpacked size exceeds ${MAX_UNPACKED_BYTES} bytes.`, {
          total: declaredTotal,
        });
      }

      attrsByName.set(info.name, info.attrs ?? 0);

      return true;
    },
  });

  return Object.entries(files).map(([name, data]) => {
    const unixMode = (attrsByName.get(name) ?? 0) >>> 16;
    const fileType = unixMode & S_IFMT;

    if (name.endsWith("/") || fileType === S_IFDIR) {
      return { path: name, kind: "directory", data: new Uint8Array(), executable: false };
    }

    if (fileType === S_IFLNK) {
      return {
        path: name,
        kind: "symlink",
        data: new Uint8Array(),
        executable: false,
        linkTarget: new TextDecoder().decode(data),
      };
    }

    return { path: name, kind: "file", data, executable: (unixMode & 0o100) !== 0 };
  }) satisfies ArchiveEntry[];
}

async function readArchiveEntries(bytes: Uint8Array, format: ArchiveFormat) {
  try {
    if (format === "zip") return readZipEntries(bytes);

    return await readTarEntries(bytes, format === "tar.gz");
  } catch (err) {
    if (err instanceof KaskError) throw err;

    throw new KaskError(
      "SPEC_INVALID",
      `Could not read ${format} skill archive: ${err instanceof Error ? err.message : String(err)}`,
      { cause: err },
    );
  }
}

export async function extractSkillArchive(bytes: Uint8Array, destDir: string) {
  const format = sniffArchiveFormat(bytes);

  if (!format) {
    throw new KaskError("SPEC_INVALID", "Skill archive is not a .tar.gz, .tar, or .zip file.");
  }

  const rawEntries = await readArchiveEntries(bytes, format);

  if (rawEntries.length > MAX_ARCHIVE_ENTRIES) {
    throw archiveError(`more than ${MAX_ARCHIVE_ENTRIES} entries.`, { count: rawEntries.length });
  }

  const entries = new Map<string, ArchiveEntry>();

  for (const raw of rawEntries) {
    const path = normalizeEntryPath(raw.path);

    if (path) entries.set(path, { ...raw, path });
  }

  const symlinkPaths = new Set(
    [...entries.values()].filter((e) => e.kind === "symlink").map((e) => e.path),
  );

  const unpackedTotal = [...entries.values()].reduce((sum, e) => sum + e.data.byteLength, 0);

  if (unpackedTotal > MAX_UNPACKED_BYTES) {
    throw archiveError(`unpacked size exceeds ${MAX_UNPACKED_BYTES} bytes.`, {
      total: unpackedTotal,
    });
  }

  for (const entry of entries.values()) {
    const segments = entry.path.split("/");

    for (let i = 1; i < segments.length; i++) {
      const ancestor = segments.slice(0, i).join("/");

      if (symlinkPaths.has(ancestor)) {
        throw archiveError(`entry "${entry.path}" is nested under symlink "${ancestor}".`, {
          entry: entry.path,
        });
      }

      if (entries.get(ancestor)?.kind === "file") {
        throw archiveError(`entry "${entry.path}" is nested under file "${ancestor}".`, {
          entry: entry.path,
        });
      }
    }

    if (entry.kind === "symlink") {
      assertContainedLinkTarget(entries, entry.path, entry.linkTarget ?? "");
    }
  }

  const skillMd = entries.get("SKILL.md");

  if (skillMd?.kind !== "file") {
    throw new KaskError("SPEC_INVALID", "Skill archive must contain SKILL.md at its root.");
  }

  const ordered = [...entries.values()].sort((a, b) => {
    const rank = (e: ArchiveEntry) => (e.kind === "symlink" ? 1 : 0);

    return rank(a) - rank(b);
  });

  for (const entry of ordered) {
    const target = join(destDir, ...entry.path.split("/"));

    if (entry.kind === "directory") {
      await mkdir(target, { recursive: true });

      continue;
    }

    await mkdir(dirname(target), { recursive: true });

    if (entry.kind === "symlink") {
      await symlink(entry.linkTarget ?? "", target);

      continue;
    }

    await writeFile(target, entry.data);

    if (entry.executable) await chmod(target, 0o755);
  }
}
