import { AsyncLocalStorage } from "node:async_hooks";

import { createStore } from "@crustjs/store";
import { type AnyCrust, Crust, defineExtension, execute, type ExecuteOptions } from "crustjs";
import {
  confirmation,
  didYouMean,
  help,
  helpCommand,
  json,
  nextSteps,
  noColor,
  updateNotifier,
  type UpdateNotifierCacheAdapter,
  version,
} from "crustjs/extensions";
import { prompts } from "crustjs/extensions/prompts";
import { skills } from "crustjs/skills";

import pkg from "../package.json" with { type: "json" };
import { normalizeCliArgv } from "./argv";
import { unuseCommand, upgradeCommand, useCommand } from "./commands/activate";
import { addCommand } from "./commands/add";
import { inspectCommand, listCommand, searchCommand } from "./commands/browse";
import { completion } from "./commands/completion";
import { agentsCommand } from "./commands/config";
import { hasTypedJsonFlag, kaskErrors } from "./commands/errors";
import { implodeCommand } from "./commands/implode";
import { doctorCommand, installCommand, statusCommand } from "./commands/inspect";
import { createMcpCommand, migrateCommand } from "./commands/integrations";
import {
  gcCommand,
  outdatedCommand,
  removeCommand,
  updateCommand,
  vaultCommand,
} from "./commands/maintain";
import { presetCommand } from "./commands/preset";
import { createSelfUpdateCommand } from "./commands/self-update";
import { configCommand } from "./commands/settings";
import { hookRerouteCommand, setupCommand } from "./commands/setup";
import { SKILLS_DEFAULT_SCOPE, skillsJson } from "./commands/skills";
import { rawOutput } from "./commands/vault-auto";
import { getKaskHome } from "./core/paths";
import { enterProgressScope, withProgressScope } from "./core/progress";
import { KASK_NPM_PACKAGE } from "./setup/mcp";

const KASK_VERSION = pkg.version;
const KASK_DOCS_URL = "https://kask.chocology.dev";
const UPDATE_NOTIFIER_TIMEOUT_MS = 1_500;

interface NotifierStateCell {
  suppressed: boolean;
}

const notifierStorage = new AsyncLocalStorage<NotifierStateCell>();

const isNotifierSuppressed = () => notifierStorage.getStore()?.suppressed === true;

function enterNotifierSuppression(suppressed: boolean) {
  const existing = notifierStorage.getStore();

  if (existing) {
    const previous = existing.suppressed;

    existing.suppressed = suppressed;

    return () => {
      existing.suppressed = previous;
    };
  }

  const cell: NotifierStateCell = { suppressed };

  notifierStorage.enterWith(cell);

  return () => {
    cell.suppressed = false;
  };
}

const UPDATE_NOTIFIER_SILENT_COMMANDS = new Set([
  "mcp",
  "hook-reroute",
  "self-update",
  "implode",
  "completion",
  "__complete",
  "help",
]);

interface CreateAppOptions {
  readonly updateNotifier?: {
    readonly latestVersion?: (
      signal: AbortSignal,
    ) => string | undefined | Promise<string | undefined>;
    readonly cacheIntervalMs?: number;
  };
}

function createUpdateNotifierCache() {
  const openStore = () =>
    createStore({
      dirPath: getKaskHome(),
      name: "update-notifier",
      fields: {
        lastCheckedAt: { type: "number", default: 0 },
        latestVersion: { type: "string" },
        lastNotifiedVersion: { type: "string" },
      },
    });

  const adapter: UpdateNotifierCacheAdapter = {
    read: async () => {
      if (isNotifierSuppressed()) return { lastCheckedAt: Date.now() };

      return openStore().read();
    },
    write: async (state) => {
      if (isNotifierSuppressed()) return;

      await openStore().write({
        lastCheckedAt: state.lastCheckedAt,
        latestVersion: state.latestVersion,
        lastNotifiedVersion: state.lastNotifiedVersion,
      });
    },
  };

  return adapter;
}

function isShellOnlySetupInvocation(commandName: string | undefined, argv: ReadonlyArray<string>) {
  if (commandName !== "setup") return false;

  const end = argv.indexOf("--");
  const tokens = end === -1 ? argv : argv.slice(0, end);

  if (!tokens.some((token) => token === "--shell" || token.startsWith("--shell="))) {
    return false;
  }

  return !tokens.some(
    (token) =>
      token === "--write" ||
      token === "--skills" ||
      token === "--mcp" ||
      token === "--hooks" ||
      token === "--all",
  );
}

type KeypressKey = { name?: string; ctrl?: boolean; meta?: boolean; shift?: boolean };

type KeyListener = (ch: string | undefined, key?: KeypressKey) => void;

type KeypressStream = {
  readonly isTTY: true;
  prependListener: (event: "keypress", fn: KeyListener) => unknown;
  removeListener: (event: "keypress", fn: KeyListener) => unknown;
};

function isKeypressTty(input: unknown): input is KeypressStream {
  const s = input as Partial<KeypressStream> | null;

  return Boolean(
    s &&
    typeof s === "object" &&
    s.isTTY === true &&
    typeof s.prependListener === "function" &&
    typeof s.removeListener === "function",
  );
}

function normalizeCtrlNav(_ch: string | undefined, key?: KeypressKey) {
  if (!key || key.ctrl !== true || key.meta || key.shift) return;

  if (key.name === "p" || key.name === "n") {
    key.name = key.name === "p" ? "up" : "down";
    key.ctrl = false;
  }
}

const kaskRuntime = defineExtension("kask:runtime").factory((ext) =>
  ext.setup((ctx) => {
    const jsonRequested =
      ("json" in ctx.flags && ctx.flags.json === true) || hasTypedJsonFlag(ctx.argv);

    const topCommand = ctx.commandPath[1];

    const suppressNotifier =
      jsonRequested ||
      !ctx.stdout.isTTY ||
      (topCommand !== undefined && UPDATE_NOTIFIER_SILENT_COMMANDS.has(topCommand)) ||
      isShellOnlySetupInvocation(topCommand, ctx.argv);

    const restoreNotifier = enterNotifierSuppression(suppressNotifier);

    ctx.defer(restoreNotifier);

    const sink = {
      get isTTY() {
        return ctx.stderr.isTTY;
      },
      get columns() {
        return ctx.stderr.columns;
      },
      write(text: string) {
        ctx.stderr.write(text);
      },
    };

    const restore = enterProgressScope({
      enabled: !jsonRequested,
      sink,
      sigint: false,
    });

    ctx.defer(restore);
  }),
);

export function createApp(options?: CreateAppOptions) {
  return new Crust("kask", {
    version: KASK_VERSION,
    description: "Local-first skill package manager and MCP server for AI coding agents",
  })
    .extend(help({ command: helpCommand }))
    .extend(version())
    .extend(kaskRuntime())
    .extend(kaskErrors())
    .extend(didYouMean())
    .extend(json())
    .extend(rawOutput())
    .extend(noColor())
    .extend(prompts())
    .extend(confirmation())
    .extend(nextSteps())
    .extend(
      updateNotifier({
        packageName: KASK_NPM_PACKAGE,
        timeoutMs: UPDATE_NOTIFIER_TIMEOUT_MS,
        updateCommand: "kask self-update",
        updateDocsUrl: KASK_DOCS_URL,
        ...(options?.updateNotifier?.latestVersion
          ? {
              latestVersion: (signal) =>
                isNotifierSuppressed() ? undefined : options.updateNotifier!.latestVersion!(signal),
            }
          : {}),
        cache: {
          adapter: createUpdateNotifierCache(),
          ...(options?.updateNotifier?.cacheIntervalMs !== undefined
            ? { intervalMs: options.updateNotifier.cacheIntervalMs }
            : {}),
        },
      }),
    )
    .extend(completion())
    .extend(
      skills({
        extras: [
          new URL("../skills/kask", import.meta.url),
          new URL("../skills/kask-migrate-and-reroute", import.meta.url),
        ],
        generated: false,
        autoUpdate: false,
        defaultScope: SKILLS_DEFAULT_SCOPE,
      }),
    )
    .extend(skillsJson())
    .group("Vault", (g) =>
      g.add(
        addCommand,
        listCommand,
        searchCommand,
        inspectCommand,
        outdatedCommand,
        updateCommand,
        removeCommand,
        vaultCommand,
        gcCommand,
      ),
    )
    .group("Project", (g) =>
      g.add(useCommand, unuseCommand, upgradeCommand, installCommand, statusCommand, doctorCommand),
    )
    .group("Integration & Migration", (g) =>
      g.add(migrateCommand, setupCommand, createMcpCommand(KASK_VERSION)),
    )
    .add(hookRerouteCommand)
    .group("Configuration", (g) =>
      g.add(
        configCommand,
        agentsCommand,
        presetCommand,
        createSelfUpdateCommand(KASK_VERSION),
        implodeCommand,
      ),
    );
}

export async function executeKask(app: AnyCrust, options?: ExecuteOptions) {
  const argv = normalizeCliArgv(options?.argv ?? process.argv.slice(2));
  const jsonRequested = hasTypedJsonFlag(argv);
  const input = options?.io?.stdin ?? process.stdin;
  const keypressTty = !jsonRequested && isKeypressTty(input) ? input : undefined;

  if (keypressTty) keypressTty.prependListener("keypress", normalizeCtrlNav);

  try {
    return await notifierStorage.run({ suppressed: false }, () =>
      withProgressScope({ enabled: false }, () => execute(app, { ...options, argv })),
    );
  } finally {
    if (keypressTty) keypressTty.removeListener("keypress", normalizeCtrlNav);
  }
}
