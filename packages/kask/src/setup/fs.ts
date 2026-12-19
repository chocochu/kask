import { lstat, readFile } from "node:fs/promises";
import { join, resolve } from "node:path";

import {
  applyEdits,
  type JSONPath,
  modify,
  parse as parseJsonc,
  type ParseError,
  printParseErrorCode,
} from "jsonc-parser/lib/esm/main.js";

import { writeTextFileAtomic } from "../core/fs";
import { getHomeDir } from "../core/paths";
import type { RuntimeEnv } from "../types";

export interface SetupActionRecord {
  component: "skills" | "mcp" | "hooks" | "shell";
  target: string;
  path: string;
  status: "installed" | "updated" | "up-to-date" | "planned" | "skipped";
  note?: string;
}

export function resolveXdgConfigHome(env: RuntimeEnv) {
  if (env.XDG_CONFIG_HOME && env.XDG_CONFIG_HOME.trim() !== "") {
    return resolve(env.XDG_CONFIG_HOME.trim());
  }

  return join(getHomeDir(env), ".config");
}

export function resolveClaudeConfigDir(env: RuntimeEnv) {
  if (env.CLAUDE_CONFIG_DIR && env.CLAUDE_CONFIG_DIR.trim() !== "") {
    return resolve(env.CLAUDE_CONFIG_DIR.trim());
  }

  return join(getHomeDir(env), ".claude");
}

export function resolveClaudeUserConfigPath(env: RuntimeEnv) {
  if (env.CLAUDE_CONFIG_DIR && env.CLAUDE_CONFIG_DIR.trim() !== "") {
    return join(resolve(env.CLAUDE_CONFIG_DIR.trim()), ".claude.json");
  }

  return join(getHomeDir(env), ".claude.json");
}

export function resolveCodexHome(env: RuntimeEnv) {
  if (env.CODEX_HOME && env.CODEX_HOME.trim() !== "") {
    return resolve(env.CODEX_HOME.trim());
  }

  return join(getHomeDir(env), ".codex");
}

export async function resolveOpenCodeConfigPath(env: RuntimeEnv) {
  const dir = join(resolveXdgConfigHome(env), "opencode");
  const jsoncPath = join(dir, "opencode.jsonc");

  const hasJsonc = await lstat(jsoncPath)
    .then((st) => st.isFile())
    .catch(() => false);

  return hasJsonc ? jsoncPath : join(dir, "opencode.json");
}

export async function readTextFileOrNull(filePath: string) {
  try {
    return await readFile(filePath, "utf8");
  } catch (err) {
    if ((err as NodeJS.ErrnoException)?.code === "ENOENT") {
      return null;
    }

    throw err;
  }
}

export async function readJsoncObjectOrEmpty(filePath: string) {
  let raw: string;

  try {
    raw = await readFile(filePath, "utf8");
  } catch (err) {
    const code = (err as NodeJS.ErrnoException)?.code;

    if (code === "ENOENT") {
      return { raw: "{}\n", data: {} as Record<string, unknown> };
    }

    throw err;
  }

  if (raw.trim() === "") {
    return { raw: "{}\n", data: {} as Record<string, unknown> };
  }

  const errors: ParseError[] = [];
  const parsed: unknown = parseJsonc(raw, errors, { allowTrailingComma: true });

  if (errors.length > 0 && errors[0] !== undefined) {
    const first = errors[0];

    throw new SyntaxError(
      `Invalid JSON/JSONC in "${filePath}" at offset ${first.offset}: ${printParseErrorCode(first.error)}`,
    );
  }

  if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
    return { raw, data: parsed as Record<string, unknown> };
  }

  return { raw: "{}\n", data: {} as Record<string, unknown> };
}

export async function patchJsoncFileAtomic(
  filePath: string,
  baseRaw: string,
  patches: ReadonlyArray<{ path: JSONPath; value: unknown }>,
) {
  let next = baseRaw;

  for (const patch of patches) {
    const edits = modify(next, patch.path, patch.value, {
      formattingOptions: {
        tabSize: 2,
        insertSpaces: true,
        eol: "\n",
      },
    });

    next = applyEdits(next, edits);
  }

  const finalContent = next.endsWith("\n") ? next : `${next}\n`;

  await writeTextFileAtomic(filePath, finalContent);
}

export function upsertFencedBlock(
  existing: string,
  startMarker: string,
  endMarker: string,
  blockBody: string,
) {
  const block = `${startMarker}\n${blockBody.trimEnd()}\n${endMarker}`;
  const startIdx = existing.indexOf(startMarker);
  const endIdx = existing.indexOf(endMarker);

  let next: string;

  if (startIdx !== -1 && endIdx !== -1 && endIdx > startIdx) {
    const before = existing.slice(0, startIdx).replace(/\n+$/, "");

    const after = existing
      .slice(endIdx + endMarker.length)
      .replace(/^\n+/, "")
      .replace(/\n+$/, "");

    const parts = [before, block, after].filter((p) => p.length > 0);

    next = `${parts.join("\n\n")}\n`;
  } else {
    const trimmed = existing.replace(/\n+$/, "");

    next = trimmed.length > 0 ? `${trimmed}\n\n${block}\n` : `${block}\n`;
  }

  return { content: next, changed: next !== existing };
}

export function removeFencedBlock(existing: string, startMarker: string, endMarker: string) {
  const startIdx = existing.indexOf(startMarker);
  const endIdx = startIdx === -1 ? -1 : existing.indexOf(endMarker, startIdx);

  if (endIdx === -1) return null;

  const before = existing.slice(0, startIdx).replace(/\n+$/, "");

  const after = existing
    .slice(endIdx + endMarker.length)
    .replace(/^\n+/, "")
    .replace(/\n+$/, "");

  const parts = [before, after].filter((p) => p.length > 0);

  return parts.length > 0 ? `${parts.join("\n\n")}\n` : "";
}
