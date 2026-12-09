import { declareOutput, defineCommand } from "@crustjs/core";
import { bold, cyan, dim, green, yellow } from "@crustjs/style";
import { syncProject } from "../project/sync";
import { unuseTargets } from "../project/unuse";
import { useTargets } from "../project/use";
import type { RouterStrategy } from "../types";

function shortDigest(digest?: string) {
  if (!digest) return "-";

  return digest.startsWith("sha256:") ? digest.slice(0, 19) : digest.slice(0, 12);
}

export const useCommand = defineCommand(
  "use",
  {
    description:
      "Activate vault skills, repositories, or @presets in the current project (or globally with -g)",
    examples: [
      "kask use vercel-labs/agent-skills#web-design-guidelines",
      "kask use anthropics/skills --pack",
      "kask use @frontend",
    ],
  },
  (cmd) =>
    cmd
      .args({
        name: "targets",
        type: "string",
        required: true,
        variadic: true,
        description: "Skill refs, repo refs, or @preset names to activate",
      })
      .flags({
        pack: {
          type: "boolean",
          description: "Activate repo as a router pack (--pack=generate or --pack=upstream)",
        },
        "pack-strategy": {
          type: "string",
          choices: ["generate", "upstream"] as const,
          description: "Router pack strategy (generate or upstream)",
        },
        flat: {
          type: "boolean",
          description: "Activate whole repo as individual flat skills",
        },
        manual: {
          type: "boolean",
          description:
            "Wrap skill to disable model auto-invocation (disable-model-invocation & agents/openai.yaml)",
        },
        copy: {
          type: "boolean",
          description: "Materialize self-contained copied directories instead of symlinks",
        },
        promote: {
          type: "boolean",
          default: true,
          description:
            "Keep previously active flat skills promoted top-level (pass --no-promote to fold them into the pack)",
        },
        "into-pack": {
          type: "boolean",
          description: "Add skill inside a router pack without promoting it top-level",
        },
        name: {
          type: "string",
          description: "Override the public skill or router pack directory name",
        },
        global: {
          type: "boolean",
          short: "g",
          description: "Activate in global ~/.agents/skills/ instead of the current project",
        },
        project: {
          type: "path",
          description: "Target project directory (defaults to current working directory)",
        },
        force: {
          type: "boolean",
          description: "Overwrite unowned or modified destination paths",
        },
      })
      .output(declareOutput<Record<string, unknown>>())
      .action(async ({ args, flags, stdout, stderr }) => {
        const packOpt: boolean | RouterStrategy | undefined = flags["pack-strategy"]
          ? flags["pack-strategy"]
          : flags.pack
            ? true
            : undefined;

        const result = await useTargets(args.targets, {
          projectDir: flags.project,
          global: flags.global,
          pack: packOpt,
          flat: flags.flat,
          manual: flags.manual,
          copy: flags.copy,
          noPromote: !flags.promote,
          intoPack: flags["into-pack"],
          name: flags.name,
          force: flags.force,
        });

        for (const warning of result.warnings) {
          stderr(yellow(`warning: ${warning}`));
        }

        stdout(
          `${green("Installed")} ${result.activated.length} entr${result.activated.length === 1 ? "y" : "ies"} in ${result.global ? "~/.agents/skills" : result.scopeRoot}:`,
        );

        for (const item of result.activated) {
          const extras =
            item.promotedMembers && item.promotedMembers.length > 0
              ? ` (promoted: ${item.promotedMembers.join(", ")})`
              : "";

          stdout(
            `  ${cyan(item.publicName)} [${item.mode}/${item.delivery}] -> ${dim(item.path)}${extras}`,
          );
        }

        if (result.adapters.length > 0) {
          stdout(`  Adapters linked: ${result.adapters.join(", ")}`);
        } else {
          stdout(dim("  Adapters linked: none (universal .agents/skills/ only)"));
        }

        for (const note of result.agentNotes) {
          if (note.triggers.length > 0) {
            stdout(
              dim(
                `  Prompt pickers: ${note.triggers.map((t) => `${t.agent} (${t.trigger})`).join(", ")}`,
              ),
            );
          }

          for (const line of note.notes) {
            stdout(dim(`  Note: ${line}`));
          }
        }

        return result;
      }),
);

export const unuseCommand = defineCommand(
  "unuse",
  {
    description: "Deactivate skills or router packs from the current project (or globally with -g)",
  },
  (cmd) =>
    cmd
      .args({
        name: "targets",
        type: "string",
        required: true,
        variadic: true,
        description: "Skill names, canonical IDs, or repo refs to deactivate",
      })
      .flags({
        unpromote: {
          type: "boolean",
          description: "Remove top-level promotion while keeping the skill inside its router pack",
        },
        "from-pack": {
          type: "boolean",
          description: "Remove the member skill from its router pack",
        },
        global: {
          type: "boolean",
          short: "g",
          description: "Deactivate from global ~/.agents/skills/",
        },
        project: {
          type: "path",
          description: "Target project directory",
        },
        force: {
          type: "boolean",
          description: "Remove even if destination was modified on disk",
        },
      })
      .output(declareOutput<Record<string, unknown>>())
      .action(async ({ args, flags, stdout }) => {
        const result = await unuseTargets(args.targets, {
          projectDir: flags.project,
          global: flags.global,
          unpromote: flags.unpromote,
          fromPack: flags["from-pack"],
          force: flags.force,
        });

        stdout(`${green("Deactivated")}: ${result.deactivated.join(", ")}`);

        if (result.removedPaths.length > 0) {
          stdout(dim(`  Removed paths: ${result.removedPaths.join(", ")}`));
        }

        return result;
      }),
);

export const upgradeCommand = defineCommand(
  "upgrade",
  {
    description:
      "Advance project pinned digests to match the latest vault catalog and rebuild packs",
  },
  (cmd) =>
    cmd
      .flags({
        diff: {
          type: "boolean",
          description: "Show file-level changes for updated skills",
        },
        "dry-run": {
          type: "boolean",
          description: "Preview pin upgrades without modifying the project",
        },
        global: {
          type: "boolean",
          short: "g",
          description: "Upgrade global ~/.agents/skills-lock.json",
        },
        project: {
          type: "path",
          description: "Target project directory",
        },
        force: {
          type: "boolean",
          description: "Overwrite locally modified destinations",
        },
      })
      .output(declareOutput<Record<string, unknown>>())
      .action(async ({ flags, stdout, stderr }) => {
        const result = await syncProject({
          projectDir: flags.project,
          global: flags.global,
          diff: flags.diff,
          dryRun: flags["dry-run"],
          force: flags.force,
        });

        for (const warning of result.warnings) {
          stderr(yellow(`warning: ${warning}`));
        }

        if (result.changes.length === 0) {
          stdout(green("Project skills are already up to date with the vault."));

          return result;
        }

        const prefix = flags["dry-run"] ? "[dry-run] " : "";

        for (const ch of result.changes) {
          stdout(
            `${prefix}${cyan("~")} ${bold(ch.publicName)} ${dim(shortDigest(ch.fromDigest))} -> ${dim(shortDigest(ch.toDigest))}`,
          );

          if (ch.fileDiff) {
            for (const f of ch.fileDiff.added) stdout(`    ${green("+")} ${f}`);

            for (const f of ch.fileDiff.modified) stdout(`    ${cyan("~")} ${f}`);

            for (const f of ch.fileDiff.removed) stdout(`    ${yellow("-")} ${f}`);
          }
        }

        return result;
      }),
);
