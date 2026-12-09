import { declareOutput, defineCommand } from "@crustjs/core";
import { nextSteps } from "@crustjs/extensions";
import { canPrompt, multifilter } from "@crustjs/prompts";
import type {} from "@crustjs/prompts/extension";
import { bold, cyan, dim, green, yellow } from "@crustjs/style";
import { KaskError } from "../core/errors";
import { useTargets } from "../project/use";
import { addToVault } from "../vault/add";
import { useCommand } from "./activate";
import { inspectCommand } from "./browse";
import { isJsonOutput, truncateHint } from "./interactive";
import type { RouterStrategy } from "../types";

function shortDigest(digest: string) {
  return digest.startsWith("sha256:") ? digest.slice(0, 19) : digest.slice(0, 12);
}

export const addCommand = defineCommand(
  "add",
  {
    description: "Fetch a skill repository or local skill directory into the passive vault",
    examples: [
      "kask add vercel-labs/agent-skills",
      "kask add anthropics/skills -s frontend-design --use",
      "kask add anthropics/skills --pick",
      "kask add ./local-skill --use",
    ],
  },
  (cmd) =>
    cmd
      .use(nextSteps)
      .args({
        name: "source",
        type: "string",
        required: true,
        prompt: "Skill repository (owner/repo, git URL) or local path",
        description:
          "Repository (owner/repo, host/owner/repo, git URL) or local path, optionally @ref and #skill",
      })
      .flags({
        skill: {
          type: "string",
          short: "s",
          multiple: true,
          description: "Specific skill name(s) to fetch from the repository",
        },
        all: {
          type: "boolean",
          description: "Fetch all skills in the repository and follow new skills on update",
        },
        pick: {
          type: "boolean",
          description: "Interactively pick which skills to fetch from a multi-skill repository",
        },
        use: {
          type: "boolean",
          short: "u",
          description:
            "Also activate the added skill(s) in the current project (or globally with -g)",
        },
        global: {
          type: "boolean",
          short: "g",
          description: "Also activate globally in ~/.agents/skills/ (implies --use)",
        },
        copy: {
          type: "boolean",
          description: "Materialize copied skill directories when activating with --use",
        },
        flat: {
          type: "boolean",
          description: "Activate whole repo as individual flat skills when combined with --use",
        },
        pack: {
          type: "boolean",
          description:
            "Activate whole repo as a router pack (--pack=generate or --pack=upstream) when combined with --use",
        },
        "pack-strategy": {
          type: "string",
          choices: ["generate", "upstream"] as const,
          description: "Router pack strategy (generate or upstream)",
        },
        manual: {
          type: "boolean",
          description:
            "Wrap skill to disable model auto-invocation (explicit user invocation only) when combined with --use",
        },
        name: {
          type: "string",
          description: "Override public skill or router pack name when activating with --use",
        },
        project: {
          type: "path",
          description: "Target project directory when activating with --use",
        },
        "allow-untrusted": {
          type: "boolean",
          description: "Bypass strict trust policy for this source",
        },
        force: {
          type: "boolean",
          description: "Overwrite unowned or modified files if activating with --use",
        },
      })
      .output(declareOutput<Record<string, unknown>>())
      .action(async ({ args, flags, ctx, stdout, stderr }) => {
        if (!flags.use && !flags.global) {
          const activationOnlyFlags = [
            flags.copy ? "--copy" : null,
            flags.flat ? "--flat" : null,
            flags.pack ? "--pack" : null,
            flags["pack-strategy"] ? "--pack-strategy" : null,
            flags.manual ? "--manual" : null,
            flags.name ? "--name" : null,
            flags.project ? "--project" : null,
            flags.force ? "--force" : null,
          ].filter((f): f is string => f !== null);

          if (activationOnlyFlags.length > 0) {
            throw new KaskError(
              "INVALID_ARGS",
              `Flag(s) ${activationOnlyFlags.join(", ")} only apply when activating skills. Combine them with --use (or -g).`,
            );
          }
        }

        if (flags.pick) {
          if (isJsonOutput(flags)) {
            throw new KaskError(
              "INVALID_ARGS",
              "`--pick` is interactive and cannot be combined with `--json`. Pass `-s <skill>` or `--all` instead.",
            );
          }

          if (!canPrompt()) {
            throw new KaskError(
              "INVALID_ARGS",
              "`--pick` requires an interactive terminal (TTY). Pass `-s <skill>` or `--all` instead.",
            );
          }
        }

        const result = await addToVault(args.source, {
          skills: flags.skill,
          all: flags.all,
          allowUntrusted: flags["allow-untrusted"],
          pickSkills: flags.pick
            ? async (available) =>
                multifilter({
                  message: `Select skills to add from ${args.source}`,
                  placeholder: "Type to filter skills...",
                  choices: available.map((s) => ({
                    label: s.name,
                    value: s.name,
                    hint: truncateHint(s.description),
                  })),
                  required: true,
                })
            : undefined,
        });

        for (const warning of result.warnings) {
          stderr(yellow(`warning: ${warning}`));
        }

        stdout(
          `${green("Added")} ${bold(result.repoKey)} (${result.addedSkills.length} skill${result.addedSkills.length === 1 ? "" : "s"}, selection: ${Array.isArray(result.selection) ? result.selection.join(", ") : result.selection})`,
        );

        for (const s of result.addedSkills) {
          stdout(`  ${cyan(s.name)} ${dim(shortDigest(s.treeDigest))} — ${s.description}`);
        }

        let activation: Awaited<ReturnType<typeof useTargets>> | undefined;

        if (flags.use || flags.global) {
          const targets =
            result.selection === "all" && !flags.skill?.length
              ? [result.repoKey]
              : result.addedSkills.map((s) => `${result.repoKey}#${s.name}`);

          const packOpt: boolean | RouterStrategy | undefined = flags["pack-strategy"]
            ? flags["pack-strategy"]
            : flags.pack
              ? true
              : undefined;

          activation = await useTargets(targets, {
            projectDir: flags.project,
            global: flags.global,
            copy: flags.copy,
            flat: flags.flat,
            pack: packOpt,
            manual: flags.manual,
            name: flags.name,
            force: flags.force,
          });

          for (const warning of activation.warnings) {
            stderr(yellow(`warning: ${warning}`));
          }

          stdout(
            `${green("Activated")} ${activation.activated.length} entr${activation.activated.length === 1 ? "y" : "ies"} in ${activation.global ? "~/.agents/skills" : activation.scopeRoot}`,
          );
        } else if (!isJsonOutput(flags)) {
          const steps = await ctx.nextSteps;

          const scriptedSkill = result.addedSkills.find((s) => s.hasScripts);

          if (scriptedSkill) {
            steps.add(
              inspectCommand,
              { args: { ref: `${result.repoKey}#${scriptedSkill.name}` } },
              "Review bundled scripts before activating",
            );
          }

          if (result.addedSkills.length > 1 && result.selection === "all") {
            steps.add(
              useCommand,
              { args: { targets: [result.repoKey] }, flags: { pack: true } },
              "Activate this repository in a project as a router pack",
            );
          } else if (result.addedSkills[0]) {
            steps.add(
              useCommand,
              { args: { targets: [`${result.repoKey}#${result.addedSkills[0].name}`] } },
              "Activate in the current project",
            );
          }
        }

        return {
          ...result,
          ...(activation ? { activation } : {}),
        };
      }),
);
