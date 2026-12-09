import { declareOutput, defineCommand } from "@crustjs/core";
import { bold, cyan, dim, green, table, yellow } from "@crustjs/style";
import { runGarbageCollect } from "../project/gc";
import { checkVaultUpdates, removeFromVault, restoreVault, updateVault } from "../vault/maintain";

function shortDigest(digest: string) {
  return digest.startsWith("sha256:") ? digest.slice(0, 19) : digest.slice(0, 12);
}

export const outdatedCommand = defineCommand(
  "outdated",
  {
    description: "Check vault repositories for newer upstream commits without downloading trees",
  },
  (cmd) =>
    cmd
      .args({
        name: "repo",
        type: "string",
        description: "Optional repository to check (defaults to all vault repos)",
      })
      .output(declareOutput<Record<string, unknown>>())
      .action(async ({ args, stdout }) => {
        const results = await checkVaultUpdates(args.repo);

        if (results.length === 0) {
          stdout(dim("No repositories in vault."));

          return { repos: [] };
        }

        const rows = results.map((r) => [
          r.repoKey,
          r.ref,
          r.status,
          r.currentShas.map((s) => s.slice(0, 10)).join(","),
          r.latestSha ? r.latestSha.slice(0, 10) : "-",
        ]);

        stdout(
          table(["Repository", "Ref", "Status", "Pinned", "Upstream"], rows, { border: false }),
        );

        return { repos: results };
      }),
);

export const updateCommand = defineCommand(
  "update",
  {
    description: "Update vault catalog snapshots from upstream without mutating pinned projects",
  },
  (cmd) =>
    cmd
      .args({
        name: "repo",
        type: "string",
        description: "Optional repository to update (defaults to all vault repos)",
      })
      .flags({
        diff: {
          type: "boolean",
          description: "Show file-level changes for updated skills",
        },
        "dry-run": {
          type: "boolean",
          description: "Preview updates without modifying vault-lock.json or store",
        },
        "allow-untrusted": {
          type: "boolean",
          description: "Bypass strict trust policy for this update",
        },
      })
      .output(declareOutput<Record<string, unknown>>())
      .action(async ({ args, flags, stdout, stderr }) => {
        const result = await updateVault(args.repo, {
          diff: flags.diff,
          dryRun: flags["dry-run"],
          allowUntrusted: flags["allow-untrusted"],
        });

        for (const warning of result.warnings) {
          stderr(yellow(`warning: ${warning}`));
        }

        if (result.updates.length === 0) {
          stdout(green("Vault is already up to date."));

          return result;
        }

        const prefix = result.dryRun ? "[dry-run] " : "";

        for (const u of result.updates) {
          const label = `${u.repoKey}#${u.skillName}`;

          if (u.change === "added") {
            stdout(
              `${prefix}${green("+ added")} ${bold(label)} ${dim(shortDigest(u.toDigest ?? ""))}`,
            );
          } else if (u.change === "removed") {
            stdout(`${prefix}${yellow("- removed")} ${bold(label)}`);
          } else {
            stdout(
              `${prefix}${cyan("~ updated")} ${bold(label)} ${dim(shortDigest(u.fromDigest ?? ""))} -> ${dim(shortDigest(u.toDigest ?? ""))}`,
            );

            if (u.fileDiff) {
              for (const f of u.fileDiff.added) stdout(`    ${green("+")} ${f}`);

              for (const f of u.fileDiff.modified) stdout(`    ${cyan("~")} ${f}`);

              for (const f of u.fileDiff.removed) stdout(`    ${yellow("-")} ${f}`);
            }
          }
        }

        stdout(
          dim(
            "Pinned projects were not modified. Run `kask upgrade` inside a project to advance its pins.",
          ),
        );

        return result;
      }),
);

export const removeCommand = defineCommand(
  "remove",
  {
    aliases: ["rm"],
    description: "Remove a repository or skill from the local vault catalog",
  },
  (cmd) =>
    cmd
      .args({
        name: "ref",
        type: "string",
        required: true,
        description: "Repository or skill reference to remove from vault",
      })
      .output(declareOutput<Record<string, unknown>>())
      .action(async ({ args, stdout }) => {
        const result = await removeFromVault(args.ref);

        stdout(
          `${green("Removed")} ${result.removed.length} skill${result.removed.length === 1 ? "" : "s"} from vault catalog: ${result.removed.join(", ")}`,
        );

        stdout(dim("Immutable store trees remain until `kask gc` so pinned projects stay intact."));

        return result;
      }),
);

export const vaultCommand = defineCommand(
  "vault",
  {
    description: "Manage the local kask vault",
  },
  (cmd) =>
    cmd.command(
      "restore",
      {
        description: "Re-hydrate vault store trees and symlinks from vault-lock.json",
      },
      (sub) =>
        sub.output(declareOutput<Record<string, unknown>>()).action(async ({ stdout }) => {
          const result = await restoreVault();

          stdout(
            `${green("Vault restored")}: ${result.restored.length} fetched, ${result.alreadyPresent.length} already present.`,
          );

          return result;
        }),
    ),
);

export const gcCommand = defineCommand(
  "gc",
  {
    description: "Prune unreferenced immutable trees and projections from ~/.kask/store/",
  },
  (cmd) =>
    cmd
      .flags({
        "dry-run": {
          type: "boolean",
          description: "Show what would be pruned without deleting store entries",
        },
        project: {
          type: "path",
          multiple: true,
          description: "Additional project directory(ies) whose pins should be preserved",
        },
      })
      .output(declareOutput<Record<string, unknown>>())
      .action(async ({ flags, stdout }) => {
        const result = await runGarbageCollect({
          dryRun: flags["dry-run"],
          extraProjectDirs: [process.cwd(), ...(flags.project ?? [])],
        });

        const verb = result.dryRun ? "Would prune" : "Pruned";

        stdout(
          `${green(verb)} ${result.prunedTrees.length} tree(s) and ${result.prunedProjections.length} projection(s) (kept ${result.keptTrees} tree(s), ${result.keptProjections} projection(s)).`,
        );

        return result;
      }),
);
