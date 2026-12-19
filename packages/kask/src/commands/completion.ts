import { mkdir, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";

import { confirm, select } from "@crustjs/prompts";
import { dim, green } from "@crustjs/style";
import { type CommandSnapshot, defineCommand, defineExtension } from "crustjs";
import {
  renderBashCompletion,
  renderFishCompletion,
  renderPowerShellCompletion,
  renderZshCompletion,
} from "crustjs/completion";

import { KaskError } from "../core/errors";
import { COMPLETION_LOADERS, planCompletion } from "../setup/completion";
import { detectUserShell } from "../setup/shell";
import { canGuide } from "./interactive";
import { homePath } from "./output";

const SHELLS = ["bash", "zsh", "fish", "powershell"] as const;

type Shell = (typeof SHELLS)[number];

const SCRIPTS = {
  bash: { file: (bin: string) => bin, render: renderBashCompletion },
  zsh: { file: (bin: string) => `_${bin}`, render: renderZshCompletion },
  fish: { file: (bin: string) => `${bin}.fish`, render: renderFishCompletion },
  powershell: { file: (bin: string) => `${bin}.ps1`, render: renderPowerShellCompletion },
} satisfies Record<Shell, unknown>;

const POWERSHELL_LOADER = "kask completion powershell | Out-String | Invoke-Expression";

const renderAll = (root: CommandSnapshot) =>
  Promise.all(
    SHELLS.map(async (shell) => ({
      path: SCRIPTS[shell].file(root.meta.name),
      content: await SCRIPTS[shell].render(root),
    })),
  );

const indent = (text: string) =>
  text
    .split("\n")
    .map((line) => `  ${line}`)
    .join("\n");

const completionLines = new WeakMap<object, ReadonlyArray<string>>();

const completionCommand = defineCommand(
  "completion",
  {
    description: "Set up shell tab completion (guided in a terminal), or print its script",
    examples: ["kask completion", "kask completion zsh --write"],
    sections: [
      {
        title: "Manual setup",
        body: [
          "# zsh, in ~/.zshrc",
          COMPLETION_LOADERS.zsh,
          "# bash, in ~/.bashrc",
          COMPLETION_LOADERS.bash,
          "# fish, in ~/.config/fish/completions/kask.fish",
          COMPLETION_LOADERS.fish,
          "# PowerShell, in $PROFILE",
          POWERSHELL_LOADER,
        ].join("\n"),
      },
    ],
  },
  (cmd) =>
    cmd
      .args({
        name: "shell",
        type: "string",
        choices: SHELLS,
        description: "Shell to set up or print completion for",
      })
      .flags({
        write: {
          type: "boolean",
          description:
            "Add completion to your shell's startup file (~/.zshrc, ~/.bashrc, or fish completions)",
        },
        "output-dir": {
          type: "path",
          description:
            "Write all supported shells' scripts into this directory instead of printing to stdout",
        },
      })
      .action(async ({ args, flags, rootCommand, stdout, stderr }) => {
        const outputDir = flags["output-dir"];

        if (outputDir !== undefined) {
          const dir = resolve(outputDir);

          await mkdir(dir, { recursive: true });

          for (const file of await renderAll(rootCommand)) {
            await writeFile(join(dir, file.path), file.content);
          }

          return undefined;
        }

        const interactive = stdout.isTTY && canGuide(flags);
        const guided = interactive && !flags.write;

        const shell =
          args.shell ??
          (interactive
            ? await select({
                message: "Set up tab completion for which shell?",
                choices: SHELLS,
                default: detectUserShell(),
              })
            : undefined);

        if (shell === undefined) {
          throw new KaskError("INVALID_ARGS", "Specify a shell: bash, zsh, fish, or powershell.", {
            hint: "For example: `kask completion zsh`.",
          });
        }

        if (!guided && !flags.write) {
          return await SCRIPTS[shell].render(rootCommand);
        }

        if (shell === "powershell") {
          if (flags.write) {
            throw new KaskError("INVALID_ARGS", "kask can't edit your PowerShell profile.", {
              hint: `Add \`${POWERSHELL_LOADER}\` to $PROFILE instead.`,
            });
          }

          stdout(`To set up tab completion, add this line to your PowerShell profile ($PROFILE):`);

          stdout(indent(POWERSHELL_LOADER));

          return undefined;
        }

        const plan = await planCompletion(shell);

        const where = homePath(plan.path);

        if (plan.installed) {
          const result = { shell, path: plan.path, changed: false };

          completionLines.set(result, [
            `Tab completion for ${shell} is already set up in ${where}.`,
          ]);

          return result;
        }

        if (guided) {
          stderr(`kask will add this to ${where}:`);

          stderr(dim(indent(plan.loader)));

          const approved = await confirm({ message: `Add it to ${where}?`, default: true });

          if (!approved) {
            const result = { shell, path: plan.path, changed: false };

            completionLines.set(result, [
              `Nothing changed. To set it up yourself, add this to ${where}:`,
              indent(plan.loader),
            ]);

            return result;
          }
        }

        await plan.write();

        const result = { shell, path: plan.path, changed: true };

        completionLines.set(result, [
          `${green("✓")} Added tab completion for ${shell} to ${where}.`,
          dim(
            shell === "fish"
              ? "  It loads the next time you press Tab after `kask`."
              : `  Open a new terminal, or run \`source ${where}\`, to use it.`,
          ),
        ]);

        return result;
      })
      .print((result, { stdout }) => {
        if (result === undefined) return;

        if (typeof result === "string") {
          stdout(result);

          return;
        }

        for (const line of completionLines.get(result) ?? []) {
          stdout(line);
        }
      }),
);

export const completion = defineExtension("kask:completion").factory((ext) =>
  ext.add(completionCommand).build(async ({ snapshot }) =>
    (await renderAll(snapshot)).map((file) => ({
      ...file,
      path: `completions/${file.path}`,
    })),
  ),
);
