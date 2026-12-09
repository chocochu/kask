import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { isDeepStrictEqual } from "node:util";
import type { JSONPath } from "jsonc-parser/lib/esm/main.js";
import { writeTextFileAtomic } from "../core/fs";
import { getHomeDir } from "../core/paths";
import {
  patchJsoncFileAtomic,
  readJsoncObjectOrEmpty,
  resolveClaudeConfigDir,
  resolveCodexHome,
  resolveXdgConfigHome,
  type SetupActionRecord,
} from "./fs";
import type { DetectedAgent, RuntimeEnv } from "../types";

const CURSOR_SHELL_MATCHER =
  "\\b(npx|pnpx|bunx)(\\s+-\\S+)*\\s+skills(@\\S+)?(\\s|$)|(^|[;&|(\\s])skills\\s+(add|install|i|update|remove|rm|find|list|ls|check|init)([\\s;&|)]|$)";

const CODEX_TRUST_NOTE =
  "Codex runs user hooks only after you trust them: open Codex and approve the kask hook in /hooks.";

function generateOpenCodePluginSource() {
  return `const LEGACY_SKILLS_CLI =
  /^\\s*(?:(?:npx|pnpx|bunx)\\s+(?:-[\\w-]+\\s+)*skills(?:@\\S+)?|skills\\s+(?:add|install|update|remove|find|list|check))\\b/;

function rerouteLegacySkillsCommand(command: unknown) {
  if (typeof command !== "string") return;
  if (process.env.KASK_BYPASS === "1" || /\\bKASK_BYPASS=1\\b/.test(command)) return;
  if (LEGACY_SKILLS_CLI.test(command)) {
    throw new Error(
      "kask-reroute: Legacy skills CLI command intercepted. Use \`kask\` instead (e.g. \`kask add\`, \`kask use\`, \`kask search\`, \`kask update --diff\`), or prefix with KASK_BYPASS=1.",
    );
  }
}

type ToolEvent = { tool: string; input: unknown };
type PluginContext = {
  tool: { hook: (name: "execute.before", fn: (event: ToolEvent) => void) => Promise<unknown> };
};

export default {
  id: "kask.reroute",
  async setup(ctx: PluginContext) {
    await ctx.tool.hook("execute.before", (event) => {
      if (event.tool !== "shell") return;
      rerouteLegacySkillsCommand((event.input as { command?: unknown } | undefined)?.command);
    });
  },
};
`;
}

function hasHookCommand(entries: unknown, commandSubstr: string) {
  if (!Array.isArray(entries)) return false;

  return entries.some((entry) => {
    if (!entry || typeof entry !== "object") return false;

    const rec = entry as Record<string, unknown>;

    if (typeof rec.command === "string" && rec.command.includes(commandSubstr)) return true;

    if (Array.isArray(rec.hooks)) {
      return rec.hooks.some(
        (h) =>
          h &&
          typeof h === "object" &&
          typeof (h as Record<string, unknown>).command === "string" &&
          String((h as Record<string, unknown>).command).includes(commandSubstr),
      );
    }

    return false;
  });
}

async function syncJsoncHookEntry(options: {
  target: string;
  filePath: string;
  eventKey: string;
  entry: Record<string, unknown>;
  ensureVersion?: number;
  note?: string;
  dryRun: boolean;
}) {
  const { raw, data } = await readJsoncObjectOrEmpty(options.filePath);

  const hooks =
    data.hooks && typeof data.hooks === "object" && !Array.isArray(data.hooks)
      ? (data.hooks as Record<string, unknown>)
      : {};

  const existingList = Array.isArray(hooks[options.eventKey])
    ? [...(hooks[options.eventKey] as unknown[])]
    : [];

  const isKaskEntry = (entry: unknown) => hasHookCommand([entry], "kask hook-reroute");
  const kaskEntries = existingList.filter(isKaskEntry);
  const otherEntries = existingList.filter((entry) => !isKaskEntry(entry));

  const record = (status: SetupActionRecord["status"]) =>
    ({
      component: "hooks",
      target: options.target,
      path: options.filePath,
      status,
      ...(options.note ? { note: options.note } : {}),
    }) satisfies SetupActionRecord;

  if (kaskEntries.length === 1 && isDeepStrictEqual(kaskEntries[0], options.entry)) {
    return record("up-to-date");
  }

  if (options.dryRun) {
    return record("planned");
  }

  const patches: Array<{ path: JSONPath; value: unknown }> = [];

  if (options.ensureVersion !== undefined && typeof data.version !== "number") {
    patches.push({ path: ["version"], value: options.ensureVersion });
  }

  patches.push({
    path: ["hooks", options.eventKey],
    value: [...otherEntries, options.entry],
  });

  await patchJsoncFileAtomic(options.filePath, raw, patches);

  return record(kaskEntries.length > 0 ? "updated" : "installed");
}

export async function setupHooks(
  detected: DetectedAgent[],
  options: { dryRun: boolean; env: RuntimeEnv },
) {
  const actions: SetupActionRecord[] = [];
  const home = getHomeDir(options.env);
  const xdgConfig = resolveXdgConfigHome(options.env);
  const claudeDir = resolveClaudeConfigDir(options.env);

  const detectedIds = new Set(
    detected.filter((a) => a.detected || a.active).map((a) => a.capability.id),
  );

  if (detectedIds.has("claude-code")) {
    actions.push(
      await syncJsoncHookEntry({
        target: "claude-code",
        filePath: join(claudeDir, "settings.json"),
        eventKey: "PreToolUse",
        entry: {
          matcher: "Bash",
          hooks: [{ type: "command", command: "kask hook-reroute --agent claude-code" }],
        },
        dryRun: options.dryRun,
      }),
    );
  }

  if (detectedIds.has("cursor")) {
    actions.push(
      await syncJsoncHookEntry({
        target: "cursor",
        filePath: join(home, ".cursor", "hooks.json"),
        eventKey: "beforeShellExecution",
        entry: { command: "kask hook-reroute --agent cursor", matcher: CURSOR_SHELL_MATCHER },
        ensureVersion: 1,
        dryRun: options.dryRun,
      }),
    );
  }

  if (detectedIds.has("codex")) {
    actions.push(
      await syncJsoncHookEntry({
        target: "codex",
        filePath: join(resolveCodexHome(options.env), "hooks.json"),
        eventKey: "PreToolUse",
        entry: {
          matcher: "Bash",
          hooks: [{ type: "command", command: "kask hook-reroute --agent codex" }],
        },
        note: CODEX_TRUST_NOTE,
        dryRun: options.dryRun,
      }),
    );
  }

  if (detectedIds.has("gemini-cli")) {
    actions.push(
      await syncJsoncHookEntry({
        target: "gemini-cli",
        filePath: join(home, ".gemini", "settings.json"),
        eventKey: "BeforeTool",
        entry: {
          matcher: "^run_shell_command$",
          hooks: [{ type: "command", command: "kask hook-reroute --agent gemini-cli" }],
        },
        dryRun: options.dryRun,
      }),
    );
  }

  if (detectedIds.has("opencode")) {
    const filePath = join(xdgConfig, "opencode", "plugins", "kask-reroute.ts");
    const expected = generateOpenCodePluginSource();

    const existing = await readFile(filePath, "utf8").catch(() => null);

    if (existing === expected) {
      actions.push({
        component: "hooks",
        target: "opencode",
        path: filePath,
        status: "up-to-date",
      });
    } else if (options.dryRun) {
      actions.push({ component: "hooks", target: "opencode", path: filePath, status: "planned" });
    } else {
      await writeTextFileAtomic(filePath, expected);

      actions.push({
        component: "hooks",
        target: "opencode",
        path: filePath,
        status: existing === null ? "installed" : "updated",
      });
    }
  }

  return actions;
}
