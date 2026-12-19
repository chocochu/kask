import { Crust, type ExecuteOptions } from "@crustjs/core";
import {
  confirmation,
  didYouMean,
  help,
  json,
  nextSteps,
  noColor,
  version,
} from "@crustjs/extensions";
import { prompts } from "@crustjs/prompts/extension";
import { skills } from "@crustjs/skills";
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
import { rawOutput } from "./commands/vault-auto";
import { withProgressScope } from "./core/progress";
import pkg from "../package.json" with { type: "json" };

const KASK_VERSION = pkg.version;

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

export function createApp() {
  const app = new Crust("kask", {
    version: KASK_VERSION,
    description: "Local-first skill package manager and MCP server for AI coding agents",
  })
    .extend(help({ command: true }))
    .extend(version())
    .extend(kaskErrors())
    .extend(didYouMean())
    .extend(json())
    .extend(rawOutput())
    .extend(noColor())
    .extend(prompts())
    .extend(confirmation())
    .extend(nextSteps())
    .extend(completion())
    .extend(
      skills({
        extras: [
          new URL("../skills/kask", import.meta.url),
          new URL("../skills/kask-migrate-and-reroute", import.meta.url),
        ],
        generated: false,
        autoUpdate: false,
      }),
    )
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

  const originalExecute = app.execute.bind(app);

  app.execute = async (options?: ExecuteOptions) => {
    const argv = normalizeCliArgv(options?.argv ?? process.argv.slice(2));
    const jsonRequested = hasTypedJsonFlag(argv);
    const input = options?.io?.stdin ?? process.stdin;
    const keypressTty = !jsonRequested && isKeypressTty(input) ? input : undefined;
    const customStderr = options?.io?.stderr;

    const io = jsonRequested
      ? (() => {
          const baseStderr = customStderr ?? process.stderr;

          return {
            ...options?.io,
            stderr: {
              write: (chunk: string | Uint8Array) => baseStderr.write(chunk),
              isTTY: false,
            },
          };
        })()
      : options?.io;

    const progressSink = customStderr
      ? {
          get isTTY() {
            return customStderr.isTTY;
          },
          get columns() {
            return customStderr.columns;
          },
          write(text: string) {
            customStderr.write(text);
          },
        }
      : undefined;

    if (keypressTty) keypressTty.prependListener("keypress", normalizeCtrlNav);

    try {
      return await withProgressScope(
        {
          enabled: !jsonRequested,
          sink: progressSink,
        },
        () => originalExecute({ ...options, ...(io ? { io } : {}), argv }),
      );
    } finally {
      if (keypressTty) keypressTty.removeListener("keypress", normalizeCtrlNav);
    }
  };

  return app;
}
