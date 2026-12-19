import { bold, dim, green, yellow } from "@crustjs/style";
import { defineCommand } from "crustjs";
import { confirmation } from "crustjs/extensions";

import { throwIfAborted } from "../core/errors";
import { reportProgress, runStep } from "../core/progress";
import { applyImplode, planImplode } from "../setup/implode";
import { detectInstall, runPackageManager } from "../setup/self-update";
import { isJsonOutput } from "./interactive";
import { displayPath } from "./output";

const LEFTOVER_HINTS: Record<string, string> = {
  source: "kask is running from a source checkout; delete that checkout to remove the CLI.",
  project:
    "kask is installed as a project dependency; remove it with that project's package manager.",
  unknown: "Could not tell how kask was installed; remove the CLI with that package manager.",
};

function formatImplodeLines(
  removed: ReadonlyArray<{ readonly path: string; readonly what: string }>,
  uninstall: string | null,
) {
  const rows = [
    ...removed.map((s) => [displayPath(s.path), s.what] as const),
    ...(uninstall ? [["kask CLI", `via ${uninstall}`] as const] : []),
  ];

  const width = Math.max(0, ...rows.map(([label]) => label.length));

  return rows.map(([label, what]) => `  ${label.padEnd(width)}  ${dim(what)}`);
}

export const implodeCommand = defineCommand(
  "implode",
  {
    description:
      "Uninstall kask: remove its agent integrations, vault skill links, and ~/.kask, then the CLI",
    examples: ["kask implode --dry-run", "kask implode", "kask implode --yes"],
  },
  (cmd) =>
    cmd
      .use(confirmation)
      .flags({
        "dry-run": {
          type: "boolean",
          description: "List what would be removed without changing anything",
        },
      })
      .action(async ({ flags, ctx, stderr, signal }) => {
        const { steps, warnings, install } = await runStep(
          "Scanning kask installation",
          async () => {
            const plan = await planImplode(process.env, signal);

            throwIfAborted(signal);

            reportProgress("detecting CLI install method");

            const detected = await detectInstall(process.env, signal);

            return { ...plan, install: detected };
          },
          { done: "Scanned kask installation" },
        );

        throwIfAborted(signal);

        const dryRun = flags["dry-run"] === true;
        const uninstall = install.uninstallCommand?.join(" ") ?? null;

        const result = {
          dryRun,
          removed: steps.map(({ path, what }) => ({ path, what })),
          warnings,
          install: { method: install.method, uninstallCommand: uninstall, uninstalled: false },
        };

        if (!isJsonOutput(flags)) {
          for (const w of warnings) stderr(yellow(`warning: ${w}`));
        }

        const lines = formatImplodeLines(result.removed, uninstall);

        if (lines.length === 0 || dryRun) {
          return result;
        }

        if (!isJsonOutput(flags)) {
          stderr(bold("kask implode will remove:"));

          for (const line of lines) stderr(line);
        }

        const ask = await ctx.confirm;

        await ask("Remove kask and everything listed above?");

        await applyImplode(steps, signal);

        throwIfAborted(signal);

        if (install.uninstallCommand) {
          await runPackageManager(
            install.uninstallCommand,
            process.env,
            "UNINSTALL_FAILED",
            signal,
          );
        }

        return { ...result, install: { ...result.install, uninstalled: uninstall !== null } };
      })
      .print((result, { stdout }) => {
        const lines = formatImplodeLines(result.removed, result.install.uninstallCommand);

        if (lines.length === 0) {
          stdout("Nothing to remove.");

          return;
        }

        if (result.dryRun) {
          stdout(bold("[dry-run] kask implode would remove:"));

          for (const line of lines) stdout(line);

          return;
        }

        stdout(green("kask has been removed."));

        stdout(
          dim(
            "Skill lockfiles were kept: reinstall kask and run `kask install` to restore a project's skills.",
          ),
        );

        const hint = LEFTOVER_HINTS[result.install.method];

        if (hint) stdout(dim(hint));
      }),
);
