import { declareOutput, defineCommand } from "@crustjs/core";
import { confirmation, nextSteps } from "@crustjs/extensions";
import { select } from "@crustjs/prompts";
import type {} from "@crustjs/prompts/extension";
import { cyan, dim, green, table } from "@crustjs/style";
import { readConfig, updateConfig } from "../core/config";
import { KaskError } from "../core/errors";
import { runStep } from "../core/progress";
import { formatTerminalIdentifier } from "../core/text";
import { getOwn } from "../schemas";
import { readVaultLock } from "../vault/catalog";
import { useCommand } from "./activate";
import {
  buildVaultTargetChoices,
  canGuide,
  isTerminalSafeArg,
  promptVaultTargetPick,
  truncateHint,
} from "./interactive";

const presetListCommand = defineCommand(
  "list",
  {
    aliases: ["ls"],
    description: "List all configured presets",
  },
  (sub) =>
    sub.output(declareOutput<Record<string, unknown>>()).action(async ({ stdout }) => {
      const config = await runStep("Loading presets", () => readConfig(), {
        delayMs: 120,
        done: (loaded) => {
          const count = Object.keys(loaded.presets).length;

          return count === 0
            ? "No presets configured"
            : `Loaded ${count} preset${count === 1 ? "" : "s"}`;
        },
      });

      const entries = Object.entries(config.presets).sort(([a], [b]) => (a < b ? -1 : 1));

      if (entries.length === 0) {
        stdout(dim("No presets configured. Create one with `kask preset set <name> <skills...>`."));

        return { presets: {} };
      }

      const rows = entries.map(([name, refs]) => [
        `@${formatTerminalIdentifier(name)}`,
        refs.map(formatTerminalIdentifier).join(", "),
      ]);

      stdout(table(["Preset", "Targets"], rows, { border: false }));

      return { presets: config.presets };
    }),
);

const presetSetCommand = defineCommand(
  "set",
  {
    description: "Create or update a named preset",
    examples: ["kask preset set frontend", "kask preset set frontend vercel-labs/agent-skills"],
  },
  (sub) =>
    sub
      .use(nextSteps)
      .args(
        {
          name: "name",
          type: "string",
          required: true,
          prompt: "Preset name (without @)",
          description: "Preset name (without leading @)",
        },
        {
          name: "targets",
          type: "string",
          variadic: true,
          description:
            "Skill or repository references to include in the preset (opens interactive picker if omitted in a terminal)",
        },
      )
      .output(declareOutput<Record<string, unknown>>())
      .action(async ({ args, flags, ctx, stdout }) => {
        const name = args.name.replace(/^@/, "").trim();

        if (!name) {
          throw new KaskError("INVALID_ARGS", "Preset name cannot be empty.");
        }

        let rawTargets = args.targets;

        if (rawTargets.length === 0) {
          if (!canGuide(flags)) {
            throw new KaskError(
              "INVALID_ARGS",
              "Specify at least one skill or repository reference for the preset.",
            );
          }

          const [config, vault] = await runStep(
            "Loading vault catalog",
            () => Promise.all([readConfig(), readVaultLock()]),
            { delayMs: 120, done: "Loaded vault catalog" },
          );

          const choices = buildVaultTargetChoices(vault);

          if (choices.length === 0) {
            throw new KaskError("NOT_FOUND", "Vault is empty.", {
              hint: "Add skills with `kask add <owner>/<repo>` before creating a preset.",
            });
          }

          const existingTargets = getOwn(config.presets, name) ?? [];
          const choiceValues = new Set(choices.map((c) => c.value));

          rawTargets = await promptVaultTargetPick({
            message: `Select vault skills or repositories for @${formatTerminalIdentifier(name)}`,
            placeholder: "Type to filter vault skills...",
            choices,
            defaultValues: existingTargets.filter((t) => choiceValues.has(t)),
          });
        }

        const targets = [...new Set(rawTargets)];

        await runStep(
          `Saving preset @${name}`,
          () =>
            updateConfig((curr) => ({
              ...curr,
              presets: {
                ...curr.presets,
                [name]: targets,
              },
            })),
          { delayMs: 120, done: `Saved preset @${name}` },
        );

        const safeName = formatTerminalIdentifier(name);

        stdout(
          `${green("Saved")} preset ${cyan(`@${safeName}`)}: ${targets.map(formatTerminalIdentifier).join(", ")}`,
        );

        if (canGuide(flags) && isTerminalSafeArg(name)) {
          const steps = await ctx.nextSteps;

          steps.add(
            useCommand,
            { args: { targets: [`@${name}`] } },
            `Activate @${name} in a project`,
          );
        }

        return { name, targets };
      }),
);

const presetRemoveCommand = defineCommand(
  "remove",
  {
    aliases: ["rm"],
    description: "Remove a named preset",
    examples: ["kask preset remove", "kask preset remove frontend"],
  },
  (sub) =>
    sub
      .use(confirmation)
      .args({
        name: "name",
        type: "string",
        description:
          "Preset name (without leading @; opens interactive picker if omitted in a terminal)",
      })
      .output(declareOutput<Record<string, unknown>>())
      .action(async ({ args, flags, ctx, stdout }) => {
        const config = await runStep("Loading presets", () => readConfig(), {
          delayMs: 120,
          done: "Loaded presets",
        });

        let name = args.name?.replace(/^@/, "").trim();

        if (!name) {
          if (!canGuide(flags)) {
            throw new KaskError("INVALID_ARGS", "Specify a preset name to remove.", {
              hint: "For example: `kask preset remove frontend`.",
            });
          }

          const entries = Object.entries(config.presets).sort(([a], [b]) => a.localeCompare(b));

          if (entries.length === 0) {
            stdout(dim("No presets configured."));

            return { removed: null };
          }

          name = await select({
            message: "Select a preset to remove",
            choices: entries.map(([presetName, refs]) => ({
              label: `@${formatTerminalIdentifier(presetName)}`,
              value: presetName,
              hint: truncateHint(refs.join(", ")),
            })),
          });
        }

        if (!getOwn(config.presets, name)) {
          throw new KaskError("NOT_FOUND", `Preset "@${name}" does not exist.`, {
            hint: "Run `kask preset list` to see presets.",
          });
        }

        if (canGuide(flags)) {
          const ask = await ctx.confirm;

          await ask(`Remove preset @${formatTerminalIdentifier(name)}?`);
        }

        const removedName = name;

        await runStep(
          `Removing preset @${removedName}`,
          () =>
            updateConfig((curr) => {
              const nextPresets = { ...curr.presets };

              delete nextPresets[removedName];

              return { ...curr, presets: nextPresets };
            }),
          { delayMs: 120, done: `Removed preset @${removedName}` },
        );

        stdout(`${green("Removed")} preset ${cyan(`@${formatTerminalIdentifier(removedName)}`)}.`);

        return { removed: removedName };
      }),
);

export const presetCommand = defineCommand(
  "preset",
  {
    description: "Manage named @presets in config.json",
  },
  (cmd) => cmd.add(presetListCommand, presetSetCommand, presetRemoveCommand),
);
