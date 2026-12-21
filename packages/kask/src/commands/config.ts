import { table } from "@crustjs/format";
import { multiselect, select } from "@crustjs/prompts";
import { bold, dim, green } from "@crustjs/style";
import { defineCommand } from "crustjs";
import type {} from "crustjs/extensions/prompts";

import { getAgentCapability, resolveAgentGlobalSkillsDir } from "../agents/capabilities";
import { inspectAgents } from "../agents/detect";
import { readConfig, updateConfig } from "../core/config";
import { KaskError } from "../core/errors";
import { runStep } from "../core/progress";
import { completeAdapterAgents, completeDisabledAgents, completePinnedAgents } from "./complete";
import { canGuide } from "./interactive";
import { homePath } from "./output";

export const agentsCommand = defineCommand(
  "agents",
  {
    description: "Inspect detected coding agents and pin or disable adapter links in config.json",
    examples: [
      "kask agents",
      "kask agents --all",
      "kask agents --configure",
      "kask agents --pin claude-code --mode pinned",
    ],
  },
  (cmd) =>
    cmd
      .flags({
        configure: {
          type: "boolean",
          description: "Interactively configure adapter mode, pinned agents, and disabled agents",
        },
        pin: {
          type: "string",
          multiple: true,
          complete: () => completeAdapterAgents(),
          description: "Pin project or global-only adapter ID(s) to always receive adapter links",
        },
        unpin: {
          type: "string",
          multiple: true,
          complete: (typed) => completePinnedAgents(typed),
          description: "Remove agent ID(s) from pinned list",
        },
        disable: {
          type: "string",
          multiple: true,
          complete: () => completeAdapterAgents(),
          description: "Disable detected agent ID(s)",
        },
        enable: {
          type: "string",
          multiple: true,
          complete: (typed) => completeDisabledAgents(typed),
          description: "Re-enable previously disabled agent ID(s)",
        },
        mode: {
          type: "string",
          choices: ["auto", "pinned"] as const,
          description: "Set agent adapter mode (auto or pinned)",
        },
        all: {
          type: "boolean",
          description: "Show all supported agents, including undetected ones",
        },
      })
      .action(async ({ flags }) => {
        const hasMutation = Boolean(
          flags.pin?.length ||
          flags.unpin?.length ||
          flags.disable?.length ||
          flags.enable?.length ||
          flags.mode,
        );

        let config = await readConfig();

        if (flags.configure) {
          if (!canGuide(flags)) {
            throw new KaskError(
              "INVALID_ARGS",
              "`--configure` requires an interactive terminal (TTY) and cannot be combined with `--json`.",
              { hint: "Pass `--mode`, `--pin`, `--unpin`, `--disable`, or `--enable` instead." },
            );
          }

          const currentInspected = await runStep(
            "Detecting installed coding agents",
            () => inspectAgents(config),
            { done: "Detected coding agents" },
          );

          const adapters = [
            ...currentInspected.filter((a) => !a.capability.universal),
            ...currentInspected.filter(
              (a) => a.capability.universal && a.capability.globalAdapter === true,
            ),
          ];

          const adapterPathHint = (cap: (typeof adapters)[number]["capability"]) => {
            if (!cap.universal) return cap.projectDir;

            const resolvedGlobal = resolveAgentGlobalSkillsDir(cap);

            return `global: ${resolvedGlobal ? homePath(resolvedGlobal) : `~/${cap.globalDir}`}`;
          };

          const nextMode = await select({
            message: "Adapter linking mode",
            choices: [
              {
                label: "auto",
                value: "auto" as const,
                hint: "link detected project and global-only adapters automatically (recommended)",
              },
              {
                label: "pinned",
                value: "pinned" as const,
                hint: "link only explicitly pinned adapters",
              },
            ],
            default: config.agents.mode,
          });

          const nextPinned = await multiselect({
            message: "Pin adapters (project and global-only; always receive adapter links)",
            choices: adapters.map((a) => ({
              label: a.capability.id,
              value: a.capability.id,
              hint: `${a.capability.name} · ${adapterPathHint(a.capability)}${a.detected ? " (detected)" : ""}`,
            })),
            default: config.agents.pinned.filter((id) =>
              adapters.some((a) => a.capability.id === id),
            ),
          });

          const pinnedSet = new Set(nextPinned);
          const disableable = adapters.filter((a) => a.detected && !pinnedSet.has(a.capability.id));
          const disableableIds = new Set(disableable.map((a) => a.capability.id));

          let nextDisabled = config.agents.disabled.filter((id) => !pinnedSet.has(id));

          if (nextMode === "auto" && disableable.length > 0) {
            const pickedDisabled = await multiselect({
              message: "Disable detected adapters you want kask to ignore",
              choices: disableable.map((a) => ({
                label: a.capability.id,
                value: a.capability.id,
                hint: `${a.capability.name} · ${adapterPathHint(a.capability)}`,
              })),
              default: nextDisabled.filter((id) => disableableIds.has(id)),
            });

            nextDisabled = [
              ...nextDisabled.filter((id) => !disableableIds.has(id)),
              ...pickedDisabled,
            ];
          }

          config = await runStep(
            "Saving agent configuration",
            () =>
              updateConfig((curr) => ({
                ...curr,
                agents: {
                  mode: nextMode,
                  pinned: [...nextPinned].sort(),
                  disabled: [...nextDisabled].sort(),
                },
              })),
            { delayMs: 120, done: "Saved agent configuration" },
          );
        }

        if (hasMutation) {
          for (const id of [
            ...(flags.pin ?? []),
            ...(flags.unpin ?? []),
            ...(flags.disable ?? []),
            ...(flags.enable ?? []),
          ]) {
            if (!getAgentCapability(id)) {
              throw new KaskError("INVALID_ARGS", `Unknown agent ID "${id}".`, {
                hint: "Run `kask agents --all` to list valid IDs.",
              });
            }
          }

          config = await runStep(
            "Saving agent configuration",
            () =>
              updateConfig((curr) => {
                const pinned = new Set(curr.agents.pinned);
                const disabled = new Set(curr.agents.disabled);

                for (const id of flags.pin ?? []) {
                  pinned.add(id);

                  disabled.delete(id);
                }

                for (const id of flags.unpin ?? []) {
                  pinned.delete(id);
                }

                for (const id of flags.disable ?? []) {
                  disabled.add(id);

                  pinned.delete(id);
                }

                for (const id of flags.enable ?? []) {
                  disabled.delete(id);
                }

                return {
                  ...curr,
                  agents: {
                    mode: flags.mode ?? curr.agents.mode,
                    pinned: [...pinned].sort(),
                    disabled: [...disabled].sort(),
                  },
                };
              }),
            { delayMs: 120, done: "Saved agent configuration" },
          );
        }

        const inspected = await runStep(
          "Detecting installed coding agents",
          () => inspectAgents(config),
          { done: (list) => `Detected ${list.filter((a) => a.detected).length} coding agent(s)` },
        );

        const visible = flags.all
          ? inspected
          : inspected.filter((a) => a.detected || a.pinned || a.disabled || a.active);

        return {
          mode: config.agents.mode,
          pinned: config.agents.pinned,
          disabled: config.agents.disabled,
          agents: visible.map((a) => ({
            id: a.capability.id,
            name: a.capability.name,
            universal: a.capability.universal,
            detected: a.detected,
            active: a.active,
            pinned: a.pinned,
            disabled: a.disabled,
            projectDir: a.capability.projectDir,
            globalDir: a.capability.globalDir,
            ...(a.capability.globalAdapter ? { globalAdapter: true } : {}),
            promptPicker: a.capability.promptPicker,
            ...(a.capability.promptTriggerPrefix
              ? { promptTriggerPrefix: a.capability.promptTriggerPrefix }
              : {}),
            supportsDisableModelInvocation: a.capability.supportsDisableModelInvocation,
            supportsOpenAiYaml: a.capability.supportsOpenAiYaml,
            discoveryBehavior: a.capability.discoveryBehavior,
          })),
        };
      })
      .print((result, { stdout }) => {
        stdout(`${bold("Adapter mode:")} ${result.mode}`);

        if (result.agents.length === 0) {
          stdout(
            dim(
              "No coding agents detected on this machine. Run `kask agents --all` to list all supported agents.",
            ),
          );

          return;
        }

        stdout(
          table(result.agents, {
            columns: [
              { header: "Agent", value: (a) => a.id },
              {
                header: "Class",
                value: (a) =>
                  a.universal
                    ? a.globalAdapter
                      ? "universal (global adapter)"
                      : "universal"
                    : "adapter",
              },
              { header: "Detected", value: (a) => (a.detected ? green("yes") : dim("no")) },
              {
                header: "Status",
                value: (a) =>
                  a.disabled
                    ? "disabled"
                    : a.pinned
                      ? "pinned"
                      : a.active
                        ? green("active")
                        : dim("inactive"),
              },
              { header: "Project Dir", value: (a) => a.projectDir },
              { header: "Picker", value: (a) => a.promptTriggerPrefix ?? a.promptPicker },
            ],
            border: false,
          }),
        );
      }),
);
