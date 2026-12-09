import {
  forEachChild,
  parse as parseBash,
  type Command,
  type CommandArgument,
  type SyntaxNode,
} from "unbash";
import type { RuntimeEnv } from "./types";

export type HookAgent = "claude-code" | "cursor" | "codex" | "gemini-cli" | "opencode";

export interface RerouteMatch {
  matched: boolean;
  bypassed: boolean;
  originalCommand: string;
  suggestedCommand?: string;
  reason?: string;
}

const RUNNER_FLAG_WITH_VALUE = new Set(["-p", "--package", "-c", "--call", "--prefix", "--cwd"]);

const MAPPED_SKILLS_SUBCOMMANDS = new Set(
  "add install i update remove rm find search list ls check".split(" "),
);

function quoteShellToken(tok: string) {
  if (/^[A-Za-z0-9_./:@#=-]+$/.test(tok)) return tok;

  return `'${tok.replaceAll("'", "'\\''")}'`;
}

function formatShellCommand(tokens: ReadonlyArray<string>) {
  return tokens.map(quoteShellToken).join(" ");
}

function hasBypassAssignment(cmd: Command) {
  return cmd.prefix.some(
    (item) =>
      item.type === "Assignment" &&
      item.name === "KASK_BYPASS" &&
      item.value.type === "Word" &&
      item.value.value === "1",
  );
}

function isExportBypassCommand(cmd: Command) {
  if (cmd.name?.value !== "export") return false;

  return cmd.args.some((arg) => extractArgText(arg) === "KASK_BYPASS=1");
}

function extractArgText(arg: CommandArgument) {
  return arg.type === "Word" ? arg.value : arg.text;
}

function looksLikeAgentIdToken(token: string) {
  return /^[a-z0-9][a-z0-9-]*$/i.test(token);
}

function advancePastAgentValues(args: ReadonlyArray<string>, startIndex: number) {
  let idx = startIndex;

  while (idx + 1 < args.length) {
    const nextArg = args[idx + 1];

    if (!nextArg || nextArg.startsWith("-") || !looksLikeAgentIdToken(nextArg)) break;

    idx++;
  }

  return idx;
}

function translateAddArgs(args: ReadonlyArray<string>) {
  const out: string[] = ["kask", "add"];
  let sawGlobal = false;
  let sawCopy = false;
  let sawUse = false;

  for (let i = 0; i < args.length; i++) {
    const arg = args[i];

    if (arg === undefined || arg === "-y" || arg === "--yes") continue;

    if (arg === "-g" || arg === "--global") {
      sawGlobal = true;
    } else if (arg === "--use" || arg === "-u") {
      sawUse = true;
    } else if (arg === "-a" || arg === "--agent") {
      i = advancePastAgentValues(args, i);
    } else if (arg === "--skill" || arg === "-s") {
      out.push("-s");

      if (args[i + 1] !== undefined) {
        i++;

        out.push(args[i] ?? "");
      }
    } else if (arg === "--copy") {
      sawCopy = true;
    } else {
      out.push(arg);
    }
  }

  if (sawGlobal) {
    out.push("--use", "-g");
  } else if (sawUse || sawCopy) {
    out.push("--use");
  }

  if (sawCopy) {
    out.push("--copy");
  }

  return formatShellCommand(out);
}

function hasPositionalSourceArg(args: ReadonlyArray<string>) {
  for (let i = 0; i < args.length; i++) {
    const arg = args[i];

    if (!arg) continue;

    if (arg === "-a" || arg === "--agent") {
      i = advancePastAgentValues(args, i);
    } else if (arg === "-s" || arg === "--skill") {
      i++;
    } else if (!arg.startsWith("-")) {
      return true;
    }
  }

  return false;
}

function stripFlags(
  args: ReadonlyArray<string>,
  flagsToDrop: ReadonlySet<string>,
  stripAgent: boolean,
) {
  const cleaned: string[] = [];

  for (let i = 0; i < args.length; i++) {
    const arg = args[i];

    if (arg === undefined || flagsToDrop.has(arg)) continue;

    if (stripAgent && (arg === "-a" || arg === "--agent")) {
      i = advancePastAgentValues(args, i);
    } else {
      cleaned.push(arg);
    }
  }

  return cleaned;
}

function mapSubcommandToKask(sub: string, args: string[]) {
  if (!sub || !MAPPED_SKILLS_SUBCOMMANDS.has(sub)) {
    return null;
  }

  switch (sub) {
    case "add":
      return translateAddArgs(args);

    case "install":
    case "i":
      return hasPositionalSourceArg(args) ? translateAddArgs(args) : "kask install --frozen";

    case "list":
    case "ls":
      return args.includes("-g") || args.includes("--global") ? "kask status -g" : "kask list";

    case "find":
    case "search":
      return formatShellCommand([
        "kask",
        "search",
        ...stripFlags(args, new Set(["-y", "--yes"]), false),
      ]);

    case "check":
      return formatShellCommand([
        "kask",
        "outdated",
        ...stripFlags(args, new Set(["-y", "--yes", "-g", "--global"]), false),
      ]);

    case "update":
      return formatShellCommand([
        "kask",
        "update",
        "--diff",
        ...stripFlags(args, new Set(["-y", "--yes", "-g", "--global"]), false),
      ]);

    case "remove":
    case "rm": {
      const cleaned = stripFlags(args, new Set(["-y", "--yes"]), true);

      return formatShellCommand(["kask", "unuse", ...cleaned]);
    }

    default:
      return null;
  }
}

function extractSkillsInvocation(tokens: ReadonlyArray<string>) {
  let idx = 0;

  while (tokens[idx] === "sudo" || tokens[idx] === "env") {
    idx++;

    while (tokens[idx]?.startsWith("-") || tokens[idx]?.includes("=")) {
      idx++;
    }
  }

  const head = tokens[idx];

  if (!head) return null;

  const rest = tokens.slice(idx + 1);
  let scan = -1;

  if (head === "npx" || head === "pnpx" || head === "bunx") {
    scan = 0;
  } else if (
    (head === "pnpm" && rest[0] === "dlx") ||
    (head === "bun" && rest[0] === "x") ||
    (head === "yarn" && rest[0] === "dlx") ||
    (head === "npm" && rest[0] === "exec")
  ) {
    scan = 1;
  } else if (head === "skills") {
    const sub = rest[0] ?? "";

    return MAPPED_SKILLS_SUBCOMMANDS.has(sub) ? { sub, restArgs: rest.slice(1) } : null;
  } else {
    return null;
  }

  let packageFromFlag: string | null = null;

  while (scan < rest.length) {
    const tok = rest[scan];

    if (!tok) break;

    if (tok === "--") {
      scan++;

      break;
    }

    if (RUNNER_FLAG_WITH_VALUE.has(tok)) {
      const val = rest[scan + 1];

      if ((tok === "-p" || tok === "--package") && val) {
        packageFromFlag = val;
      }

      scan += 2;

      continue;
    }

    if (tok.startsWith("--package=")) {
      packageFromFlag = tok.slice("--package=".length);

      scan++;

      continue;
    }

    if (tok.startsWith("-")) {
      scan++;

      continue;
    }

    break;
  }

  const pkg = rest[scan];

  const isSkillsPkg =
    Boolean(pkg && (pkg === "skills" || pkg.startsWith("skills@"))) ||
    Boolean(
      packageFromFlag &&
      (packageFromFlag === "skills" || packageFromFlag.startsWith("skills@")) &&
      pkg === "skills",
    );

  if (isSkillsPkg) {
    return { sub: rest[scan + 1] ?? "", restArgs: rest.slice(scan + 2) };
  }

  return null;
}

function matchLegacyCommandNode(cmd: Command) {
  if (hasBypassAssignment(cmd) || isExportBypassCommand(cmd)) {
    return { kind: "bypassed" as const };
  }

  if (!cmd.name) {
    return { kind: "none" as const };
  }

  const tokens = [cmd.name.value, ...cmd.args.map(extractArgText)];
  const invocation = extractSkillsInvocation(tokens);

  if (!invocation) {
    return { kind: "none" as const };
  }

  const translated = mapSubcommandToKask(invocation.sub, invocation.restArgs);

  if (!translated) {
    return { kind: "none" as const };
  }

  return { kind: "matched" as const, translated };
}

export function translateLegacySkillsCommand(command: string, env: RuntimeEnv = process.env) {
  const trimmed = command.trim();

  if (!trimmed) {
    return { matched: false, bypassed: false, originalCommand: command } satisfies RerouteMatch;
  }

  if (env.KASK_BYPASS === "1") {
    return { matched: false, bypassed: true, originalCommand: command } satisfies RerouteMatch;
  }

  const ast = parseBash(trimmed);

  const state: { sawBypass: boolean; exportedBypass: boolean; translatedMatch: string | null } = {
    sawBypass: false,
    exportedBypass: false,
    translatedMatch: null,
  };

  const visit = (node: SyntaxNode) => {
    if (state.translatedMatch !== null || state.exportedBypass) return;

    if (node.type === "Command") {
      if (isExportBypassCommand(node)) {
        state.sawBypass = true;
        state.exportedBypass = true;

        return;
      }

      const res = matchLegacyCommandNode(node);

      if (res.kind === "bypassed") {
        state.sawBypass = true;
      } else if (res.kind === "matched") {
        state.translatedMatch = res.translated;

        return;
      }
    }

    forEachChild(node, visit);
  };

  visit(ast);

  if (state.translatedMatch !== null) {
    return {
      matched: true,
      bypassed: false,
      originalCommand: command,
      suggestedCommand: state.translatedMatch,
      reason: `Legacy skills CLI command detected. Use \`${state.translatedMatch}\` instead (or prefix with KASK_BYPASS=1 to bypass).`,
    } satisfies RerouteMatch;
  }

  return {
    matched: false,
    bypassed: state.sawBypass,
    originalCommand: command,
  } satisfies RerouteMatch;
}

export function extractCommandFromHookPayload(payload: Record<string, unknown>, agent?: HookAgent) {
  const hookEvent = typeof payload.hook_event_name === "string" ? payload.hook_event_name : "";

  const resolvedAgent: HookAgent =
    agent ??
    (hookEvent === "beforeShellExecution"
      ? "cursor"
      : hookEvent === "BeforeTool"
        ? "gemini-cli"
        : "claude-code");

  if (typeof payload.command === "string") {
    return { command: payload.command, detectedAgent: resolvedAgent };
  }

  const toolInput = [payload.tool_input, payload.input, payload.args].find(
    (v): v is Record<string, unknown> => Boolean(v && typeof v === "object"),
  );

  const nestedCommand =
    typeof toolInput?.command === "string"
      ? toolInput.command
      : typeof toolInput?.cmd === "string"
        ? toolInput.cmd
        : null;

  return { command: nestedCommand, detectedAgent: resolvedAgent };
}

export function formatHookResponse(match: RerouteMatch, agent: HookAgent) {
  if (!match.matched) {
    return (agent === "cursor" ? { permission: "ask" } : {}) as Record<string, unknown>;
  }

  const reason =
    match.reason ??
    `Use \`${match.suggestedCommand}\` instead of legacy skills CLI (set KASK_BYPASS=1 to bypass).`;

  switch (agent) {
    case "claude-code":
      return {
        hookSpecificOutput: {
          hookEventName: "PreToolUse",
          permissionDecision: "deny",
          permissionDecisionReason: reason,
        },
      };

    case "cursor":
      return { permission: "deny", user_message: reason, agent_message: reason };

    case "codex":
      return {
        decision: "block",
        reason,
        hookSpecificOutput: {
          hookEventName: "PreToolUse",
          permissionDecision: "deny",
          permissionDecisionReason: reason,
        },
      };

    case "gemini-cli":
      return { decision: "deny", reason };

    case "opencode":
      return { blocked: true, suggestedCommand: match.suggestedCommand, reason };
  }
}

export function evaluateHookPayload(
  rawStdin: string,
  options?: { agent?: HookAgent | undefined; env?: RuntimeEnv | undefined },
) {
  const env = options?.env ?? process.env;
  let payload: Record<string, unknown> = {};

  if (rawStdin.trim() !== "") {
    try {
      const parsed = JSON.parse(rawStdin);

      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
        payload = parsed as Record<string, unknown>;
      }
    } catch {
      payload = { command: rawStdin.trim() };
    }
  }

  const { command, detectedAgent } = extractCommandFromHookPayload(payload, options?.agent);

  const match = command
    ? translateLegacySkillsCommand(command, env)
    : { matched: false, bypassed: false, originalCommand: "" };

  const response = formatHookResponse(match, detectedAgent);

  return { match, agent: detectedAgent, response };
}
