import { declareOutput, defineCommand } from "@crustjs/core";
import { bold, dim, green, red, table, yellow } from "@crustjs/style";
import { runDoctor } from "../project/doctor";
import { getProjectStatus } from "../project/status";
import { installFromLockfile } from "../project/sync";

function shortDigest(digest?: string) {
  if (!digest) return "-";

  return digest.startsWith("sha256:") ? digest.slice(0, 19) : digest.slice(0, 12);
}

export const installCommand = defineCommand(
  "install",
  {
    aliases: ["i"],
    description:
      "Restore project skills cleanly from .agents/skills-lock.json (even with an empty vault)",
  },
  (cmd) =>
    cmd
      .flags({
        frozen: {
          type: "boolean",
          description:
            "Fail if lockfile is missing or tree digests mismatch; never rewrite lockfile",
        },
        global: {
          type: "boolean",
          short: "g",
          description: "Restore global ~/.agents/skills-lock.json",
        },
        project: {
          type: "path",
          description: "Target project directory",
        },
        force: {
          type: "boolean",
          description: "Overwrite unowned or modified destination paths",
        },
      })
      .output(declareOutput<Record<string, unknown>>())
      .action(async ({ flags, stdout, stderr }) => {
        const result = await installFromLockfile({
          projectDir: flags.project,
          global: flags.global,
          frozen: flags.frozen,
          force: flags.force,
        });

        for (const warning of result.warnings) {
          stderr(yellow(`warning: ${warning}`));
        }

        stdout(
          `${green("Installed")} ${result.restored.length} entr${result.restored.length === 1 ? "y" : "ies"} (${result.fetchedTrees.length} fetched into store).`,
        );

        if (result.adapters.length > 0) {
          stdout(dim(`  Adapters linked: ${result.adapters.join(", ")}`));
        }

        return result;
      }),
);

export const statusCommand = defineCommand(
  "status",
  {
    description:
      "Show active project skills, activation modes, linked adapters, and drift vs vault",
  },
  (cmd) =>
    cmd
      .flags({
        global: {
          type: "boolean",
          short: "g",
          description: "Show global ~/.agents/skills status",
        },
        project: {
          type: "path",
          description: "Target project directory",
        },
      })
      .output(declareOutput<Record<string, unknown>>())
      .action(async ({ flags, stdout }) => {
        const report = await getProjectStatus({
          projectDir: flags.project,
          global: flags.global,
        });

        stdout(`${bold("Scope:")} ${report.global ? "~/.agents (global)" : report.scopeRoot}`);

        stdout(
          `${bold("Adapters:")} ${report.adapters.length > 0 ? report.adapters.join(", ") : "none (universal .agents/skills/ only)"}`,
        );

        if (report.entries.length === 0) {
          stdout(dim("No kask-managed skills. Activate skills with `kask use <skill>`."));
        } else {
          const rows = report.entries.map((e) => [
            e.publicName,
            e.kind,
            `${e.mode}/${e.delivery}`,
            e.drift === "in-sync"
              ? green(e.drift)
              : e.drift === "behind-vault"
                ? yellow(e.drift)
                : dim(e.drift),
            shortDigest(e.treeDigest ?? e.projectionDigest),
            e.members
              ? `${e.members.length} members (${e.members.filter((m) => m.promoted).length} promoted)`
              : e.id,
          ]);

          stdout("");

          stdout(
            table(["Name", "Kind", "Mode", "Vault Sync", "Digest", "Source / Details"], rows, {
              border: false,
            }),
          );
        }

        if (report.external.length > 0) {
          stdout("");

          stdout(bold("External (unmanaged):"));

          for (const ext of report.external) {
            const detail =
              ext.kind === "symlink"
                ? `symlink -> ${ext.target}${ext.dangling ? " (dangling)" : ""}`
                : "directory";

            stdout(`  - ${ext.name} (${dim(detail)})`);
          }
        }

        if (report.detectedAgents.length > 0 && report.entries.length > 0) {
          stdout("");

          stdout(dim("Agent discovery notes:"));

          for (const a of report.detectedAgents) {
            stdout(dim(`  - ${a.name} (${a.id}): ${a.discoveryBehavior}`));
          }
        }

        return report;
      }),
);

export const doctorCommand = defineCommand(
  "doctor",
  {
    description:
      "Read-only diagnostic checking spec compliance, dangling links, ownership conflicts, and drift",
  },
  (cmd) =>
    cmd
      .flags({
        global: {
          type: "boolean",
          short: "g",
          description: "Diagnose global ~/.agents/skills scope",
        },
        project: {
          type: "path",
          description: "Target project directory",
        },
      })
      .output(declareOutput<Record<string, unknown>>())
      .action(async ({ flags, stdout, exitCode }) => {
        const report = await runDoctor({
          projectDir: flags.project,
          global: flags.global,
        });

        if (report.issues.length === 0) {
          stdout(
            `${green("Doctor passed")}: checked ${report.summary.checkedSkills} vault skill(s) and ${report.summary.checkedLinks} managed path(s) with no issues.`,
          );
        } else {
          for (const issue of report.issues) {
            const tag =
              issue.severity === "error"
                ? red(`[error:${issue.category}]`)
                : yellow(`[warn:${issue.category}]`);

            stdout(`${tag} ${issue.message}`);
          }

          stdout(
            dim(
              `Summary: ${report.summary.errors} error(s), ${report.summary.warnings} warning(s).`,
            ),
          );
        }

        if (!report.ok) {
          exitCode(1);
        }

        return report;
      }),
);
