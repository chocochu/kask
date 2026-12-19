import { readFile } from "node:fs/promises";
import { join } from "node:path";

import { declareResult, defineCommand } from "crustjs";

import { getProjectStatus } from "../project/status";
import { unuseTargets } from "../project/unuse";
import { useTargets } from "../project/use";
import type { RouterStrategy, RuntimeEnv } from "../types";
import { assertAllowedProjectDir } from "./boundary";
import type { KaskSkillsService } from "./skills/source";

export function createProjectMcpTools(
  allowedRoots: ReadonlyArray<string>,
  skillsService: KaskSkillsService,
  env: RuntimeEnv,
) {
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
        .result(declareResult<Record<string, unknown>>())
        .action(async ({ flags }) => {
          const canonicalDir = await assertAllowedProjectDir(flags.projectDir, allowedRoots, env);

          const [status, skillUris] = await Promise.all([
            getProjectStatus({ projectDir: canonicalDir, env }),
            skillsService.resolveProjectSkillUris(canonicalDir),
          ]);

          return {
            projectDir: status.scopeRoot,
            hasLockfile: status.hasLockfile,
            filesystem: {
              canonicalSkillsDir: join(status.scopeRoot, ".agents", "skills"),
              adaptersLinked: status.adapters,
              entries: status.entries.map((e) => {
                const skillUri = skillUris.byEntryKey.get(`${e.kind}:${e.publicName}`);

                const members = e.members?.map((m) => {
                  const memberUri = skillUris.byMemberId.get(`${e.id}#${m.name}`);

                  return memberUri ? { ...m, skillUri: memberUri } : m;
                });

                return {
                  id: e.id,
                  publicName: e.publicName,
                  kind: e.kind,
                  mode: e.mode,
                  delivery: e.delivery,
                  path: e.path,
                  ...(skillUri ? { skillUri } : {}),
                  drift: e.drift,
                  treeDigest: e.treeDigest,
                  projectionDigest: e.projectionDigest,
                  ...(members !== undefined ? { members } : {}),
                };
              }),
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
            description:
              "Materialize copied skill directories instead of symlinks (defaults to config defaults.copy)",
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
        .result(declareResult<Record<string, unknown>>())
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

          await skillsService.invalidateProject(canonicalDir);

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

          const skillUris = await skillsService.resolveProjectSkillUris(canonicalDir);

          return {
            projectDir: res.scopeRoot,
            filesystem: {
              installed: res.activated.map((item) => {
                const skillUri =
                  item.kind === "pack" && item.id.includes("#")
                    ? skillUris.byMemberId.get(item.id)
                    : skillUris.byEntryKey.get(`${item.kind}:${item.publicName}`);

                return skillUri ? { ...item, skillUri } : item;
              }),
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
        destructiveHint: true,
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
        .result(declareResult<Record<string, unknown>>())
        .action(async ({ flags }) => {
          const canonicalDir = await assertAllowedProjectDir(flags.projectDir, allowedRoots, env);

          const res = await unuseTargets(flags.targets, {
            projectDir: canonicalDir,
            unpromote: flags.unpromote,
            fromPack: flags.fromPack,
            env,
          });

          await skillsService.invalidateProject(canonicalDir);

          return {
            projectDir: res.scopeRoot,
            deactivated: res.deactivated,
            removedPaths: res.removedPaths,
          };
        }),
  );

  return [projectStatusTool, projectUseTool, projectUnuseTool] as const;
}
