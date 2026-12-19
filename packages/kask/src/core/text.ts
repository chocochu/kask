import { stripVTControlCharacters } from "node:util";

export function trimStartChar(value: string, char: string) {
  let i = 0;

  while (i < value.length && value[i] === char) i += 1;

  return i === 0 ? value : value.slice(i);
}

export function trimEndChars(value: string, chars: string) {
  let end = value.length;

  while (end > 0 && chars.includes(value[end - 1] ?? "")) end -= 1;

  return end === value.length ? value : value.slice(0, end);
}

export const trimEndChar = (value: string, char: string) => trimEndChars(value, char);

export const trimChar = (value: string, char: string) =>
  trimEndChars(trimStartChar(value, char), char);

const isCtrl = (c: number) => c <= 0x1f || c === 0x7f || (c >= 0x80 && c <= 0x9f);

const esc = (c: number) =>
  c === 0x09
    ? "\\t"
    : c === 0x0a
      ? "\\n"
      : c === 0x0d
        ? "\\r"
        : c <= 0xff
          ? `\\x${c.toString(16).padStart(2, "0")}`
          : `\\u${c.toString(16).padStart(4, "0")}`;

function mapCodes(value: string, fn: (code: number) => string | null) {
  let out = "";
  let start = 0;

  for (let i = 0; i < value.length; i += 1) {
    const repl = fn(value.charCodeAt(i));

    if (repl !== null) {
      if (i > start) out += value.slice(start, i);

      out += repl;

      start = i + 1;
    }
  }

  return start === 0 ? value : start < value.length ? out + value.slice(start) : out;
}

export const sanitizeTerminalText = (v: string) =>
  mapCodes(stripVTControlCharacters(v), (c) => (isCtrl(c) && c !== 0x09 && c !== 0x0a ? "" : null));

export const formatTerminalValue = (v: string) =>
  mapCodes(v, (c) => (isCtrl(c) || c === 0x2028 || c === 0x2029 ? esc(c) : null));

export const formatTerminalIdentifier = (v: string) =>
  mapCodes(v, (c) =>
    c === 0x5c ? "\\\\" : isCtrl(c) || c === 0x2028 || c === 0x2029 ? esc(c) : null,
  );

export const sanitizeTerminalLine = (v: string) =>
  sanitizeTerminalText(v).replace(/\s+/g, " ").trim();

export function displayRepo(repoKey: string) {
  return repoKey.startsWith("github.com/") ? repoKey.slice("github.com/".length) : repoKey;
}

const URL_TOKEN_RE = /\b(?:https?|ssh):\/\/[^\s"'<>]+/gi;

function redactUrl(raw: string) {
  const parsed = URL.parse(raw);

  if (!parsed) return raw;

  return `${parsed.protocol}//${parsed.host}${parsed.pathname === "/" ? "" : parsed.pathname}`;
}

export const sanitizeProgressText = (text: string) =>
  formatTerminalValue(text.replace(URL_TOKEN_RE, redactUrl));

export function sanitizeProgressTarget(raw: string) {
  const trimmed = raw.trim();
  const parsed = URL.parse(trimmed);

  if (
    parsed &&
    (parsed.protocol === "http:" || parsed.protocol === "https:" || parsed.protocol === "ssh:")
  ) {
    const cleanPath = parsed.pathname.replace(/^\/+|\/+$/g, "").replace(/\.git$/i, "");

    return cleanPath ? displayRepo(`${parsed.host}/${cleanPath}`) : parsed.host;
  }

  const scpMatch = /^(?:[^@\s/]+@)([^:\s/]+):(.+)$/.exec(trimmed);

  if (scpMatch?.[1] && scpMatch[2]) {
    const cleanPath = scpMatch[2].replace(/^\/+|\/+$/g, "").replace(/\.git$/i, "");

    return displayRepo(`${scpMatch[1]}/${cleanPath}`);
  }

  return displayRepo(trimmed);
}
