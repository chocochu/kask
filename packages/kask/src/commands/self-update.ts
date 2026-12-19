import { declareOutput, defineCommand } from "@crustjs/core";
import { bold, dim, green, yellow } from "@crustjs/style";
import { throwIfAborted } from "../core/errors";
import { reportProgress, runStep } from "../core/progress";
import {
  detectInstall,
  fetchLatestVersion,
  isUpToDate,
  runPackageManager,
  unsupportedInstallError,
} from "../setup/self-update";

export function createSelfUpdateCommand(currentVersion: string) {
  return defineCommand(
    "self-update",
    {
      description: "Update kask itself using the package manager it was installed with",
      examples: ["kask self-update", "kask self-update --dry-run"],
    },
    (cmd) =>
      cmd
        .flags({
          "dry-run": {
            type: "boolean",
            description: "Show the detected install method and update command without running it",
          },
        })
        .output(declareOutput<Record<string, unknown>>())
        .action(async ({ flags, stdout, stderr, signal }) => {
          const { install, latestVersion, checkWarning } = await runStep(
            "Checking installed kask",
            async () => {
              reportProgress("detecting package manager");

              const detected = await detectInstall(process.env, signal);

              if (!detected.command) {
                throw unsupportedInstallError(detected.method, detected.entryPath);
              }

              reportProgress("checking npm registry for latest version");

              let warning: string | null = null;

              const latest = await fetchLatestVersion(signal).catch((error: unknown) => {
                throwIfAborted(signal);

                warning = `warning: could not check the latest version (${error instanceof Error ? error.message : String(error)}); updating anyway.`;

                return null;
              });

              return { install: detected, latestVersion: latest, checkWarning: warning };
            },
            {
              done: (res) =>
                res.latestVersion
                  ? `Latest kask version is ${res.latestVersion}`
                  : "Checked kask installation",
            },
          );

          throwIfAborted(signal);

          if (checkWarning) stderr(yellow(checkWarning));

          if (!install.command) throw unsupportedInstallError(install.method, install.entryPath);

          const result = {
            method: install.method,
            entryPath: install.entryPath,
            command: install.command,
            currentVersion,
            latestVersion,
            dryRun: flags["dry-run"] === true,
            updated: false,
          };

          if (latestVersion && isUpToDate(currentVersion, latestVersion)) {
            stdout(green(`kask ${currentVersion} is already up to date.`));

            return result;
          }

          const target = latestVersion ? `${currentVersion} -> ${latestVersion}` : currentVersion;
          const commandLine = install.command.join(" ");

          if (result.dryRun) {
            stdout(
              `[dry-run] Would update kask ${target} via ${install.method}: ${bold(commandLine)}`,
            );

            return result;
          }

          throwIfAborted(signal);

          stderr(dim(`Updating kask ${target} via ${install.method}: ${commandLine}`));

          await runPackageManager(install.command, process.env, "SELF_UPDATE_FAILED", signal);

          stdout(green(`Updated kask${latestVersion ? ` to ${latestVersion}` : ""}.`));

          return { ...result, updated: true };
        }),
  );
}
