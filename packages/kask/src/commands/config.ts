import { declareOutput, defineCommand } from "@crustjs/core";
import { bold, cyan, dim, green, table } from "@crustjs/style";
import { getAgentCapability } from "../agents/capabilities";
import { inspectAgents } from "../agents/detect";
import { readConfig, updateConfig } from "../core/config";
import { KaskError } from "../core/errors";

export const agentsCommand = defineCommand(
  "agents",
  {
    description:
      "Inspect detected coding agents and pin or disable non-universal adapters in config.json",
  },
  (cmd) =>
    cmd
      .flags({
        pin: {
          type: "string",
          multiple: true,
          description: "Pin non-universal agent ID(s) to always receive adapter links",
        },
        unpin: {
          type: "string",
          multiple: true,
          description: "Remove agent ID(s) from pinned list",
        },
        disable: {
          type: "string",
          multiple: true,
          description: "Disable detected agent ID(s)",
        },
        enable: {
          type: "string",
          multiple: true,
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
      .output(declareOutput<Record<string, unknown>>())
      .action(async ({ flags, stdout }) => {
        const hasMutation = Boolean(
          flags.pin?.length ||
          flags.unpin?.length ||
          flags.disable?.length ||
          flags.enable?.length ||
          flags.mode,
        );

        let config = await readConfig();

        if (hasMutation) {
          for (const id of [
            ...(flags.pin ?? []),
            ...(flags.unpin ?? []),
            ...(flags.disable ?? []),
            ...(flags.enable ?? []),
          ]) {
            if (!getAgentCapability(id)) {
              throw new KaskError(
                "INVALID_ARGS",
                `Unknown agent ID "${id}". Run \`kask agents --all\` to list valid IDs.`,
              );
            }
          }

          config = await updateConfig((curr) => {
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
          });
        }

        const inspected = await inspectAgents(config);

        const visible = flags.all
          ? inspected
          : inspected.filter((a) => a.detected || a.pinned || a.disabled || a.active);

        stdout(`${bold("Adapter mode:")} ${config.agents.mode}`);

        if (visible.length === 0) {
          stdout(
            dim(
              "No coding agents detected on this machine. Run `kask agents --all` to list all supported agents.",
            ),
          );
        } else {
          const rows = visible.map((a) => [
            a.capability.id,
            a.capability.universal ? "universal" : "adapter",
            a.detected ? green("yes") : dim("no"),
            a.disabled
              ? "disabled"
              : a.pinned
                ? "pinned"
                : a.active
                  ? green("active")
                  : dim("inactive"),
            a.capability.projectDir,
            a.capability.promptPicker,
          ]);

          stdout(
            table(["Agent", "Class", "Detected", "Status", "Project Dir", "Picker"], rows, {
              border: false,
            }),
          );
        }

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
            promptPicker: a.capability.promptPicker,
            supportsDisableModelInvocation: a.capability.supportsDisableModelInvocation,
            supportsOpenAiYaml: a.capability.supportsOpenAiYaml,
            discoveryBehavior: a.capability.discoveryBehavior,
          })),
        };
      }),
);

export const presetCommand = defineCommand(
  "preset",
  {
    description: "Manage named @presets in config.json",
  },
  (cmd) =>
    cmd
      .command(
        "list",
        {
          aliases: ["ls"],
          description: "List all configured presets",
        },
        (sub) =>
          sub.output(declareOutput<Record<string, unknown>>()).action(async ({ stdout }) => {
            const config = await readConfig();

            const entries = Object.entries(config.presets).sort(([a], [b]) => (a < b ? -1 : 1));

            if (entries.length === 0) {
              stdout(
                dim("No presets configured. Create one with `kask preset set <name> <skills...>`."),
              );

              return { presets: {} };
            }

            const rows = entries.map(([name, refs]) => [`@${name}`, refs.join(", ")]);

            stdout(table(["Preset", "Targets"], rows, { border: false }));

            return { presets: config.presets };
          }),
      )
      .command(
        "set",
        {
          description: "Create or update a named preset",
        },
        (sub) =>
          sub
            .args(
              {
                name: "name",
                type: "string",
                required: true,
                description: "Preset name (without leading @)",
              },
              {
                name: "targets",
                type: "string",
                required: true,
                variadic: true,
                description: "Skill or repository references to include in the preset",
              },
            )
            .output(declareOutput<Record<string, unknown>>())
            .action(async ({ args, stdout }) => {
              const name = args.name.replace(/^@/, "").trim();

              if (!name) {
                throw new KaskError("INVALID_ARGS", "Preset name cannot be empty.");
              }

              const targets = [...new Set(args.targets)];

              await updateConfig((curr) => ({
                ...curr,
                presets: {
                  ...curr.presets,
                  [name]: targets,
                },
              }));

              stdout(`${green("Saved")} preset ${cyan(`@${name}`)}: ${targets.join(", ")}`);

              return { name, targets };
            }),
      )
      .command(
        "remove",
        {
          aliases: ["rm"],
          description: "Remove a named preset",
        },
        (sub) =>
          sub
            .args({
              name: "name",
              type: "string",
              required: true,
              description: "Preset name (without leading @)",
            })
            .output(declareOutput<Record<string, unknown>>())
            .action(async ({ args, stdout }) => {
              const name = args.name.replace(/^@/, "").trim();

              const config = await readConfig();

              if (!config.presets[name]) {
                throw new KaskError("NOT_FOUND", `Preset "@${name}" does not exist.`);
              }

              await updateConfig((curr) => {
                const nextPresets = { ...curr.presets };

                delete nextPresets[name];

                return { ...curr, presets: nextPresets };
              });

              stdout(`${green("Removed")} preset ${cyan(`@${name}`)}.`);

              return { removed: name };
            }),
      ),
);
