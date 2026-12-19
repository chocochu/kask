import { declareOutput, defineCommand } from "@crustjs/core";
import { confirmation } from "@crustjs/extensions";
import { bold, dim, green, yellow } from "@crustjs/style";
import { applyImplode, planImplode } from "../setup/implode";
import { detectInstall, runPackageManager } from "../setup/self-update";
import { displayPath } from "./output";

const LEFTOVER_HINTS: Record<string, string> = {
  source: "kask is running from a source checkout; delete that checkout to remove the CLI.",
  unknown: "Could not tell how kask was installed; remove the CLI with that package manager.",
};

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
      .output(declareOutput<Record<string, unknown>>())
      .action(async ({ flags, ctx, stdout, stderr }) => {
        const { steps, warnings } = await planImplode();

        const install = await detectInstall();

        const dryRun = flags["dry-run"] === true;
        const uninstall = install.uninstallCommand?.join(" ") ?? null;

        const result = {
          dryRun,
          removed: steps.map(({ path, what }) => ({ path, what })),
          warnings,
          install: { method: install.method, uninstallCommand: uninstall, uninstalled: false },
        };

        for (const w of warnings) stderr(yellow(`warning: ${w}`));

        const rows = [
          ...steps.map((s) => [displayPath(s.path), s.what] as const),
          ...(uninstall ? [["kask CLI", `via ${uninstall}`] as const] : []),
        ];

        const width = Math.max(0, ...rows.map(([label]) => label.length));
        const lines = rows.map(([label, what]) => `  ${label.padEnd(width)}  ${dim(what)}`);

        if (lines.length === 0) {
          stdout("Nothing to remove.");

          return result;
        }

        const write = dryRun ? stdout : stderr;

        write(bold(dryRun ? "[dry-run] kask implode would remove:" : "kask implode will remove:"));

        for (const line of lines) write(line);

        if (dryRun) return result;

        const ask = await ctx.confirm;

        await ask("Remove kask and everything listed above?");

        await applyImplode(steps);

        if (install.uninstallCommand) {
          await runPackageManager(install.uninstallCommand, process.env, "UNINSTALL_FAILED");
        }

        stdout(green("kask has been removed."));

        stdout(
          dim(
            "Skill lockfiles were kept: reinstall kask and run `kask install` to restore a project's skills.",
          ),
        );

        const hint = LEFTOVER_HINTS[install.method];

        if (hint) stdout(dim(hint));

        return { ...result, install: { ...result.install, uninstalled: uninstall !== null } };
      }),
);
