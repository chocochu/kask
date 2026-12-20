import { declareResult, defineCommand } from "crustjs";

import { resolveVaultRef } from "../core/addressing";
import { mapWithConcurrency } from "../core/concurrency";
import { KaskError } from "../core/errors";
import { truncateCodePoints, truncateSkillDescription } from "../core/spec";
import { readProjectLock } from "../project/io";
import { getOwn } from "../schemas";
import type { RuntimeEnv } from "../types";
import { readVaultLock } from "../vault/catalog";
import {
  activeSkillIds,
  flattenVaultSkills,
  inspectVaultSkill,
  searchVaultSkills,
} from "../vault/query";
import { assertAllowedProjectDir } from "./boundary";
import type { KaskSkillsService } from "./skills/source";

const URI_CHECK_CONCURRENCY = 8;
const MAX_MCP_MATCHED_TERM_LENGTH = 128;

export function createVaultMcpTools(
  allowedRoots: ReadonlyArray<string>,
  skillsService: KaskSkillsService,
  env: RuntimeEnv,
) {
  const vaultListTool = defineCommand(
    "vault_list",
    {
      description: "List skills stored in the local kask vault (compact summaries)",
      mcp: {
        title: "List Vault Skills",
        readOnlyHint: true,
        openWorldHint: false,
      },
    },
    (cmd) =>
      cmd
        .flags({
          group: {
            type: "string",
            description: "Optional repository or owner filter (e.g. vercel-labs/agent-skills)",
          },
        })
        .result(declareResult<Record<string, unknown>>())
        .action(async ({ flags }) => {
          const vault = await readVaultLock(env);

          const skills = flattenVaultSkills(vault, flags.group);

          const enriched = await mapWithConcurrency(skills, URI_CHECK_CONCURRENCY, async (s) => {
            const skillUri = await skillsService.resolveServableVaultUri(
              s.repoKey,
              s.name,
              s.treeDigest,
            );

            return {
              id: s.id,
              name: s.name,
              repoKey: s.repoKey,
              ...(skillUri !== undefined ? { skillUri } : {}),
              description: truncateSkillDescription(s.description),
              treeDigest: s.treeDigest,
              hasScripts: s.hasScripts,
              hasNativeInvocationFeatures: s.hasNativeInvocationFeatures,
            };
          });

          return {
            count: skills.length,
            repos: [...new Set(skills.map((s) => s.repoKey))].sort(),
            skills: enriched,
          };
        }),
  );

  const vaultSearchTool = defineCommand(
    "vault_search",
    {
      description:
        "Search local kask vault skills by name, tags, description, repository, and SKILL.md body. Terms are OR-combined and ranked, so pass every synonym and technology you care about in one query (e.g. `react motion animation framer spring`). Results include matched terms and a body snippet; pass `projectDir` to flag skills already active in that project.",
      mcp: {
        title: "Search Vault Skills",
        readOnlyHint: true,
        openWorldHint: false,
      },
    },
    (cmd) =>
      cmd
        .flags({
          query: {
            type: "string",
            required: true,
            description: "Search terms (OR-combined; include synonyms and related technologies)",
          },
          projectDir: {
            type: "string",
            description:
              "Project directory (within --allow-root) whose active skills are flagged in results",
          },
          limit: {
            type: "integer",
            min: 1,
            max: 100,
            default: 20,
            description: "Maximum number of matches to return",
          },
        })
        .result(declareResult<Record<string, unknown>>())
        .action(async ({ flags }) => {
          let activeIds = new Set<string>();

          if (flags.projectDir) {
            const canonicalDir = await assertAllowedProjectDir(flags.projectDir, allowedRoots, env);

            await skillsService.observeProject(canonicalDir);

            activeIds = activeSkillIds(await readProjectLock(canonicalDir));
          }

          const vault = await readVaultLock(env);

          const matches = await searchVaultSkills(vault, flags.query, {
            limit: flags.limit,
            env,
          });

          const enriched = await mapWithConcurrency(matches, URI_CHECK_CONCURRENCY, async (m) => {
            const vaultSkill = getOwn(getOwn(vault.repos, m.repoKey)?.skills, m.name);

            const skillUri = vaultSkill
              ? await skillsService.resolveServableVaultUri(
                  m.repoKey,
                  m.name,
                  vaultSkill.treeDigest,
                )
              : undefined;

            return {
              id: m.id,
              name: m.name,
              repoKey: m.repoKey,
              ...(skillUri !== undefined ? { skillUri } : {}),
              description: truncateSkillDescription(m.description),
              score: m.score,
              matchedFields: m.matchedFields,
              matchedTerms: [
                ...new Set(
                  m.matchedTerms.map((term) =>
                    truncateCodePoints(term, MAX_MCP_MATCHED_TERM_LENGTH),
                  ),
                ),
              ],
              ...(m.snippet ? { snippet: m.snippet } : {}),
              ...(flags.projectDir ? { active: activeIds.has(m.id) } : {}),
              hasScripts: m.hasScripts,
            };
          });

          return {
            query: flags.query,
            count: matches.length,
            matches: enriched,
          };
        }),
  );

  const vaultInspectTool = defineCommand(
    "vault_inspect",
    {
      description:
        "Inspect a vault skill's metadata, files (scripts/references/assets), digest, and optional SKILL.md body",
      mcp: {
        title: "Inspect Vault Skill",
        readOnlyHint: true,
        openWorldHint: false,
      },
    },
    (cmd) =>
      cmd
        .flags({
          ref: {
            type: "string",
            required: true,
            description: "Skill reference (<owner>/<repo>#<skill> or unambiguous shorthand)",
          },
          includeBody: {
            type: "boolean",
            default: false,
            description: "Include full SKILL.md markdown body",
          },
        })
        .result(declareResult<Record<string, unknown>>())
        .action(async ({ flags }) => {
          const vault = await readVaultLock(env);

          const resolved = resolveVaultRef(flags.ref, vault, {
            ...(allowedRoots[0] !== undefined ? { cwd: allowedRoots[0] } : {}),
            env,
          });

          const repoRec = getOwn(vault.repos, resolved.repoKey);

          if (!repoRec) {
            throw new KaskError(
              "NOT_FOUND",
              `Repository "${resolved.repoKey}" was not found in the local vault.`,
            );
          }

          let skillName = resolved.skillName;

          if (!skillName) {
            const names = Object.keys(repoRec.skills).sort();

            if (names.length === 1 && names[0] !== undefined) {
              skillName = names[0];
            } else {
              throw new KaskError(
                "AMBIGUOUS_REF",
                `"${flags.ref}" is a multi-skill repo (${names.join(", ")}). Pass "${resolved.repoKey}#<skill>".`,
              );
            }
          }

          const skill = getOwn(repoRec.skills, skillName);

          if (!skill) {
            throw new KaskError(
              "NOT_FOUND",
              `Skill "${resolved.repoKey}#${skillName}" was not found in the local vault.`,
            );
          }

          const [inspected, skillUri] = await Promise.all([
            inspectVaultSkill(resolved.repoKey, repoRec, skill, {
              includeBody: flags.includeBody,
              env,
            }),
            skillsService.resolveServableVaultUri(resolved.repoKey, skillName, skill.treeDigest),
          ]);

          return {
            ...inspected,
            ...(skillUri !== undefined ? { skillUri } : {}),
          };
        }),
  );

  return [vaultListTool, vaultSearchTool, vaultInspectTool] as const;
}
