import { createHash } from "node:crypto";
import { basename } from "node:path";

import { KaskError } from "../../core/errors";
import type { RuntimeEnv } from "../../types";

export const MCP_SKILLS_MODES = ["bundled", "active", "vault", "all"] as const;

export type McpSkillsMode = (typeof MCP_SKILLS_MODES)[number];

const ENCODED_IN_SEGMENT = /[^\w!$&'()*+,.:;=@[\]|~-]/gu;
const BASE64URL_PATTERN = /^[A-Za-z0-9_-]+$/;
const CURSOR_PREFIX = "after:";

const BY_EXTENSION: Record<string, string> = {
  md: "text/markdown",
  markdown: "text/markdown",
  txt: "text/plain",
  json: "application/json",
  yaml: "application/yaml",
  yml: "application/yaml",
  py: "text/x-python",
  sh: "application/x-sh",
  bash: "application/x-sh",
  js: "text/javascript",
  mjs: "text/javascript",
  ts: "text/typescript",
  html: "text/html",
  css: "text/css",
  csv: "text/csv",
  xml: "application/xml",
  svg: "image/svg+xml",
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  gif: "image/gif",
  webp: "image/webp",
  pdf: "application/pdf",
};

export function resolveMcpSkillsMode(cliMode?: string, env: RuntimeEnv = process.env) {
  const envRaw = env.KASK_MCP_SKILLS?.trim();
  const raw = (cliMode ?? (envRaw || undefined) ?? "bundled").trim();

  if ((MCP_SKILLS_MODES as readonly string[]).includes(raw)) {
    return raw as McpSkillsMode;
  }

  throw new KaskError(
    "INVALID_ARGS",
    `Invalid MCP skills mode "${raw}". Expected one of: ${MCP_SKILLS_MODES.join(", ")}.`,
    { details: { mode: raw } },
  );
}

export function encodeSkillPathSegment(segment: string) {
  if (segment === "." || segment === "..") return segment.replaceAll(".", "%2E");

  return segment.replaceAll(ENCODED_IN_SEGMENT, (ch) => encodeURIComponent(ch));
}

export function compareSkillUris(a: string, b: string) {
  return a < b ? -1 : a > b ? 1 : 0;
}

export function canonicalizeSkillUri(raw: string) {
  return URL.parse(raw)?.href;
}

export function formatProjectSlug(canonicalProjectDir: string) {
  const raw = basename(canonicalProjectDir).trim().toLowerCase();
  const safeBase = raw.replace(/[^a-z0-9-]+/g, "-").replace(/^-+|-+$/g, "") || "project";
  const hash = createHash("sha256").update(canonicalProjectDir).digest("hex").slice(0, 8);

  return `${safeBase}-${hash}`;
}

export function formatBundledSkillUri(name: string) {
  return `skill://${encodeURIComponent(name)}/SKILL.md`;
}

export function formatVaultSkillUri(repoKey: string, skillName: string) {
  const segments = [...repoKey.split("/").filter(Boolean), skillName].map(encodeSkillPathSegment);

  return `skill://vault/${segments.join("/")}/SKILL.md`;
}

export function formatActiveSkillUri(projectSlug: string, publicName: string) {
  const segments = [projectSlug, publicName].map(encodeSkillPathSegment);

  return `skill://active/${segments.join("/")}/SKILL.md`;
}

export function skillRootFromUri(skillMdUri: string) {
  return skillMdUri.endsWith("/SKILL.md") ? skillMdUri.slice(0, -"/SKILL.md".length) : skillMdUri;
}

export function encodeSkillCursor(uri: string) {
  return Buffer.from(`${CURSOR_PREFIX}${uri}`, "utf8").toString("base64url");
}

export function decodeSkillCursor(cursor: string) {
  if (!BASE64URL_PATTERN.test(cursor) || cursor.length % 4 === 1) {
    return undefined;
  }

  const bytes = Buffer.from(cursor, "base64url");

  if (bytes.toString("base64url") !== cursor) {
    return undefined;
  }

  let decoded: string;

  try {
    decoded = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(bytes);
  } catch {
    return undefined;
  }

  return decoded.startsWith(CURSOR_PREFIX) ? decoded.slice(CURSOR_PREFIX.length) : undefined;
}

export function mimeTypeForSkillFile(fileName: string) {
  const dot = fileName.lastIndexOf(".");

  if (dot <= 0) return "application/octet-stream";

  const ext = fileName.slice(dot + 1).toLowerCase();

  return Object.hasOwn(BY_EXTENSION, ext) ? BY_EXTENSION[ext]! : "application/octet-stream";
}
