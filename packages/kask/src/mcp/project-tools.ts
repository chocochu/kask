import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { declareOutput, defineCommand } from "@crustjs/core";
import { getProjectStatus } from "../project/status";
import { unuseTargets } from "../project/unuse";
import { useTargets } from "../project/use";
import { suggestSkillsForProject } from "../suggest/index";
import { assertAllowedProjectDir } from "./boundary";
import type { RouterStrategy, RuntimeEnv } from "../types";

export function createProjectMcpTools(allowedRoots: ReadonlyArray<string>, env: RuntimeEnv) {
  const projectStatusTool = defineCommand(
    "project_status",
    {
      description:
        "Show active skills, activation modes, linked adapters, and vault drift for a project",
      mcp: {
        title: "Project Status",
        readOnlyHint: true,
        openWorldHint: false,
      },
    },
    (cmd) =>
      cmd
        .flags({
          projectDir: {
            type: "string",
            description:
              "Target project directory (must be within --allow-root; defaults to first allowed root)",
          },
        })
        .output(declareOutput<Record<string, unknown>>())
        .action(async ({ flags }) => {
          const canonicalDir = await assertAllowedProjectDir(flags.projectDir, allowedRoots, env);

          const status = await getProjectStatus({ projectDir: canonicalDir, env });

          return {
            projectDir: status.scopeRoot,
            hasLockfile: status.hasLockfile,
            filesystem: {
              canonicalSkillsDir: join(status.scopeRoot, ".agents", "skills"),
              adaptersLinked: status.adapters,
              entries: status.entries.map((e) => ({
                id: e.id,
                publicName: e.publicName,
                kind: e.kind,
                mode: e.mode,
                delivery: e.delivery,
                path: e.path,
                drift: e.drift,
                treeDigest: e.treeDigest,
                projectionDigest: e.projectionDigest,
                members: e.members,
              })),
              external: status.external,
            },
            agentPromptPickers: {
              detectedAgents: status.detectedAgents,
              triggers: status.entries.map((e) => ({
                publicName: e.publicName,
                triggers: e.triggers,
              })),
            },
          };
        }),
  );

  const projectUseTool = defineCommand(
    "project_use",
    {
      description:
        "Activate vault skills, repositories, or @presets in an allowed project directory",
      mcp: {
        title: "Activate Project Skills",
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
    },
    (cmd) =>
      cmd
        .flags({
          targets: {
            type: "string",
            multiple: true,
            required: true,
            description: "Skill refs, repo refs, or @presets to activate",
          },
          projectDir: {
            type: "string",
            description:
              "Target project directory (must be within --allow-root; defaults to first allowed root)",
          },
          mode: {
            type: "string",
            choices: ["auto", "flat", "pack", "manual"] as const,
            default: "auto",
            description: "Activation mode (auto, flat, pack, or manual)",
          },
          packStrategy: {
            type: "string",
            choices: ["generate", "upstream"] as const,
            description: "Router pack strategy when mode is pack",
          },
          copy: {
            type: "boolean",
            default: false,
            description: "Materialize copied skill directories instead of symlinks",
          },
          noPromote: {
            type: "boolean",
            default: false,
            description: "Fold previously active flat skills into the router pack",
          },
          intoPack: {
            type: "boolean",
            default: false,
            description: "Add skill inside a router pack without top-level promotion",
          },
          name: {
            type: "string",
            description: "Optional public name override",
          },
          includeContent: {
            type: "boolean",
            default: false,
            description: "Return SKILL.md contents for immediate same-turn use",
          },
        })
        .output(declareOutput<Record<string, unknown>>())
        .action(async ({ flags }) => {
          const canonicalDir = await assertAllowedProjectDir(flags.projectDir, allowedRoots, env);

          let packOpt: boolean | RouterStrategy | undefined;

          if (flags.mode === "pack") {
            packOpt = flags.packStrategy ?? true;
          } else if (flags.packStrategy) {
            packOpt = flags.packStrategy;
          }

          const res = await useTargets(flags.targets, {
            projectDir: canonicalDir,
            pack: packOpt,
            flat: flags.mode === "flat",
            manual: flags.mode === "manual",
            copy: flags.copy,
            noPromote: flags.noPromote,
            intoPack: flags.intoPack,
            name: flags.name,
            env,
          });

          const contents: Record<string, string> = {};

          if (flags.includeContent) {
            for (const item of res.activated) {
              try {
                contents[item.publicName] = await readFile(join(item.path, "SKILL.md"), "utf8");
              } catch {
                continue;
              }
            }
          }

          return {
            projectDir: res.scopeRoot,
            filesystem: {
              installed: res.activated,
              adaptersLinked: res.adapters,
            },
            agentPromptPickers: {
              notes: res.agentNotes,
              sameTurnNotice:
                "Filesystem links/files are installed immediately; agent prompt pickers (/, $) and native invocation flags (context: fork, $ARGUMENTS) remain host-managed.",
            },
            warnings: res.warnings,
            ...(flags.includeContent ? { contents } : {}),
          };
        }),
  );

  const projectUnuseTool = defineCommand(
    "project_unuse",
    {
      description: "Deactivate skills or router packs from an allowed project directory",
      mcp: {
        title: "Deactivate Project Skills",
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
    },
    (cmd) =>
      cmd
        .flags({
          targets: {
            type: "string",
            multiple: true,
            required: true,
            description: "Skill names, canonical IDs, or repo refs to deactivate",
          },
          projectDir: {
            type: "string",
            description: "Target project directory (must be within --allow-root)",
          },
          unpromote: {
            type: "boolean",
            default: false,
            description: "Remove top-level promotion while keeping member in router pack",
          },
          fromPack: {
            type: "boolean",
            default: false,
            description: "Remove member skill from its router pack",
          },
        })
        .output(declareOutput<Record<string, unknown>>())
        .action(async ({ flags }) => {
          const canonicalDir = await assertAllowedProjectDir(flags.projectDir, allowedRoots, env);

          const res = await unuseTargets(flags.targets, {
            projectDir: canonicalDir,
            unpromote: flags.unpromote,
            fromPack: flags.fromPack,
            env,
          });

          return {
            projectDir: res.scopeRoot,
            deactivated: res.deactivated,
            removedPaths: res.removedPaths,
          };
        }),
  );

  const projectSuggestTool = defineCommand(
    "project_suggest",
    {
      description:
        "Scan project manifests (package.json, Cargo.toml, pyproject.toml, go.mod, configs) and recommend matching local vault skills",
      mcp: {
        title: "Suggest Project Skills",
        readOnlyHint: true,
        openWorldHint: false,
      },
    },
    (cmd) =>
      cmd
        .flags({
          projectDir: {
            type: "string",
            description: "Target project directory (must be within --allow-root)",
          },
          limit: {
            type: "integer",
            min: 1,
            max: 50,
            default: 10,
            description: "Maximum number of skill suggestions to return",
          },
        })
        .output(declareOutput<Record<string, unknown>>())
        .action(async ({ flags }) => {
          const canonicalDir = await assertAllowedProjectDir(flags.projectDir, allowedRoots, env);

          const report = await suggestSkillsForProject({
            projectDir: canonicalDir,
            limit: flags.limit,
            env,
          });

          return report;
        }),
  );

  return [projectStatusTool, projectUseTool, projectUnuseTool, projectSuggestTool] as const;
}
