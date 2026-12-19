import { readFile } from "node:fs/promises";

import { inspectAgents } from "../agents/detect";
import { readConfig } from "../core/config";
import { writeTextFileAtomic } from "../core/fs";
import { runProgress, runStep } from "../core/progress";
import type { KaskConfig, RuntimeEnv } from "../types";
import { type SetupActionRecord, upsertFencedBlock } from "./fs";
import { setupHooks } from "./hooks";
import { setupMcpConfigs } from "./mcp";
import {
  detectUserShell,
  generateShellShim,
  getShellRcPath,
  SHELL_MARKER_END,
  SHELL_MARKER_START,
  type ShellKind,
} from "./shell";
import { setupBundledSkills } from "./skills";

export interface SetupReport {
  dryRun: boolean;
  detectedAgents: string[];
  actions: SetupActionRecord[];
  shellSnippet?: string;
}

export interface RunSetupOptions {
  skills?: boolean | undefined;
  mcp?: boolean | undefined;
  hooks?: boolean | undefined;
  shell?: ShellKind | "auto" | undefined;
  writeShell?: boolean | undefined;
  all?: boolean | undefined;
  dryRun?: boolean | undefined;
  force?: boolean | undefined;
  allowRoots?: ReadonlyArray<string> | undefined;
  preloadedAgents?:
    | {
        config: KaskConfig;
        detected: Awaited<ReturnType<typeof inspectAgents>>;
      }
    | undefined;
  env?: RuntimeEnv | undefined;
}

export async function runSetup(options: RunSetupOptions) {
  const env = options.env ?? process.env;
  const dryRun = Boolean(options.dryRun);
  const force = Boolean(options.force);

  const doSkills = Boolean(options.skills || options.all);
  const doMcp = Boolean(options.mcp || options.all);
  const doHooks = Boolean(options.hooks || options.all);

  const shellOnlyPrint =
    !doSkills && !doMcp && !doHooks && Boolean(options.shell) && !options.writeShell;

  const loadAgents = async () => {
    const cfg = await readConfig(env);

    const det = await inspectAgents(cfg, env);

    return { config: cfg, detected: det };
  };

  const { config, detected } = options.preloadedAgents
    ? options.preloadedAgents
    : shellOnlyPrint
      ? await loadAgents()
      : await runStep("Detecting coding agents", loadAgents, { done: "Detected coding agents" });

  const detectedAgents = detected
    .filter((a) => (a.detected || a.active) && !a.disabled)
    .map((a) => a.capability.id);

  const actions: SetupActionRecord[] = [];
  let shellSnippet: string | undefined;

  const stepCount = shellOnlyPrint
    ? 0
    : [doSkills, doMcp, doHooks, Boolean(options.shell)].filter(Boolean).length;

  await runProgress(
    stepCount,
    dryRun ? "Planning setup changes" : "Configuring kask integrations",
    async (tracker) => {
      if (doSkills) {
        const res = await tracker.track(
          dryRun ? "Checking bundled skills" : "Installing bundled skills",
          () => setupBundledSkills(detected, { config, dryRun, force, env }),
        );

        actions.push(...res);
      }

      if (doMcp) {
        const res = await tracker.track(
          dryRun ? "Checking MCP server configs" : "Configuring MCP servers",
          () => setupMcpConfigs(detected, { dryRun, allowRoots: options.allowRoots, env }),
        );

        actions.push(...res);
      }

      if (doHooks) {
        const res = await tracker.track(
          dryRun ? "Checking reroute hooks" : "Installing reroute hooks",
          () => setupHooks(detected, { dryRun, env }),
        );

        actions.push(...res);
      }

      if (options.shell) {
        const runShell = async () => {
          const resolvedShell: ShellKind =
            options.shell === "auto" ? detectUserShell(env) : options.shell!;

          shellSnippet = generateShellShim(resolvedShell);

          const rcPath = getShellRcPath(resolvedShell, env);

          if (options.writeShell) {
            const existing = await readFile(rcPath, "utf8").catch(() => "");

            const merged = upsertFencedBlock(
              existing,
              SHELL_MARKER_START,
              SHELL_MARKER_END,
              shellSnippet,
            );

            if (!merged.changed) {
              actions.push({
                component: "shell",
                target: resolvedShell,
                path: rcPath,
                status: "up-to-date",
              });
            } else if (dryRun) {
              actions.push({
                component: "shell",
                target: resolvedShell,
                path: rcPath,
                status: "planned",
              });
            } else {
              await writeTextFileAtomic(rcPath, merged.content);

              actions.push({
                component: "shell",
                target: resolvedShell,
                path: rcPath,
                status: "installed",
              });
            }
          } else {
            actions.push({
              component: "shell",
              target: resolvedShell,
              path: rcPath,
              status: "planned",
              note: "Printed shim snippet to stdout (pass --write to append fenced block to shell rc).",
            });
          }
        };

        if (shellOnlyPrint) await runShell();
        else
          await tracker.track(dryRun ? "Checking shell shim" : "Configuring shell shim", runShell);
      }
    },
    dryRun ? "Planned setup changes" : "Configured kask integrations",
  );

  return {
    dryRun,
    detectedAgents,
    actions,
    ...(shellSnippet ? { shellSnippet } : {}),
  } satisfies SetupReport;
}
