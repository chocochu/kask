import { declareOutput, defineCommand } from "@crustjs/core";
import { bold, dim, table, yellow } from "@crustjs/style";
import { resolveVaultRef } from "../core/addressing";
import { readVaultLock } from "../vault/catalog";
import { flattenVaultSkills, inspectVaultSkill, searchVaultSkills } from "../vault/query";

function shortDigest(digest: string) {
  return digest.startsWith("sha256:") ? digest.slice(0, 19) : digest.slice(0, 12);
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
        description: "Optional repository or owner filter",
      })
      .output(declareOutput<Record<string, unknown>>())
      .action(async ({ args, stdout }) => {
        const vault = await readVaultLock();

        const skills = flattenVaultSkills(vault, args.group);

        if (skills.length === 0) {
          stdout(dim("Vault is empty. Add skills with `kask add <owner>/<repo>`."));

          return { count: 0, repos: Object.keys(vault.repos).sort(), skills: [] };
        }

        const rows = skills.map((s) => [
          s.id,
          shortDigest(s.treeDigest),
          s.hasScripts ? "scripts" : "-",
          s.description.length > 68 ? `${s.description.slice(0, 65)}...` : s.description,
        ]);

        stdout(table(["Skill", "Digest", "Flags", "Description"], rows, { border: false }));

        return {
          count: skills.length,
          repos: [...new Set(skills.map((s) => s.repoKey))].sort(),
          skills,
        };
      }),
);

export const searchCommand = defineCommand(
  "search",
  {
    description: "Search skills in the local vault by name, description, repo, or tags",
  },
  (cmd) =>
    cmd
      .args({
        name: "query",
        type: "string",
        required: true,
        variadic: true,
        description: "Search query terms",
      })
      .flags({
        limit: {
          type: "integer",
          min: 1,
          max: 100,
          default: 20,
          description: "Maximum number of results to return",
        },
      })
      .output(declareOutput<Record<string, unknown>>())
      .action(async ({ args, flags, stdout }) => {
        const query = args.query.join(" ");

        const vault = await readVaultLock();

        const matches = searchVaultSkills(vault, query, { limit: flags.limit });

        if (matches.length === 0) {
          stdout(dim(`No vault skills matched "${query}".`));

          return { query, count: 0, matches: [] };
        }

        const rows = matches.map((m) => [
          m.id,
          String(m.score),
          m.matchedFields.join(","),
          m.description.length > 64 ? `${m.description.slice(0, 61)}...` : m.description,
        ]);

        stdout(table(["Skill", "Score", "Matched", "Description"], rows, { border: false }));

        return { query, count: matches.length, matches };
      }),
);

export const inspectCommand = defineCommand(
  "inspect",
  {
    description: "Inspect a vault skill's frontmatter, files, digest, and optional SKILL.md body",
  },
  (cmd) =>
    cmd
      .args({
        name: "ref",
        type: "string",
        required: true,
        description: "Skill reference (<owner>/<repo>#<skill> or unambiguous shorthand)",
      })
      .flags({
        body: {
          type: "boolean",
          aliases: ["full"],
          description: "Include the full SKILL.md markdown body",
        },
      })
      .output(declareOutput<Record<string, unknown>>())
      .action(async ({ args, flags, stdout }) => {
        const vault = await readVaultLock();

        const resolved = resolveVaultRef(args.ref, vault);
        const repoRec = vault.repos[resolved.repoKey];

        if (!repoRec) {
          throw new Error(`Repository "${resolved.repoKey}" was not found in the local vault.`);
        }

        let skillName = resolved.skillName;

        if (!skillName) {
          const names = Object.keys(repoRec.skills).sort();

          if (names.length === 1 && names[0] !== undefined) {
            skillName = names[0];
          } else {
            throw new Error(
              `"${args.ref}" is a multi-skill repository (${names.join(", ")}). Specify ${resolved.repoKey}#<skill>.`,
            );
          }
        }

        const skill = repoRec.skills[skillName];

        if (!skill) {
          throw new Error(
            `Skill "${resolved.repoKey}#${skillName}" was not found in the local vault.`,
          );
        }

        const info = await inspectVaultSkill(resolved.repoKey, repoRec, skill, {
          includeBody: flags.body,
        });

        stdout(`${bold(info.id)}`);

        stdout(`  Description: ${info.description}`);

        stdout(`  Digest:      ${info.treeDigest}`);

        stdout(`  Commit:      ${info.commitSha}`);

        stdout(`  Source:      ${info.source} (${info.ref}, path: ${info.sourcePath})`);

        stdout(`  Store path:  ${info.treeDir}`);

        if (info.hasScripts) {
          stdout(`  ${yellow("Scripts:")}     ${info.directories.scripts.join(", ")}`);
        }

        if (info.directories.references.length > 0) {
          stdout(`  References:  ${info.directories.references.join(", ")}`);
        }

        if (info.directories.assets.length > 0) {
          stdout(`  Assets:      ${info.directories.assets.join(", ")}`);
        }

        if (info.hasNativeInvocationFeatures) {
          stdout(`  ${yellow("Native invocation:")} ${info.nativeInvocationReasons.join("; ")}`);
        }

        stdout(`  Files (${info.files.length}): ${info.files.map((f) => f.path).join(", ")}`);

        if (flags.body && info.body) {
          stdout("");

          stdout(info.body.trimEnd());
        }

        return info;
      }),
);
