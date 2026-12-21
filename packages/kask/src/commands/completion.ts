import { mkdir, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";

import { confirm, select } from "@crustjs/prompts";
import { dim, green } from "@crustjs/style";
import {
  type ArgDef,
  type CommandSnapshot,
  CrustError,
  defineCommand,
  defineExtension,
  type FlagDef,
  type OwnedKeyCheckContext,
} from "crustjs";
import {
  renderBashCompletion,
  renderFishCompletion,
  renderPowerShellCompletion,
  renderZshCompletion,
} from "crustjs/completion";

import { KaskError } from "../core/errors";
import { COMPLETION_LOADERS, planCompletion } from "../setup/completion";
import { detectUserShell } from "../setup/shell";
import { runWithCompletionContext } from "./complete";
import { canGuide } from "./interactive";
import { homePath } from "./output";

const SHELLS = ["bash", "zsh", "fish", "powershell"] as const;

type Shell = (typeof SHELLS)[number];

const CHOICE_VALUE_PATTERN = /^[A-Za-z0-9][A-Za-z0-9_.+:@/-]*$/;

function replaceExact(source: string, search: string, replacement: string, label: string) {
  if (!source.includes(search)) {
    throw new Error(`Failed to patch ${label} in generated completion script.`);
  }

  return source.replaceAll(search, replacement);
}

async function renderBash(root: CommandSnapshot) {
  let script = await renderBashCompletion(root);

  script = replaceExact(script, "*[!=:]*", "*[!=:@]*", "bash word-join characters");

  script = replaceExact(
    script,
    '_init_completion -n "=:"',
    '_init_completion -n "=:@"',
    "bash _init_completion wordbreaks",
  );

  if (script.includes(" __complete -- ")) {
    script = replaceExact(
      script,
      ' __complete -- "$3" "$2" 2>/dev/null)"',
      ' __complete -- "$3" "$2" "${words[@]:1:cword-1}" 2>/dev/null)"',
      "bash context forwarding",
    );
  }

  return script;
}

async function renderZsh(root: CommandSnapshot) {
  let script = await renderZshCompletion(root);

  if (script.includes(" __complete -- ")) {
    script = replaceExact(
      script,
      ' __complete -- "$1" "${(Q)PREFIX}" 2>/dev/null)"})',
      ' __complete -- "$1" "${(Q)PREFIX}" "${(@Q)words[1,CURRENT-1]}" 2>/dev/null)"})',
      "zsh context forwarding",
    );
  }

  return script;
}

async function renderFish(root: CommandSnapshot) {
  let script = await renderFishCompletion(root);

  if (script.includes("(commandline -ct) 2>/dev/null)")) {
    script = replaceExact(
      script,
      "(commandline -ct) 2>/dev/null)",
      '"$(commandline -ct)" (commandline -xpc) 2>/dev/null)',
      "fish context forwarding",
    );
  }

  return script;
}

async function renderPowerShell(root: CommandSnapshot) {
  let script = await renderPowerShellCompletion(root);

  if (script.includes("'__complete' '--'")) {
    script = replaceExact(
      script,
      "'__complete' '--' $def.Complete \"$word\" 2>$null",
      "'__complete' '--' $def.Complete \"$word\" @words 2>$null",
      "powershell context forwarding",
    );
  }

  return script;
}

const SCRIPTS = {
  bash: { file: (bin: string) => bin, render: renderBash },
  zsh: { file: (bin: string) => `_${bin}`, render: renderZsh },
  fish: { file: (bin: string) => `${bin}.fish`, render: renderFish },
  powershell: { file: (bin: string) => `${bin}.ps1`, render: renderPowerShell },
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

function validateCompleteArg({ definition, name, commandPath }: OwnedKeyCheckContext<ArgDef>) {
  if (typeof definition.complete !== "function") {
    throw new CrustError(
      "DEFINITION",
      `Argument "<${name}>" of command "${commandPath}" must set "complete" to a function`,
      { subject: "argument", name, reason: "invalid-owned-key" },
    );
  }
}

function validateCompleteFlag({ definition, name, commandPath }: OwnedKeyCheckContext<FlagDef>) {
  if (
    definition.type === "boolean" ||
    definition.type === "count" ||
    definition.type === "exclusive"
  ) {
    throw new CrustError(
      "DEFINITION",
      `Flag "--${name}" of command "${commandPath}" cannot use "complete": "${definition.type}" flags do not take a value`,
      { subject: "flag", name, reason: "invalid-owned-key" },
    );
  }

  if (typeof definition.complete !== "function") {
    throw new CrustError(
      "DEFINITION",
      `Flag "--${name}" of command "${commandPath}" must set "complete" to a function`,
      { subject: "flag", name, reason: "invalid-owned-key" },
    );
  }
}

function choiceCompleter(choices: ReadonlyArray<string> | undefined) {
  return choices?.every((value) => CHOICE_VALUE_PATTERN.test(value)) === false
    ? () => choices
    : undefined;
}

function completerAt(root: CommandSnapshot, address: string) {
  const [, ...path] = address.split(" ");
  const target = path.pop() ?? "";
  let current: CommandSnapshot | undefined = root;

  for (const segment of path) {
    current =
      current && Object.hasOwn(current.subCommands, segment)
        ? current.subCommands[segment]
        : undefined;
  }

  if (!current) return undefined;

  if (!target.startsWith("--")) {
    const arg = current.args.find((item) => item.name === target);

    return arg?.complete ?? choiceCompleter(arg?.choices);
  }

  const flagName = target.slice(2);

  for (const [key, flag] of Object.entries(current.flags)) {
    if (key === flagName) {
      return flag.complete ?? choiceCompleter(flag.choices);
    }

    if (flag.type === "exclusive" && flag.flags && Object.hasOwn(flag.flags, flagName)) {
      const member = flag.flags[flagName];

      return member?.complete ?? choiceCompleter(member?.choices);
    }
  }

  return undefined;
}

const completeCommand = defineCommand(
  "__complete",
  {
    description: "Print the values of a complete function, one per line",
    hidden: true,
  },
  (cmd) =>
    cmd
      .args(
        {
          name: "address",
          type: "string",
          required: true,
        },
        {
          name: "rest",
          type: "string",
          variadic: true,
        },
      )
      .action(async ({ args, rootCommand, stdout }) => {
        const completer = completerAt(rootCommand, args.address);

        if (!completer) return;

        const [word = "", ...context] = args.rest;

        const values = await runWithCompletionContext(context, () => completer(word));

        const seen = new Set<string>();

        for (const value of values ?? []) {
          if (!value || /[\r\n\t]/.test(value) || seen.has(value)) continue;

          seen.add(value);

          stdout(value);
        }
      }),
);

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

export const completion = defineExtension("kask:completion")
  .owns({
    args: { complete: validateCompleteArg },
    flags: { complete: validateCompleteFlag },
  })
  .factory((ext) =>
    ext.add(completionCommand, completeCommand).build(async ({ snapshot }) =>
      (await renderAll(snapshot)).map((file) => ({
        ...file,
        path: `completions/${file.path}`,
      })),
    ),
  );
