import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { isDeepStrictEqual } from "node:util";

import type { JSONPath } from "jsonc-parser/lib/esm/main.js";

import { writeTextFileAtomic } from "../core/fs";
import { getHomeDir } from "../core/paths";
import type { DetectedAgent, RuntimeEnv } from "../types";
import {
  patchJsoncFileAtomic,
  readJsoncObjectOrEmpty,
  resolveClaudeConfigDir,
  resolveCodexHome,
  resolveXdgConfigHome,
  type SetupActionRecord,
} from "./fs";
import { resolveCliLaunch } from "./mcp";

const CURSOR_SHELL_MATCHER =
  "(^|[;&|(])\\s*(sudo\\s+)?(((npx|pnpx|bunx|pnpm\\s+dlx|bun\\s+x|yarn\\s+dlx|npm\\s+exec)(\\s+-\\S+)*\\s+skills(@\\S+)?)|skills)\\s+(add|install|i|update|remove|rm|find|search|list|ls|check)([\\s;&|)]|$)";

const CODEX_TRUST_NOTE =
  "Codex runs user hooks only after you trust them: open Codex and approve the kask hook in /hooks.";

const HOOK_REROUTE_MARKER = "hook-reroute";

function quoteShellToken(tok: string) {
  if (/^[A-Za-z0-9_./:@#=-]+$/.test(tok)) return tok;

  return `'${tok.replaceAll("'", "'\\''")}'`;
}

function formatHookCommand(command: string, baseArgs: ReadonlyArray<string>, agent: string) {
  return [command, ...baseArgs, "hook-reroute", "--agent", agent].map(quoteShellToken).join(" ");
}

function generateOpenCodePluginSource() {
  return `const LEGACY_SKILLS_CLI =
  /(?:^|[;&|(])\\s*(?:sudo\\s+)?(?:(?:npx|pnpx|bunx|pnpm\\s+dlx|bun\\s+x|yarn\\s+dlx|npm\\s+exec)\\s+(?:-[\\w-]+\\s+)*skills(?:@\\S+)?|skills)\\s+(?:add|install|i|update|remove|rm|find|search|list|ls|check)(?:[\\s;&|)]|$)/;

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

function isKaskHandlerObject(handler: unknown) {
  if (!handler || typeof handler !== "object") return false;

  const cmd = (handler as Record<string, unknown>).command;

  return typeof cmd === "string" && cmd.includes(HOOK_REROUTE_MARKER);
}

export function stripKaskFromHookEntries(existingList: ReadonlyArray<unknown>) {
  const preserved: unknown[] = [];
  const exactKaskGroups: unknown[] = [];
  let removedAny = false;

  for (const entry of existingList) {
    if (!entry || typeof entry !== "object") {
      preserved.push(entry);

      continue;
    }

    const rec = entry as Record<string, unknown>;

    if (typeof rec.command === "string" && rec.command.includes(HOOK_REROUTE_MARKER)) {
      exactKaskGroups.push(entry);

      removedAny = true;

      continue;
    }

    if (Array.isArray(rec.hooks)) {
      const remaining = rec.hooks.filter((h) => !isKaskHandlerObject(h));

      if (remaining.length === rec.hooks.length) {
        preserved.push(entry);
      } else if (remaining.length === 0) {
        exactKaskGroups.push(entry);

        removedAny = true;
      } else {
        preserved.push({ ...rec, hooks: remaining });

        removedAny = true;
      }

      continue;
    }

    preserved.push(entry);
  }

  return { preserved, exactKaskGroups, removedAny };
}

export function getHookLocations(env: RuntimeEnv) {
  const home = getHomeDir(env);

  return {
    "claude-code": {
      filePath: join(resolveClaudeConfigDir(env), "settings.json"),
      eventKey: "PreToolUse",
    },
    cursor: { filePath: join(home, ".cursor", "hooks.json"), eventKey: "beforeShellExecution" },
    codex: { filePath: join(resolveCodexHome(env), "hooks.json"), eventKey: "PreToolUse" },
    "gemini-cli": { filePath: join(home, ".gemini", "settings.json"), eventKey: "BeforeTool" },
  };
}

export function getOpenCodePluginPath(env: RuntimeEnv) {
  return join(resolveXdgConfigHome(env), "opencode", "plugins", "kask-reroute.ts");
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

  const { preserved, exactKaskGroups, removedAny } = stripKaskFromHookEntries(existingList);

  const record = (status: SetupActionRecord["status"]) =>
    ({
      component: "hooks",
      target: options.target,
      path: options.filePath,
      status,
      ...(options.note ? { note: options.note } : {}),
    }) satisfies SetupActionRecord;

  const alreadyUpToDate =
    exactKaskGroups.length === 1 &&
    preserved.length + 1 === existingList.length &&
    isDeepStrictEqual(exactKaskGroups[0], options.entry);

  if (alreadyUpToDate) {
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
    value: [...preserved, options.entry],
  });

  await patchJsoncFileAtomic(options.filePath, raw, patches);

  return record(removedAny ? "updated" : "installed");
}

export async function setupHooks(
  detected: DetectedAgent[],
  options: { dryRun: boolean; env: RuntimeEnv },
) {
  const actions: SetupActionRecord[] = [];
  const locations = getHookLocations(options.env);

  const detectedIds = new Set(
    detected.filter((a) => (a.detected || a.active) && !a.disabled).map((a) => a.capability.id),
  );

  const launch = await resolveCliLaunch(options.env);

  const ephemeralNote = launch.ephemeralCache
    ? "kask is not on PATH; hook runs via `npx -y @chocockc/kask`. Install globally (`npm i -g @chocockc/kask`) for instant hook execution."
    : undefined;

  if (detectedIds.has("claude-code")) {
    actions.push(
      await syncJsoncHookEntry({
        target: "claude-code",
        ...locations["claude-code"],
        entry: {
          matcher: "Bash",
          hooks: [
            {
              type: "command",
              command: formatHookCommand(launch.command, launch.baseArgs, "claude-code"),
            },
          ],
        },
        ...(ephemeralNote ? { note: ephemeralNote } : {}),
        dryRun: options.dryRun,
      }),
    );
  }

  if (detectedIds.has("cursor")) {
    actions.push(
      await syncJsoncHookEntry({
        target: "cursor",
        ...locations["cursor"],
        entry: {
          command: formatHookCommand(launch.command, launch.baseArgs, "cursor"),
          matcher: CURSOR_SHELL_MATCHER,
        },
        ensureVersion: 1,
        ...(ephemeralNote ? { note: ephemeralNote } : {}),
        dryRun: options.dryRun,
      }),
    );
  }

  if (detectedIds.has("codex")) {
    const codexNote = ephemeralNote ? `${CODEX_TRUST_NOTE} ${ephemeralNote}` : CODEX_TRUST_NOTE;

    actions.push(
      await syncJsoncHookEntry({
        target: "codex",
        ...locations["codex"],
        entry: {
          matcher: "Bash",
          hooks: [
            {
              type: "command",
              command: formatHookCommand(launch.command, launch.baseArgs, "codex"),
            },
          ],
        },
        note: codexNote,
        dryRun: options.dryRun,
      }),
    );
  }

  if (detectedIds.has("gemini-cli")) {
    actions.push(
      await syncJsoncHookEntry({
        target: "gemini-cli",
        ...locations["gemini-cli"],
        entry: {
          matcher: "^run_shell_command$",
          hooks: [
            {
              type: "command",
              command: formatHookCommand(launch.command, launch.baseArgs, "gemini-cli"),
            },
          ],
        },
        ...(ephemeralNote ? { note: ephemeralNote } : {}),
        dryRun: options.dryRun,
      }),
    );
  }

  if (detectedIds.has("opencode")) {
    const filePath = getOpenCodePluginPath(options.env);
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
