import { resolve } from "node:path";

import { filter, input } from "@crustjs/prompts";
import { bold, cyan, dim, green, yellow } from "@crustjs/style";
import { defineCommand } from "crustjs";

import { resolveVaultRef } from "../core/addressing";
import { KaskError } from "../core/errors";
import { runStep } from "../core/progress";
import { formatTerminalValue, sanitizeTerminalLine, sanitizeTerminalText } from "../core/text";
import { readProjectLock } from "../project/io";
import { getOwn } from "../schemas";
import { readVaultLock } from "../vault/catalog";
import {
  activeSkillIds,
  flattenVaultSkills,
  inspectVaultSkill,
  searchVaultSkills,
} from "../vault/query";
import { completeVaultGroups, completeVaultSkills } from "./complete";
import { canGuide, truncateHint } from "./interactive";
import { displayPath, displayRepo, formatRows, plural } from "./output";

function groupIdenticalSkills(
  skills: ReadonlyArray<{ id: string; repoKey: string; treeDigest: string; description: string }>,
) {
  const firstIdByDigest = new Map<string, string>();
  const alsoIn = new Map<string, string[]>();

  for (const s of skills) {
    const firstId = firstIdByDigest.get(s.treeDigest);

    if (firstId === undefined) {
      firstIdByDigest.set(s.treeDigest, s.id);
    } else {
      alsoIn.set(firstId, [...(alsoIn.get(firstId) ?? []), displayRepo(s.repoKey)]);
    }
  }

  return {
    isFirst: (s: { id: string; treeDigest: string }) => firstIdByDigest.get(s.treeDigest) === s.id,
    describe: (s: { id: string; description: string }) => {
      const sources = alsoIn.get(s.id);

      return sources ? `also in ${sources.join(", ")} · ${s.description}` : s.description;
    },
  };
}

export const listCommand = defineCommand(
  "list",
  {
    aliases: ["ls"],
    description: "List repositories and skills stored in the local vault",
  },
  (cmd) =>
    cmd
      .args({
        name: "group",
        type: "string",
        complete: (typed) => completeVaultGroups(typed),
        description: "Optional repository or owner filter",
      })
      .action(async ({ args }) => {
        const { vault, skills } = await runStep(
          "Loading vault catalog",
          async () => {
            const loaded = await readVaultLock();

            return { vault: loaded, skills: flattenVaultSkills(loaded, args.group) };
          },
          {
            delayMs: 120,
            done: (res) =>
              res.skills.length === 0
                ? Object.keys(res.vault.repos).length === 0
                  ? "Vault is empty"
                  : "No matching skills"
                : `Loaded ${plural(res.skills.length, "skill")}`,
          },
        );

        if (skills.length === 0) {
          return {
            count: 0,
            repos: Object.keys(vault.repos).sort(),
            skills: [] as typeof skills,
          };
        }

        return {
          count: skills.length,
          repos: [...new Set(skills.map((s) => s.repoKey))].sort(),
          skills,
        };
      })
      .print((result, { stdout }) => {
        if (result.skills.length === 0) {
          stdout(dim("Vault is empty. Add skills with `kask add <owner>/<repo>`."));

          return;
        }

        const identicalSkills = groupIdenticalSkills(result.skills);
        const byRepo = Map.groupBy(result.skills, (s) => s.repoKey);

        stdout(
          [...byRepo]
            .map(([repoKey, repoSkills]) => {
              const shown = repoSkills.filter(identicalSkills.isFirst);
              const identical = repoSkills.length - shown.length;

              const header = `${bold(sanitizeTerminalLine(displayRepo(repoKey)))} ${dim(plural(repoSkills.length, "skill"))}${identical > 0 ? dim(` · ${identical} already listed above`) : ""}`;

              const rows = shown.map((s) => {
                const name = sanitizeTerminalLine(s.name);

                return [
                  s.hasScripts ? `${cyan(name)} ${yellow("scripts")}` : cyan(name),
                  identicalSkills.describe(s),
                ] as const;
              });

              return rows.length > 0 ? `${header}\n${formatRows(rows)}` : header;
            })
            .join("\n\n"),
        );
      }),
);

const searchRankedByResult = new WeakMap<
  object,
  ReadonlyArray<Awaited<ReturnType<typeof searchVaultSkills>>[number] & { active: boolean }>
>();

export const searchCommand = defineCommand(
  "search",
  {
    description:
      "Search skills in the local vault by name, tags, description, repo, or SKILL.md body",
  },
  (cmd) =>
    cmd
      .args({
        name: "query",
        type: "string",
        variadic: true,
        description: "Search query terms (prompts interactively if omitted in a terminal)",
      })
      .flags({
        limit: {
          type: "integer",
          min: 1,
          max: 100,
          default: 20,
          description: "Maximum number of results to return",
        },
        project: {
          type: "path",
          description: "Project whose active skills are marked (defaults to current directory)",
        },
      })
      .action(async ({ args, flags }) => {
        let query = args.query.join(" ").trim();

        if (!query) {
          if (!canGuide(flags)) {
            throw new KaskError("INVALID_ARGS", "Specify search query terms.", {
              hint: "For example: `kask search react`.",
            });
          }

          query = (
            await input({
              message: "Search vault skills",
              validate(value) {
                if (!value.trim()) {
                  throw new Error("Enter a search query.");
                }
              },
            })
          ).trim();
        }

        const vault = await readVaultLock();

        const ranked = await searchVaultSkills(vault, query);

        const activeIds = activeSkillIds(
          flags.project
            ? await readProjectLock(resolve(flags.project))
            : await readProjectLock(process.cwd()).catch(() => null),
        );

        const rankedWithActive = ranked.map((m) => ({ ...m, active: activeIds.has(m.id) }));
        const matches = rankedWithActive.slice(0, flags.limit);
        const result = { query, count: matches.length, matches };

        searchRankedByResult.set(result, rankedWithActive);

        return result;
      })
      .print((result, { flags, stdout }) => {
        if (result.matches.length === 0) {
          stdout(dim(`No vault skills matched "${sanitizeTerminalLine(result.query)}".`));

          return;
        }

        const fullRanked = searchRankedByResult.get(result) ?? result.matches;
        const identicalSkills = groupIdenticalSkills(fullRanked);
        const shown = fullRanked.filter(identicalSkills.isFirst).slice(0, flags.limit);
        const safeNames = shown.map((m) => sanitizeTerminalLine(m.name));
        const nameWidth = Math.max(...safeNames.map((name) => name.length));

        const activeDigests = new Set(fullRanked.filter((m) => m.active).map((m) => m.treeDigest));

        stdout(
          formatRows(
            shown.map((m, index) => [
              `${cyan((safeNames[index] ?? "").padEnd(nameWidth))}  ${dim(sanitizeTerminalLine(displayRepo(m.repoKey)))}${activeDigests.has(m.treeDigest) ? `  ${green("active")}` : ""}`,
              m.snippet && m.matchedFields.every((f) => f === "body")
                ? m.snippet
                : identicalSkills.describe(m),
            ]),
            0,
          ),
        );
      }),
);

export const inspectCommand = defineCommand(
  "inspect",
  {
    description: "Inspect a vault skill's frontmatter, files, digest, and optional SKILL.md body",
    examples: [
      "kask inspect",
      "kask inspect vercel-labs/agent-skills#web-design-guidelines --body",
    ],
  },
  (cmd) =>
    cmd
      .args({
        name: "ref",
        type: "string",
        complete: (typed) => completeVaultSkills(typed),
        description:
          "Skill reference (<owner>/<repo>#<skill> or unambiguous shorthand; opens interactive picker if omitted in a terminal)",
      })
      .flags({
        body: {
          type: "boolean",
          aliases: ["full"],
          description: "Include the full SKILL.md markdown body",
        },
      })
      .action(async ({ args, flags }) => {
        const vault = await runStep("Loading vault catalog", () => readVaultLock(), {
          delayMs: 120,
          done: "Loaded vault catalog",
        });

        let ref = args.ref;

        if (!ref) {
          if (!canGuide(flags)) {
            throw new KaskError("INVALID_ARGS", "Specify a skill reference to inspect.", {
              hint: "For example: `kask inspect owner/repo#skill`.",
            });
          }

          const allSkills = flattenVaultSkills(vault);

          if (allSkills.length === 0) {
            return { count: 0 };
          }

          ref = await filter({
            message: "Select a vault skill to inspect",
            placeholder: "Type to filter skills...",
            choices: allSkills.map((s) => ({
              label: sanitizeTerminalLine(s.id),
              value: s.id,
              hint: truncateHint(s.description),
            })),
          });
        }

        const resolved = resolveVaultRef(ref, vault);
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
          } else if (names.length > 1 && canGuide(flags)) {
            skillName = await filter({
              message: `Select a skill from ${sanitizeTerminalLine(resolved.repoKey)} to inspect`,
              placeholder: "Type to filter skills...",
              choices: names.map((name) => ({
                label: sanitizeTerminalLine(name),
                value: name,
                hint: truncateHint(getOwn(repoRec.skills, name)?.description ?? ""),
              })),
            });
          } else {
            throw new KaskError(
              "AMBIGUOUS_REF",
              `"${ref}" is a multi-skill repository (${names.join(", ")}).`,
              { hint: `Specify ${resolved.repoKey}#<skill>.` },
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

        return runStep(
          `Inspecting ${displayRepo(resolved.repoKey)}#${skillName}`,
          () =>
            inspectVaultSkill(resolved.repoKey, repoRec, skill, {
              includeBody: flags.body,
            }),
          {
            delayMs: 120,
            done: `Inspected ${displayRepo(resolved.repoKey)}#${skillName}`,
          },
        );
      })
      .print((info, { flags, stdout }) => {
        if (!("id" in info)) {
          stdout(dim("Vault is empty. Add skills with `kask add <owner>/<repo>`."));

          return;
        }

        stdout(`${bold(sanitizeTerminalLine(info.id))}`);

        stdout(`  Description: ${sanitizeTerminalLine(info.description)}`);

        stdout(`  Digest:      ${sanitizeTerminalLine(info.treeDigest)}`);

        stdout(`  Commit:      ${sanitizeTerminalLine(info.commitSha)}`);

        stdout(
          `  Source:      ${formatTerminalValue(info.source)} (${sanitizeTerminalLine(info.ref)}, path: ${formatTerminalValue(info.sourcePath)})`,
        );

        stdout(`  Store path:  ${formatTerminalValue(displayPath(info.treeDir))}`);

        if (info.hasScripts) {
          stdout(
            `  ${yellow("Scripts:")}     ${info.directories.scripts.map(formatTerminalValue).join(", ")}`,
          );
        }

        if (info.directories.references.length > 0) {
          stdout(
            `  References:  ${info.directories.references.map(formatTerminalValue).join(", ")}`,
          );
        }

        if (info.directories.assets.length > 0) {
          stdout(`  Assets:      ${info.directories.assets.map(formatTerminalValue).join(", ")}`);
        }

        if (info.hasNativeInvocationFeatures) {
          stdout(
            `  ${yellow("Native invocation:")} ${info.nativeInvocationReasons.map(sanitizeTerminalLine).join("; ")}`,
          );
        }

        stdout(
          `  Files (${info.files.length}): ${info.files.map((f) => formatTerminalValue(f.path)).join(", ")}`,
        );

        if (flags.body && info.body) {
          stdout("");

          stdout(sanitizeTerminalText(info.body).trimEnd());
        }
      }),
);
