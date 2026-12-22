import { basename, dirname, isAbsolute, relative, sep } from "node:path";

import { padEnd, stringWidth, truncate as formatTruncate } from "@crustjs/format";
import { bold, cyan, dim, green, yellow } from "@crustjs/style";

import { AGENT_CAPABILITIES } from "../agents/capabilities";
import { getHomeDir } from "../core/paths";
import { displayRepo, formatTerminalValue, sanitizeTerminalLine } from "../core/text";
import type { GcResult } from "../project/gc";
import type { useTargets } from "../project/use";
import type { VaultSkillUpdateDiff } from "../vault/maintain";

const NON_TTY_WIDTH = 120;
const MIN_DETAIL_WIDTH = 24;

function terminalWidth() {
  return process.stdout.columns || NON_TTY_WIDTH;
}

function isInside(path: string, root: string) {
  const rel = relative(root, path);

  return !rel.startsWith("..") && !isAbsolute(rel);
}

function truncate(text: string, width: number) {
  return formatTruncate(sanitizeTerminalLine(text), width, { ellipsis: "…" });
}

export function formatRows(
  rows: ReadonlyArray<readonly [label: string, detail: string]>,
  indent = 2,
) {
  const pad = " ".repeat(indent);
  const labelWidth = Math.max(0, ...rows.map(([label]) => stringWidth(label)));
  const detailWidth = Math.max(MIN_DETAIL_WIDTH, terminalWidth() - indent - labelWidth - 2);

  return rows
    .map(([label, detail]) =>
      detail
        ? `${pad}${padEnd(label, labelWidth)}  ${dim(truncate(detail, detailWidth))}`
        : `${pad}${label}`,
    )
    .join("\n");
}

export function homePath(path: string) {
  const home = getHomeDir();

  if (path === home) return "~";

  if (isInside(path, home)) return `~${sep}${relative(home, path)}`;

  return path;
}

export function displayPath(path: string) {
  const cwd = process.cwd();

  if (path !== cwd && isInside(path, cwd)) return relative(cwd, path);

  return homePath(path);
}

export { displayRepo };

function shortDigest(digest: string) {
  return digest.startsWith("sha256:") ? digest.slice(0, 19) : digest.slice(0, 12);
}

export function shortCommit(commit: string) {
  return commit.replace(/^sha256:/, "").slice(0, 7);
}

export function printFileDiff(
  fileDiff: {
    readonly added: ReadonlyArray<string>;
    readonly modified: ReadonlyArray<string>;
    readonly removed: ReadonlyArray<string>;
  },
  writeLine: (line: string) => void,
) {
  for (const f of fileDiff.added) {
    writeLine(`    ${green("+")} ${formatTerminalValue(f)}`);
  }

  for (const f of fileDiff.modified) {
    writeLine(`    ${cyan("~")} ${formatTerminalValue(f)}`);
  }

  for (const f of fileDiff.removed) {
    writeLine(`    ${yellow("-")} ${formatTerminalValue(f)}`);
  }
}

export function printVaultUpdateDiff(
  update: VaultSkillUpdateDiff,
  writeLine: (line: string) => void,
  options?: { prefix?: string; fullRepoKey?: boolean },
) {
  const prefix = options?.prefix ?? "";

  const repoLabel = sanitizeTerminalLine(
    options?.fullRepoKey ? update.repoKey : displayRepo(update.repoKey),
  );

  const skillLabel = sanitizeTerminalLine(update.skillName);
  const label = `${repoLabel}#${skillLabel}`;

  if (update.change === "added") {
    writeLine(
      `${prefix}${green("+ added")} ${bold(label)} ${dim(shortDigest(update.toDigest ?? ""))}`,
    );

    return;
  }

  if (update.change === "removed") {
    writeLine(`${prefix}${yellow("- removed")} ${bold(label)}`);

    return;
  }

  writeLine(
    `${prefix}${cyan("~ updated")} ${bold(label)} ${dim(shortDigest(update.fromDigest ?? ""))} -> ${dim(shortDigest(update.toDigest ?? ""))}`,
  );

  if (update.fileDiff) {
    printFileDiff(update.fileDiff, writeLine);
  }
}

export function agentName(id: string) {
  return AGENT_CAPABILITIES.find((cap) => cap.id === id)?.name ?? id;
}

export function plural(count: number, singular: string, pluralForm = `${singular}s`) {
  return `${count} ${count === 1 ? singular : pluralForm}`;
}

export function formatBytes(bytes: number) {
  const units = ["B", "kB", "MB", "GB"];
  let value = bytes;

  while (value >= 999.95 && units.length > 1) {
    value /= 1000;

    units.shift();
  }

  return `${Number(value.toFixed(1))} ${units[0]}`;
}

export function summarizePruned(result: GcResult) {
  return `${result.prunedTrees.length} tree(s), ${result.prunedProjections.length} projection(s), and ${result.prunedTempDirs.length} abandoned temp folder(s)`;
}

export function formatPrunedEntries(result: GcResult) {
  const describe = (kind: string) => (digest: string) => {
    const name = formatTerminalValue(result.prunedNames[digest] ?? "(unnamed)");

    return [name, `${kind} ${digest.slice(0, 19)}`] as const;
  };

  const storeEntries = [
    ...result.prunedTrees.map(describe("tree")),
    ...result.prunedProjections.map(describe("projection")),
  ].sort((a, b) => a[0].localeCompare(b[0]));

  return formatRows([
    ...storeEntries,
    ...result.prunedTempDirs.map(
      (dir) => [formatTerminalValue(basename(dir)), "abandoned temp folder"] as const,
    ),
  ]);
}

export function formatDanglingLinksHint(links: GcResult["danglingAgentLinks"]) {
  const total = links.reduce((sum, { count }) => sum + count, 0);

  return [
    `${yellow(plural(total, "broken skill link"))} in agent folders:`,
    formatRows(
      links.map(({ dir, count }) => [formatTerminalValue(homePath(dir)), String(count)] as const),
    ),
    `Run ${cyan("kask migrate --clean-links")} to remove ${total === 1 ? "it" : "them"}.`,
  ].join("\n");
}

export function printActivation(
  result: Awaited<ReturnType<typeof useTargets>>,
  writeLine: (line: string) => void,
) {
  const triggers = result.agentNotes.flatMap((note) => note.triggers);
  const pickerCounts = Map.groupBy(triggers, (t) => t.picker);

  const mainPicker = [...pickerCounts].sort((a, b) => b[1].length - a[1].length)[0]?.[0];

  const dirs = new Set(result.activated.map((item) => dirname(item.path)));
  const [onlyDir] = dirs;

  const location = formatTerminalValue(
    dirs.size === 1 && onlyDir
      ? displayPath(onlyDir)
      : result.global
        ? "~/.agents/skills"
        : displayPath(result.scopeRoot),
  );

  const packs = result.activated.filter((item) => item.mode === "router").length;
  const skills = result.activated.length - packs;

  const counts = [
    skills > 0 ? plural(skills, "skill") : "",
    packs > 0 ? plural(packs, "router pack") : "",
  ].filter(Boolean);

  writeLine(`${green("Activated")} ${counts.join(" and ")} in ${bold(location)}`);

  writeLine(
    formatRows(
      result.activated.map((item) => {
        const publicName = sanitizeTerminalLine(item.publicName);
        const promotedMembers = item.promotedMembers?.map(sanitizeTerminalLine);

        const details = [
          item.mode === "router" ? "router pack" : item.mode === "manual" ? "manual only" : "",
          item.delivery === "copy" ? "copied" : "",
          mainPicker ? `${mainPicker}${publicName}` : "",
          promotedMembers?.length ? `promotes ${promotedMembers.join(", ")}` : "",
        ].filter(Boolean);

        return [cyan(publicName), details.join(" · ")];
      }),
    ),
  );

  const footer = [
    result.adapters.length > 0
      ? `Also linked for ${result.adapters.map(agentName).join(", ")}.`
      : "",
    ...[...pickerCounts]
      .filter(([picker]) => picker !== mainPicker)
      .map(
        ([picker, items]) =>
          `${[...new Set(items.map((t) => agentName(t.agent)))].join(", ")}: use ${picker} instead of ${mainPicker}.`,
      ),
  ].filter(Boolean);

  if (footer.length > 0) writeLine(dim(footer.join(" ")));

  for (const line of new Set(result.agentNotes.flatMap((note) => note.notes))) {
    writeLine(dim(line));
  }
}
