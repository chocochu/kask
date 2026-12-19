import { sep } from "node:path";

import { bold, createStyle, cyan, red } from "@crustjs/style";
import { type CommandSnapshot, CrustError, defineExtension, type OutputStream } from "crustjs";
import { isListed } from "crustjs/tooling";

import { KaskError } from "../core/errors";
import { getHomeDir, isFilesystemRoot } from "../core/paths";
import { sanitizeTerminalLine, sanitizeTerminalText } from "../core/text";

export function hasTypedJsonFlag(argv: ReadonlyArray<string>) {
  const end = argv.indexOf("--");

  return (end === -1 ? argv : argv.slice(0, end)).includes("--json");
}

const isJsonErr = (ctx: { flags: object; argv: ReadonlyArray<string> }) =>
  "json" in ctx.flags ? ctx.flags.json === true : hasTypedJsonFlag(ctx.argv);

function isCancellationError(error: unknown) {
  let curr: unknown = error;

  for (let i = 0; i < 8 && curr !== null && typeof curr === "object"; i += 1) {
    if (curr instanceof Error && curr.name === "AbortError") return true;

    curr =
      "name" in curr && curr.name === "SuppressedError" && "suppressed" in curr
        ? curr.suppressed
        : null;
  }

  return false;
}

const messageOf = (error: unknown) =>
  error instanceof Error && error.message ? error.message : String(error);

function editDistance(a: string, b: string) {
  let prev = Array.from({ length: b.length + 1 }, (_, j) => j);

  for (let i = 1; i <= a.length; i += 1) {
    const row = [i];

    for (let j = 1; j <= b.length; j += 1) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;

      row.push(Math.min((prev[j] ?? 0) + 1, (row[j - 1] ?? 0) + 1, (prev[j - 1] ?? 0) + cost));
    }

    prev = row;
  }

  return prev[b.length] ?? Infinity;
}

function closestCommand(input: string, parent: CommandSnapshot) {
  let best: { name: string; distance: number } | undefined;

  for (const [name, node] of Object.entries(parent.subCommands).sort(([a], [b]) =>
    a.localeCompare(b),
  )) {
    if (!isListed(node)) continue;

    const distance = Math.min(
      ...[name, ...(node.meta.aliases ?? [])].map((spelling) =>
        spelling.startsWith(input) ? 0 : editDistance(input, spelling),
      ),
    );

    if (distance <= 2 && (!best || distance < best.distance)) best = { name, distance };
  }

  return input === "" ? undefined : best?.name;
}

function describeError(error: unknown, commandPath: ReadonlyArray<string>) {
  if (error instanceof KaskError) {
    return { message: error.summary, hints: error.hint ? [error.hint] : [] };
  }

  if (error instanceof CrustError && error.is("COMMAND_NOT_FOUND")) {
    const parentPath = error.details.commandPath.join(" ");
    const input = sanitizeTerminalLine(error.details.input);
    const suggestion = closestCommand(error.details.input, error.details.parentCommand);

    return {
      message: `Unknown command "${input}".`,
      hints: [
        suggestion
          ? `Did you mean \`${parentPath} ${suggestion}\`?`
          : `Run \`${parentPath} --help\` to see available commands.`,
      ],
    };
  }

  if (error instanceof CrustError && (error.is("PARSE") || error.is("VALIDATION"))) {
    return {
      message: messageOf(error),
      hints: [`Run \`${commandPath.join(" ")} --help\` for usage.`],
    };
  }

  return { message: messageOf(error), hints: [] };
}

function shortenPaths(text: string) {
  const home = getHomeDir();
  const cwd = process.cwd();

  const relativeToCwd =
    cwd === home || isFilesystemRoot(cwd) ? text : text.replaceAll(`${cwd}${sep}`, "");

  return relativeToCwd.replaceAll(`${home}${sep}`, `~${sep}`).replaceAll(`"${home}"`, '"~"');
}

function renderTerminalError(
  error: unknown,
  commandPath: ReadonlyArray<string>,
  stderr: OutputStream,
) {
  const paint = createStyle({ output: stderr });
  const { message, hints } = describeError(error, commandPath);
  const clean = (text: string) => shortenPaths(sanitizeTerminalText(text));
  const code = (text: string) => text.replace(/`[^`\n]+`/g, (span) => paint(bold)(span));

  return [
    `${paint(red, bold)("Error:")} ${clean(message)}`,
    ...hints.map((hint) => `${paint(cyan)("→")} ${code(clean(hint))}`),
  ].join("\n");
}

function sanitizedUnknownCommand(error: CrustError<"COMMAND_NOT_FOUND">) {
  const sanitized = sanitizeTerminalLine(error.details.input);

  if (sanitized === error.details.input) return undefined;

  const avail = error.details.available;
  const suffix = avail.length > 0 ? `\n\nAvailable commands: ${avail.join(", ")}` : "";

  return `Unknown command "${sanitized}".${suffix}`;
}

export const kaskErrors = defineExtension("kask:errors").factory((ext) =>
  ext.onError((error, ctx) => {
    if (isJsonErr(ctx) || isCancellationError(error)) return;

    if (ctx.stderr.isTTY)
      return () => ctx.stderr(renderTerminalError(error, ctx.commandPath, ctx.stderr));

    if (error instanceof CrustError && error.is("COMMAND_NOT_FOUND")) {
      const text = sanitizedUnknownCommand(error);

      return text === undefined ? undefined : () => ctx.stderr(text);
    }

    return () => ctx.stderr(`Error: ${sanitizeTerminalText(messageOf(error))}`);
  }),
);
