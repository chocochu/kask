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

function extractArgText(arg: CommandArgument) {
  return arg.type === "Word" ? arg.value : arg.text;
}

function mapSubcommandToKask(sub: string, args: string[]) {
  const out: string[] = ["kask"];

  switch (sub) {
    case "add": {
      out.push("add");

      let sawGlobal = false;

      for (let i = 0; i < args.length; i++) {
        const arg = args[i];

        if (arg === "-y" || arg === "--yes") {
          continue;
        }

        if (arg === "-g" || arg === "--global") {
          sawGlobal = true;

          continue;
        }

        if (arg === "-a" || arg === "--agent") {
          const nextArg = args[i + 1];

          if (nextArg !== undefined && !nextArg.startsWith("-")) i++;

          continue;
        }

        if (arg === "--skill" || arg === "-s") {
          out.push("-s");

          const nextArg = args[i + 1];

          if (nextArg !== undefined) {
            i++;

            out.push(nextArg);
          }

          continue;
        }

        if (arg === "--all") {
          out.push("--all");

          continue;
        }

        if (arg === "--copy") {
          out.push("--copy");

          continue;
        }

        if (arg !== undefined) {
          out.push(arg);
        }
      }

      if (sawGlobal) {
        out.push("--use", "-g");
      }

      return formatShellCommand(out);
    }

    case "install":
    case "i":
      return "kask install --frozen";

    case "list":
    case "ls":
      return args.includes("-g") || args.includes("--global") ? "kask status -g" : "kask list";

    case "find":
    case "search":
      return formatShellCommand(["kask", "search", ...args]);

    case "check":
      return formatShellCommand(["kask", "outdated", ...args]);

    case "update":
      return formatShellCommand(["kask", "update", "--diff", ...args]);

    case "remove":
    case "rm": {
      const cleaned = args.filter((a) => a !== "-y" && a !== "--yes");

      return formatShellCommand(["kask", "unuse", ...cleaned]);
    }

    default:
      return formatShellCommand(["kask", ...[sub, ...args].filter(Boolean)]);
  }
}

const DIRECT_SKILLS_SUBCOMMANDS = new Set([
  "add",
  "install",
  "i",
  "update",
  "remove",
  "rm",
  "find",
  "list",
  "ls",
  "check",
  "init",
]);

function matchLegacyCommandNode(cmd: Command) {
  if (hasBypassAssignment(cmd)) {
    return { kind: "bypassed" as const };
  }

  if (!cmd.name) {
    return { kind: "none" as const };
  }

  const head = cmd.name.value;
  const args = cmd.args.map(extractArgText);
  let subIdx = -1;

  if (head === "npx" || head === "pnpx" || head === "bunx") {
    let scan = 0;

    while (args[scan]?.startsWith("-")) {
      scan++;
    }

    const pkg = args[scan];

    if (pkg && (pkg === "skills" || pkg.startsWith("skills@"))) {
      subIdx = scan + 1;
    }
  } else if (head === "skills") {
    const next = args[0];

    if (next && DIRECT_SKILLS_SUBCOMMANDS.has(next)) {
      subIdx = 0;
    }
  }

  if (subIdx === -1) {
    return { kind: "none" as const };
  }

  const rest = args.slice(subIdx);
  const sub = rest[0] ?? "";
  const restArgs = rest.slice(1);

  return { kind: "matched" as const, translated: mapSubcommandToKask(sub, restArgs) };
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

  const state: { sawBypass: boolean; translatedMatch: string | null } = {
    sawBypass: false,
    translatedMatch: null,
  };

  const visit = (node: SyntaxNode) => {
    if (state.translatedMatch !== null) return;

    if (node.type === "Command") {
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

  const toolInput =
    payload.tool_input && typeof payload.tool_input === "object"
      ? (payload.tool_input as Record<string, unknown>)
      : payload.input && typeof payload.input === "object"
        ? (payload.input as Record<string, unknown>)
        : payload.args && typeof payload.args === "object"
          ? (payload.args as Record<string, unknown>)
          : null;

  if (toolInput) {
    if (typeof toolInput.command === "string") {
      return { command: toolInput.command, detectedAgent: resolvedAgent };
    }

    if (typeof toolInput.cmd === "string") {
      return { command: toolInput.cmd, detectedAgent: resolvedAgent };
    }
  }

  return { command: null, detectedAgent: resolvedAgent };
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
      } as Record<string, unknown>;

    case "cursor":
      return {
        permission: "deny",
        user_message: reason,
        agent_message: reason,
      } as Record<string, unknown>;

    case "codex":
      return {
        decision: "block",
        reason,
        hookSpecificOutput: {
          hookEventName: "PreToolUse",
          permissionDecision: "deny",
          permissionDecisionReason: reason,
        },
      } as Record<string, unknown>;

    case "gemini-cli":
      return {
        decision: "deny",
        reason,
      } as Record<string, unknown>;

    case "opencode":
      return {
        blocked: true,
        suggestedCommand: match.suggestedCommand,
        reason,
      } as Record<string, unknown>;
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
