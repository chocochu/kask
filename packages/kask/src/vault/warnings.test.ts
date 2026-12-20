import { describe, expect, test } from "bun:test";

import { formatLongDescriptionWarning } from "../core/spec";
import {
  formatAddScriptsWarnings,
  formatSkillFrontmatterWarnings,
  formatUpdateScriptsWarnings,
} from "./warnings";

describe("vault warning grouping", () => {
  test("preserves single-skill messages and groups repetitive frontmatter and scripts warnings", () => {
    const repo = "github.com/acme/repo";

    const leadingWarn =
      "SKILL.md has leading blank lines or HTML comments before YAML frontmatter; place --- on the first line for strict Agent Skills compliance.";

    expect(formatAddScriptsWarnings(repo, [])).toEqual([]);

    expect(formatAddScriptsWarnings(repo, ["solo"])).toEqual([
      `Skill "${repo}#solo" contains a scripts/ directory; inspect scripts with \`kask inspect ${repo}#solo\`.`,
    ]);

    expect(formatAddScriptsWarnings(repo, ["s1", "s2", "s3", "s4", "s5", "s6"])).toEqual([
      `6 skills in "${repo}" contain a scripts/ directory (s1, s2, s3, s4, s5 (+1 more)); inspect scripts with \`kask inspect ${repo}#<skill>\`.`,
    ]);

    expect(
      formatUpdateScriptsWarnings(repo, [
        ["new", ["a"]],
        ["updated", ["b", "c"]],
      ]),
    ).toEqual([
      `Skill "${repo}#a" contains scripts/ (new); review before syncing.`,
      `2 skills in "${repo}" contain scripts/ (updated): b, c; review before syncing.`,
    ]);

    expect(
      formatSkillFrontmatterWarnings(repo, [
        {
          name: "solo",
          warnings: [
            "Skill contains a scripts/ directory; review scripts before running.",
            formatLongDescriptionWarning(1400),
          ],
        },
      ]),
    ).toEqual([`Skill "${repo}#solo": ${formatLongDescriptionWarning(1400)}`]);

    expect(
      formatSkillFrontmatterWarnings(repo, [
        { name: "s1", warnings: [formatLongDescriptionWarning(1300), leadingWarn] },
        { name: "s2", warnings: [formatLongDescriptionWarning(2500), leadingWarn] },
        { name: "s3", warnings: [formatLongDescriptionWarning(1800)] },
        { name: "s4", warnings: [formatLongDescriptionWarning(1900)] },
        { name: "s5", warnings: [formatLongDescriptionWarning(2100)] },
        { name: "s6", warnings: [formatLongDescriptionWarning(1700)] },
      ]),
    ).toEqual([
      `6 skills in "${repo}" have SKILL.md frontmatter \`description\` exceeding 1024 characters (up to 2500): s1, s2, s3, s4, s5 (+1 more); keep descriptions to at most 1024 for strict Agent Skills compliance.`,
      `2 skills in "${repo}" (s1, s2): ${leadingWarn}`,
    ]);
  });
});
