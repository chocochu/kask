import { createHash } from "node:crypto";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { z } from "zod";
import { computeTreeDigest } from "../core/digest";
import { KaskError } from "../core/errors";
import { isValidSpecSkillName } from "../core/spec";
import { putTree } from "../core/store";
import { extractSkillArchive, MAX_UNPACKED_BYTES, sniffArchiveFormat } from "./archive";
import type { RuntimeEnv, VaultRepoRecord } from "../types";

const DISCOVERY_SCHEMA_V2 = "https://schemas.agentskills.io/discovery/0.2.0/schema.json";
export const WELL_KNOWN_COMMIT = "well-known";

const LEGACY_VERSION = "0.1.0";
const CURRENT_VERSION = "0.2.0";
const INDEX_PATHS = ["/.well-known/agent-skills/index.json", "/.well-known/skills/index.json"];
const MAX_INDEX_BYTES = 5 * 1024 * 1024;
const MAX_ARTIFACT_BYTES = 50 * 1024 * 1024;
const FETCH_TIMEOUT_MS = 60_000;
const SHA256_RE = /^sha256:[0-9a-f]{64}$/;

export interface WellKnownEntry {
  name: string;
  description: string;
  url: string;
  type?: "skill-md" | "archive";
  digest?: string;
  files?: string[];
}

const IndexSchema = z.object({
  $schema: z.string().optional(),
  skills: z.array(z.unknown()),
});

const CurrentEntrySchema = z.object({
  name: z.string(),
  type: z.string(),
  description: z.string(),
  url: z.string().min(1),
  digest: z.string().regex(SHA256_RE, "must be sha256:<64 lowercase hex>"),
});

const LegacyEntrySchema = z.object({
  name: z.string(),
  description: z.string(),
  files: z.array(z.string()).min(1).max(10_000),
});

function errorMessage(err: unknown) {
  return err instanceof Error ? err.message : String(err);
}

function isHttpUrl(url: URL) {
  return url.protocol === "https:" || url.protocol === "http:";
}

async function fetchBytes(url: string, maxBytes: number) {
  let res: Response;

  try {
    res = await fetch(url, { redirect: "follow", signal: AbortSignal.timeout(FETCH_TIMEOUT_MS) });
  } catch (err) {
    throw new KaskError("FETCH_FAILED", `Could not fetch "${url}": ${errorMessage(err)}`, {
      cause: err,
      details: { url },
    });
  }

  if (!res.ok) {
    await res.body?.cancel();

    throw new KaskError("FETCH_FAILED", `GET ${url} returned HTTP ${res.status}.`, {
      details: { url, status: res.status },
    });
  }

  const bytes = res.body ? await readLimited(res.body, url, maxBytes) : new Uint8Array();

  return { bytes, url: res.url || url };
}

async function readLimited(body: ReadableStream<Uint8Array>, url: string, maxBytes: number) {
  const reader = body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;

  try {
    let next = await reader.read();

    while (!next.done) {
      total += next.value.byteLength;

      if (total > maxBytes) {
        await reader.cancel();

        throw new KaskError("FETCH_FAILED", `"${url}" is larger than ${maxBytes} bytes.`, {
          details: { url, maxBytes },
        });
      }

      chunks.push(next.value);

      next = await reader.read();
    }
  } catch (err) {
    if (err instanceof KaskError) throw err;

    throw new KaskError("FETCH_FAILED", `Could not read "${url}": ${errorMessage(err)}`, {
      cause: err,
      details: { url },
    });
  }

  return new Uint8Array(Buffer.concat(chunks));
}

function isSafeRelativeFile(path: string) {
  return (
    path.length > 0 &&
    !path.startsWith("/") &&
    !/^[a-zA-Z]:/.test(path) &&
    !path.includes("\\") &&
    !path.includes("\0") &&
    path.split("/").every((s) => s !== "" && s !== "." && s !== "..")
  );
}

const KNOWN_TYPES = new Set(["skill-md", "archive"]);

function parseCurrentEntry(raw: unknown, indexUrl: string) {
  const type = z.object({ type: z.string() }).safeParse(raw).data?.type;

  if (type !== undefined && !KNOWN_TYPES.has(type)) {
    return { error: [`unrecognized type "${type}"`] };
  }

  const parsed = CurrentEntrySchema.safeParse(raw);

  if (!parsed.success) {
    return { error: parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`) };
  }

  const { name, description, url, digest } = parsed.data;

  const resolved = URL.parse(url, indexUrl);

  if (!resolved || !isHttpUrl(resolved)) {
    return { error: [`url "${url}" is not an http(s) URL`] };
  }

  return {
    entry: {
      name,
      description,
      url: resolved.href,
      type: parsed.data.type === "archive" ? "archive" : "skill-md",
      digest,
    } satisfies WellKnownEntry,
  };
}

function parseLegacyEntry(raw: unknown, indexUrl: string) {
  const parsed = LegacyEntrySchema.safeParse(raw);

  if (!parsed.success) {
    return { error: parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`) };
  }

  const { name, description, files } = parsed.data;
  const unsafe = files.filter((f) => !isSafeRelativeFile(f));

  if (unsafe.length > 0) {
    return { error: [`unsafe file paths: ${unsafe.join(", ")}`] };
  }

  if (!files.includes("SKILL.md")) {
    return { error: ["files does not include SKILL.md"] };
  }

  const url = new URL(`${encodeURIComponent(name)}/`, indexUrl).href;

  return { entry: { name, description, url, files } satisfies WellKnownEntry };
}

function parseIndex(bytes: Uint8Array, indexUrl: string) {
  let json: unknown;

  try {
    json = JSON.parse(new TextDecoder().decode(bytes));
  } catch (err) {
    throw new KaskError("INVALID_SCHEMA", `${indexUrl} is not valid JSON: ${errorMessage(err)}`, {
      cause: err,
      details: { indexUrl, reason: "not-json" },
    });
  }

  const index = IndexSchema.safeParse(json);

  if (!index.success) {
    throw new KaskError("INVALID_SCHEMA", `${indexUrl} is missing a "skills" array.`);
  }

  const schema = index.data.$schema;

  if (schema !== undefined && schema !== DISCOVERY_SCHEMA_V2) {
    throw new KaskError(
      "INVALID_SCHEMA",
      `${indexUrl} uses unrecognized discovery $schema "${schema}"; kask supports ${DISCOVERY_SCHEMA_V2}.`,
      { details: { indexUrl, schema } },
    );
  }

  const version = schema === undefined ? LEGACY_VERSION : CURRENT_VERSION;
  const warnings: string[] = [];
  const entries: WellKnownEntry[] = [];
  const seen = new Set<string>();

  if (version === LEGACY_VERSION) {
    warnings.push(
      `${indexUrl} uses the legacy v${LEGACY_VERSION} discovery format, which has no digests; kask pins its skills by tree digest.`,
    );
  }

  for (const [i, raw] of index.data.skills.entries()) {
    const result =
      version === LEGACY_VERSION
        ? parseLegacyEntry(raw, indexUrl)
        : parseCurrentEntry(raw, indexUrl);

    const rawName = z.object({ name: z.string() }).safeParse(raw).data?.name;
    const label = rawName === undefined ? `skills[${i}]` : `"${rawName}"`;

    if (result.error) {
      warnings.push(`Skipped ${label} in ${indexUrl}: ${result.error.join("; ")}.`);

      continue;
    }

    const { entry } = result;

    if (!isValidSpecSkillName(entry.name)) {
      warnings.push(`Skipped ${label} in ${indexUrl}: invalid skill name "${entry.name}".`);

      continue;
    }

    if (seen.has(entry.name)) {
      warnings.push(`Skipped ${label} in ${indexUrl}: duplicate skill name "${entry.name}".`);

      continue;
    }

    seen.add(entry.name);

    entries.push(entry);
  }

  return { indexUrl, version, entries, warnings };
}

const MISSING_INDEX_STATUSES = new Set([403, 404, 410]);

function isMissingIndex(err: unknown) {
  return (
    err instanceof KaskError &&
    (MISSING_INDEX_STATUSES.has(Number(err.details?.["status"])) ||
      err.details?.["reason"] === "not-json")
  );
}

export async function loadWellKnownIndex(origin: string) {
  const misses: string[] = [];

  for (const path of INDEX_PATHS) {
    try {
      const fetched = await fetchBytes(`${origin}${path}`, MAX_INDEX_BYTES);

      const index = parseIndex(fetched.bytes, fetched.url);

      if (origin.startsWith("http:")) {
        index.warnings.push(
          `${index.indexUrl} is served over plain HTTP, so its digests cannot detect tampering in transit.`,
        );
      }

      return index;
    } catch (err) {
      if (!isMissingIndex(err)) throw err;

      misses.push(errorMessage(err));
    }
  }

  throw new KaskError(
    "NOT_FOUND",
    `No Agent Skills discovery index found at ${origin}${INDEX_PATHS[0]} (${misses.join(" ")}).`,
    { details: { origin } },
  );
}

export async function materializeWellKnownSkill(entry: WellKnownEntry, destDir: string) {
  await mkdir(destDir, { recursive: true });

  if (entry.digest) {
    const { bytes } = await fetchBytes(entry.url, MAX_ARTIFACT_BYTES);

    const actual = `sha256:${createHash("sha256").update(bytes).digest("hex")}`;

    if (actual !== entry.digest) {
      throw new KaskError(
        "DIGEST_MISMATCH",
        `Artifact for "${entry.name}" at ${entry.url} has digest ${actual}, but the index publishes ${entry.digest}.`,
        { details: { url: entry.url, expected: entry.digest, actual } },
      );
    }

    const isArchive = entry.type ? entry.type === "archive" : sniffArchiveFormat(bytes) !== null;

    if (isArchive) {
      await extractSkillArchive(bytes, destDir);
    } else {
      await writeFile(join(destDir, "SKILL.md"), bytes);
    }

    return entry.digest;
  }

  let total = 0;

  for (const file of entry.files ?? []) {
    const fileUrl = new URL(file.split("/").map(encodeURIComponent).join("/"), entry.url);
    const budget = Math.min(MAX_ARTIFACT_BYTES, MAX_UNPACKED_BYTES - total);

    if (fileUrl.origin !== new URL(entry.url).origin) {
      throw new KaskError("SECURITY_VIOLATION", `Legacy skill file "${file}" leaves ${entry.url}.`);
    }

    const { bytes } = await fetchBytes(fileUrl.href, budget);

    total += bytes.byteLength;

    const target = join(destDir, ...file.split("/"));

    await mkdir(dirname(target), { recursive: true });

    await writeFile(target, bytes);
  }

  return computeTreeDigest(destDir);
}

export function parseWellKnownOrigin(locator: string) {
  const url = URL.parse(locator);

  if (!url || !isHttpUrl(url) || url.origin !== locator) {
    throw new KaskError(
      "SECURITY_VIOLATION",
      `Invalid well-known source locator "${locator}": expected an http(s) origin.`,
      { details: { locator } },
    );
  }

  return url;
}

export function isLegacySourcePath(sourcePath: string) {
  return sourcePath.endsWith("/");
}

async function resolvePinnedEntry(source: {
  locator: string;
  commitSha: string;
  sourcePath: string;
}) {
  if (!isLegacySourcePath(source.sourcePath)) {
    const url = URL.parse(source.sourcePath);

    if (!url || !isHttpUrl(url) || !SHA256_RE.test(source.commitSha)) {
      throw new KaskError(
        "SECURITY_VIOLATION",
        `Invalid pinned well-known artifact "${source.sourcePath}" (${source.commitSha}).`,
        { details: { sourcePath: source.sourcePath, commitSha: source.commitSha } },
      );
    }

    return {
      name: source.sourcePath,
      description: "",
      url: url.href,
      digest: source.commitSha,
    } satisfies WellKnownEntry;
  }

  const index = await loadWellKnownIndex(source.locator);

  const entry = index.entries.find((e) => e.url === source.sourcePath);

  if (!entry) {
    throw new KaskError(
      "NOT_FOUND",
      `Pinned skill at ${source.sourcePath} is no longer listed in ${index.indexUrl}.`,
      { details: { sourcePath: source.sourcePath } },
    );
  }

  return entry;
}

export async function fetchPinnedWellKnownTree(
  source: { locator: string; commitSha: string; sourcePath: string },
  expectedDigest: string | undefined,
  env: RuntimeEnv,
  options?: { repair?: boolean },
) {
  parseWellKnownOrigin(source.locator);

  const entry = await resolvePinnedEntry(source);

  const workDir = await mkdtemp(join(tmpdir(), "kask-well-known-"));

  try {
    const skillDir = join(workDir, "skill");

    await materializeWellKnownSkill(entry, skillDir);

    return await putTree(skillDir, env, {
      ...(expectedDigest ? { expectedDigest } : {}),
      ...(options?.repair ? { repair: true } : {}),
    });
  } finally {
    await rm(workDir, { recursive: true, force: true });
  }
}

async function latestLegacyDigests(entries: WellKnownEntry[], names: string[]) {
  const workDir = await mkdtemp(join(tmpdir(), "kask-well-known-"));

  try {
    const digests = new Map<string, string>();

    for (const entry of entries.filter((e) => names.includes(e.name))) {
      digests.set(entry.name, await materializeWellKnownSkill(entry, join(workDir, entry.name)));
    }

    return digests;
  } finally {
    await rm(workDir, { recursive: true, force: true });
  }
}

export async function checkWellKnownUpstream(repoRec: VaultRepoRecord) {
  try {
    const index = await loadWellKnownIndex(parseWellKnownOrigin(repoRec.source).origin);

    const installed = Object.values(repoRec.skills);

    const latest =
      index.version === LEGACY_VERSION
        ? await latestLegacyDigests(
            index.entries,
            installed.map((s) => s.name),
          )
        : new Map(index.entries.map((e) => [e.name, e.digest ?? ""]));

    const excluded = new Set(repoRec.excludedSkills ?? []);

    const unseen =
      repoRec.selection === "all" &&
      index.entries.some((e) => !repoRec.skills[e.name] && !excluded.has(e.name));

    const upToDate =
      !unseen &&
      index.version === repoRec.ref &&
      installed.every((s) => latest.get(s.name) === s.commitSha);

    return {
      latestSha: null as string | null,
      status: upToDate ? ("up-to-date" as const) : ("update-available" as const),
    };
  } catch (err) {
    return {
      latestSha: null as string | null,
      status: "error" as const,
      error: errorMessage(err),
    };
  }
}
