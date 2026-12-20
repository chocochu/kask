import { MAX_SKILL_DESCRIPTION_LENGTH, parseLongDescriptionWarningLength } from "../core/spec";

const MAX_GROUPED_WARNING_NAMES = 5;

function formatGroupedSkillNames(names: ReadonlyArray<string>) {
  const shown = names.slice(0, MAX_GROUPED_WARNING_NAMES).join(", ");

  return names.length > MAX_GROUPED_WARNING_NAMES
    ? `${shown} (+${names.length - MAX_GROUPED_WARNING_NAMES} more)`
    : shown;
}

export function formatAddScriptsWarnings(repoKey: string, names: ReadonlyArray<string>) {
  if (names.length === 1 && names[0]) {
    return [
      `Skill "${repoKey}#${names[0]}" contains a scripts/ directory; inspect scripts with \`kask inspect ${repoKey}#${names[0]}\`.`,
    ];
  }

  if (names.length > 1) {
    return [
      `${names.length} skills in "${repoKey}" contain a scripts/ directory (${formatGroupedSkillNames(names)}); inspect scripts with \`kask inspect ${repoKey}#<skill>\`.`,
    ];
  }

  return [];
}

export function formatUpdateScriptsWarnings(
  repoKey: string,
  groups: ReadonlyArray<readonly [label: "new" | "updated", names: ReadonlyArray<string>]>,
) {
  const out: string[] = [];

  for (const [label, names] of groups) {
    if (names.length === 1 && names[0]) {
      out.push(
        `Skill "${repoKey}#${names[0]}" contains scripts/ (${label}); review before syncing.`,
      );
    } else if (names.length > 1) {
      out.push(
        `${names.length} skills in "${repoKey}" contain scripts/ (${label}): ${formatGroupedSkillNames(names)}; review before syncing.`,
      );
    }
  }

  return out;
}

export function formatSkillFrontmatterWarnings(
  repoKey: string,
  entries: ReadonlyArray<{ name: string; warnings: ReadonlyArray<string> }>,
) {
  const longDescItems: Array<{ name: string; length: number; warning: string }> = [];
  const otherGroups = new Map<string, string[]>();

  for (const entry of entries) {
    for (const warning of entry.warnings) {
      if (warning.startsWith("Skill contains a scripts/ directory")) continue;

      const longLength = parseLongDescriptionWarningLength(warning);

      if (longLength !== undefined) {
        longDescItems.push({
          name: entry.name,
          length: longLength,
          warning,
        });

        continue;
      }

      const list = otherGroups.get(warning);

      if (list) list.push(entry.name);
      else otherGroups.set(warning, [entry.name]);
    }
  }

  const out: string[] = [];

  if (longDescItems.length === 1 && longDescItems[0]) {
    out.push(`Skill "${repoKey}#${longDescItems[0].name}": ${longDescItems[0].warning}`);
  } else if (longDescItems.length > 1) {
    const maxLen = Math.max(...longDescItems.map((item) => item.length));
    const names = longDescItems.map((item) => item.name);

    out.push(
      `${longDescItems.length} skills in "${repoKey}" have SKILL.md frontmatter \`description\` exceeding ${MAX_SKILL_DESCRIPTION_LENGTH} characters (up to ${maxLen}): ${formatGroupedSkillNames(names)}; keep descriptions to at most ${MAX_SKILL_DESCRIPTION_LENGTH} for strict Agent Skills compliance.`,
    );
  }

  for (const [warning, names] of otherGroups) {
    if (names.length === 1 && names[0]) {
      out.push(`Skill "${repoKey}#${names[0]}": ${warning}`);
    } else if (names.length > 1) {
      out.push(
        `${names.length} skills in "${repoKey}" (${formatGroupedSkillNames(names)}): ${warning}`,
      );
    }
  }

  return out;
}
