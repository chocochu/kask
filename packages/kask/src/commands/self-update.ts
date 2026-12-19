import { bold, dim, green, yellow } from "@crustjs/style";
import { defineCommand } from "crustjs";

import { throwIfAborted } from "../core/errors";
import { reportProgress, runStep } from "../core/progress";
import {
  detectInstall,
  fetchLatestVersion,
  isUpToDate,
  runPackageManager,
  unsupportedInstallError,
} from "../setup/self-update";
import { isJsonOutput } from "./interactive";

export interface SelfUpdateResult {
  readonly method: string;
  readonly entryPath: string;
  readonly command: ReadonlyArray<string>;
  readonly currentVersion: string;
  readonly latestVersion: string | null;
  readonly dryRun: boolean;
  readonly updated: boolean;
}

export function formatSelfUpdateResult(result: SelfUpdateResult) {
  if (result.updated) {
    return green(`Updated kask${result.latestVersion ? ` to ${result.latestVersion}` : ""}.`);
  }

  if (result.latestVersion && isUpToDate(result.currentVersion, result.latestVersion)) {
    return green(`kask ${result.currentVersion} is already up to date.`);
  }

  if (result.dryRun) {
    const target = result.latestVersion
      ? `${result.currentVersion} -> ${result.latestVersion}`
      : result.currentVersion;

    return `[dry-run] Would update kask ${target} via ${result.method}: ${bold(result.command.join(" "))}`;
  }

  return green(`kask ${result.currentVersion} is already up to date.`);
}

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
        .action(async ({ flags, stderr, signal }) => {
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

          if (checkWarning && !isJsonOutput(flags)) stderr(yellow(checkWarning));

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
            return result;
          }

          if (result.dryRun) {
            return result;
          }

          const target = latestVersion ? `${currentVersion} -> ${latestVersion}` : currentVersion;
          const commandLine = install.command.join(" ");

          throwIfAborted(signal);

          if (!isJsonOutput(flags)) {
            stderr(dim(`Updating kask ${target} via ${install.method}: ${commandLine}`));
          }

          await runPackageManager(install.command, process.env, "SELF_UPDATE_FAILED", signal);

          return { ...result, updated: true };
        })
        .print(formatSelfUpdateResult),
  );
}
