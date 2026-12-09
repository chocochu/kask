import { lstat, mkdir, readdir, readFile, symlink, writeFile } from "node:fs/promises";
import { join } from "node:path";
import YAML from "yaml";
import { KaskError } from "../core/errors";
import { createDirSymlink } from "../core/fs";
import { digestToDirName } from "../core/paths";
import {
  extractFrontmatterParts,
  isValidSpecSkillName,
  parseSkillMarkdown,
  recoverUnquotedColonScalars,
  sanitizeSkillName,
} from "../core/spec";
import { assertTreePresent, putProjection } from "../core/store";
import type { PackMemberRecord, RouterStrategy, RuntimeEnv } from "../types";

async function linkTreeEntry(srcAbs: string, relTarget: string, destAbs: string) {
  const st = await lstat(srcAbs);

  if (st.isDirectory()) {
    await createDirSymlink(relTarget, destAbs);

    return;
  }

  await symlink(relTarget, destAbs);
}

export interface RouterProjectionResult {
  digest: string;
  dir: string;
  existed: boolean;
  publicName: string;
  warnings: string[];
}

function escapeSingleLineYaml(value: string) {
  const singleLine = value.replace(/\s+/g, " ").trim();

  return JSON.stringify(singleLine);
}

export function updateSkillFrontmatter(rawSkillMd: string, updates: Record<string, unknown>) {
  const hasBom = rawSkillMd.startsWith("\uFEFF");
  const normalized = hasBom ? rawSkillMd.slice(1) : rawSkillMd;
  const parts = extractFrontmatterParts(normalized);

  if (!parts.hasFrontmatter) {
    const doc = new YAML.Document(updates);
    const fm = doc.toString().trimEnd();

    return `${hasBom ? "\uFEFF" : ""}---\n${fm}\n---\n${normalized}`;
  }

  let doc = YAML.parseDocument(parts.rawFrontmatter);

  if (doc.errors.length > 0) {
    const recovered = recoverUnquotedColonScalars(parts.rawFrontmatter);

    if (recovered.fixedKeys.length > 0) {
      doc = YAML.parseDocument(recovered.text);
    }
  }

  if (doc.errors.length > 0 || !doc.contents || !YAML.isMap(doc.contents)) {
    const parsed = parseSkillMarkdown(normalized).parsed;
    const baseData = parsed ? { ...parsed.frontmatter, ...updates } : updates;
    const fallback = new YAML.Document(baseData);

    return `${hasBom ? "\uFEFF" : ""}---\n${fallback.toString().trimEnd()}\n---\n${parts.body}`;
  }

  for (const [key, value] of Object.entries(updates)) {
    doc.set(key, value);
  }

  const nextFm = doc.toString().trimEnd();

  return `${hasBom ? "\uFEFF" : ""}---\n${nextFm}\n---\n${parts.body}`;
}

export function mergeOpenAiYamlDisableImplicit(existingYaml?: string) {
  if (!existingYaml || existingYaml.trim() === "") {
    return "policy:\n  allow_implicit_invocation: false\n";
  }

  const doc = YAML.parseDocument(existingYaml);

  if (doc.errors.length > 0 || !doc.contents || !YAML.isMap(doc.contents)) {
    const fresh = new YAML.Document({
      policy: { allow_implicit_invocation: false },
    });

    return fresh.toString();
  }

  const existingPolicyNode = doc.get("policy", true);

  if (YAML.isMap(existingPolicyNode)) {
    existingPolicyNode.set("allow_implicit_invocation", false);
  } else if (YAML.isAlias(existingPolicyNode)) {
    const resolved = existingPolicyNode.resolve(doc);

    const resolvedJs =
      resolved && YAML.isMap(resolved) ? (resolved.toJSON() as Record<string, unknown>) : {};

    doc.set("policy", { ...resolvedJs, allow_implicit_invocation: false });
  } else {
    doc.set("policy", { allow_implicit_invocation: false });
  }

  const out = doc.toString();

  return out.endsWith("\n") ? out : `${out}\n`;
}

export interface RouterMemberInput {
  name: string;
  treeDigest: string;
  description?: string;
}

async function readMemberSummary(member: RouterMemberInput, env: RuntimeEnv) {
  const treeDir = await assertTreePresent(member.treeDigest, env);

  const raw = await readFile(join(treeDir, "SKILL.md"), "utf8");

  const { parsed } = parseSkillMarkdown(raw);

  return {
    description: member.description || parsed?.frontmatter.description || `Skill ${member.name}`,
    hasNativeInvocationFeatures: parsed?.hasNativeInvocationFeatures ?? false,
    nativeInvocationReasons: parsed?.nativeInvocationReasons ?? [],
  };
}

export async function buildGeneratedRouterProjection(options: {
  publicName: string;
  repoLabel: string;
  members: ReadonlyArray<RouterMemberInput>;
  env?: RuntimeEnv | undefined;
}) {
  const env = options.env ?? process.env;

  const publicName = isValidSpecSkillName(options.publicName)
    ? options.publicName
    : sanitizeSkillName(options.publicName);

  const sortedMembers = [...options.members].sort((a, b) =>
    a.name < b.name ? -1 : a.name > b.name ? 1 : 0,
  );

  const warnings: string[] = [];
  const memberSummaries: Array<{ name: string; treeDigest: string; description: string }> = [];

  for (const member of sortedMembers) {
    const info = await readMemberSummary(member, env);

    memberSummaries.push({
      name: member.name,
      treeDigest: member.treeDigest,
      description: info.description,
    });

    if (info.hasNativeInvocationFeatures) {
      warnings.push(
        `Member "${member.name}" uses native invocation-only features (${info.nativeInvocationReasons.join("; ")}) that direct file reading does not trigger. Consider activating it flat or promoting it (\`kask use ${options.repoLabel}#${member.name}\`).`,
      );
    }
  }

  const namesList = memberSummaries.map((m) => m.name).join(", ");
  let description = `Router pack for ${options.repoLabel} skills (${namesList}). Read this navigator to locate and load the relevant sub-skill from ./kask-skills/<name>/SKILL.md.`;

  if (description.length > 1024) {
    description = `Router pack for ${options.repoLabel} (${memberSummaries.length} skills). Read this navigator to locate and load the relevant sub-skill from ./kask-skills/<name>/SKILL.md.`;
  }

  const lines: string[] = [
    "---",
    `name: ${publicName}`,
    `description: ${escapeSingleLineYaml(description)}`,
    "metadata:",
    "  kask-projection: router",
    "  kask-projection-strategy: generate",
    '  kask-projection-version: "1"',
    `  kask-source: ${escapeSingleLineYaml(options.repoLabel)}`,
    "---",
    "",
    `# ${publicName} Skill Router`,
    "",
    `This pack routes requests across ${memberSummaries.length} skills from \`${options.repoLabel}\`.`,
    "Select the matching skill below and read its full instructions at the listed relative path before executing the task.",
    "",
    "## Available Skills",
    "",
    "| Skill | Description | Path |",
    "| --- | --- | --- |",
  ];

  for (const m of memberSummaries) {
    const oneLineDesc = m.description.replace(/\s+/g, " ").replaceAll("|", "\\|").trim();

    lines.push(`| \`${m.name}\` | ${oneLineDesc} | \`./kask-skills/${m.name}/SKILL.md\` |`);
  }

  lines.push("");

  const skillMdContent = lines.join("\n");

  const stored = await putProjection(async (stageDir) => {
    await writeFile(join(stageDir, "SKILL.md"), skillMdContent, "utf8");

    const subDir = join(stageDir, "kask-skills");

    await mkdir(subDir, { recursive: true });

    for (const m of memberSummaries) {
      const relTarget = `../../../trees/${digestToDirName(m.treeDigest)}`;

      await createDirSymlink(relTarget, join(subDir, m.name));
    }
  }, env);

  return {
    ...stored,
    publicName,
    warnings,
  } satisfies RouterProjectionResult;
}

export async function buildUpstreamRouterProjection(options: {
  publicName: string;
  repoLabel: string;
  upstreamRouterMember: RouterMemberInput;
  members: ReadonlyArray<RouterMemberInput>;
  env?: RuntimeEnv | undefined;
}) {
  const env = options.env ?? process.env;

  const routerTreeDir = await assertTreePresent(options.upstreamRouterMember.treeDigest, env);

  const routerDirName = digestToDirName(options.upstreamRouterMember.treeDigest);

  const topEntries = (await readdir(routerTreeDir)).sort();

  if (topEntries.includes("kask-skills")) {
    throw new KaskError(
      "COLLISION",
      `Upstream router skill "${options.upstreamRouterMember.name}" already contains a "kask-skills" entry; cannot safely project with --pack=upstream.`,
      { details: { upstreamRouter: options.upstreamRouterMember.name } },
    );
  }

  const publicName = isValidSpecSkillName(options.publicName)
    ? options.publicName
    : sanitizeSkillName(options.publicName);

  const otherMembers = options.members
    .filter((m) => m.name !== options.upstreamRouterMember.name)
    .sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));

  const warnings: string[] = [];
  const memberSummaries: Array<{ name: string; treeDigest: string; description: string }> = [];

  for (const m of otherMembers) {
    const info = await readMemberSummary(m, env);

    memberSummaries.push({
      name: m.name,
      treeDigest: m.treeDigest,
      description: info.description,
    });

    if (info.hasNativeInvocationFeatures) {
      warnings.push(
        `Member "${m.name}" uses native invocation-only features (${info.nativeInvocationReasons.join("; ")}) that direct file reading does not trigger. Consider activating it flat or promoting it (\`kask use ${options.repoLabel}#${m.name}\`).`,
      );
    }
  }

  const originalSkillMd = await readFile(join(routerTreeDir, "SKILL.md"), "utf8");

  const parsedOriginal = parseSkillMarkdown(originalSkillMd).parsed;

  let baseSkillMd = originalSkillMd;

  if (parsedOriginal && parsedOriginal.frontmatter.name !== publicName) {
    baseSkillMd = updateSkillFrontmatter(originalSkillMd, { name: publicName });
  }

  const indexLines = [
    "<!-- kask:router-index -->",
    "## Local Skill Paths (kask)",
    "",
    ...memberSummaries.map(
      (m) =>
        `- \`${m.name}\`: ${m.description.replace(/\s+/g, " ").trim()} — \`./kask-skills/${m.name}/SKILL.md\``,
    ),
    "<!-- /kask:router-index -->",
    "",
  ];

  const trimmedBase = baseSkillMd.replace(/\s+$/, "");
  const combinedSkillMd = `${trimmedBase}\n\n${indexLines.join("\n")}`;

  const stored = await putProjection(async (stageDir) => {
    for (const entry of topEntries) {
      if (entry === "SKILL.md") continue;

      await linkTreeEntry(
        join(routerTreeDir, entry),
        `../../trees/${routerDirName}/${entry}`,
        join(stageDir, entry),
      );
    }

    await writeFile(join(stageDir, "SKILL.md"), combinedSkillMd, "utf8");

    const subDir = join(stageDir, "kask-skills");

    await mkdir(subDir, { recursive: true });

    for (const m of memberSummaries) {
      await createDirSymlink(
        `../../../trees/${digestToDirName(m.treeDigest)}`,
        join(subDir, m.name),
      );
    }
  }, env);

  return {
    ...stored,
    publicName,
    warnings,
  } satisfies RouterProjectionResult;
}

export async function buildRouterProjection(options: {
  strategy: RouterStrategy;
  publicName: string;
  repoLabel: string;
  members: ReadonlyArray<PackMemberRecord>;
  upstreamRouterSkill?: string | null;
  env?: RuntimeEnv;
}) {
  if (options.strategy === "upstream") {
    const routerName = options.upstreamRouterSkill;

    const routerMember = routerName
      ? options.members.find((m) => m.name === routerName)
      : undefined;

    if (!routerMember) {
      throw new KaskError(
        "NOT_FOUND",
        `Cannot build --pack=upstream projection for "${options.repoLabel}": no upstream router skill was detected or specified.`,
      );
    }

    return buildUpstreamRouterProjection({
      publicName: options.publicName,
      repoLabel: options.repoLabel,
      upstreamRouterMember: routerMember,
      members: options.members,
      env: options.env,
    });
  }

  return buildGeneratedRouterProjection({
    publicName: options.publicName,
    repoLabel: options.repoLabel,
    members: options.members,
    env: options.env,
  });
}

export async function buildAliasProjection(options: {
  treeDigest: string;
  publicName: string;
  env?: RuntimeEnv;
}) {
  const env = options.env ?? process.env;

  const treeDir = await assertTreePresent(options.treeDigest, env);

  const treeDirName = digestToDirName(options.treeDigest);

  const rawSkillMd = await readFile(join(treeDir, "SKILL.md"), "utf8");

  const patchedSkillMd = updateSkillFrontmatter(rawSkillMd, { name: options.publicName });

  const topEntries = (await readdir(treeDir)).sort();

  return putProjection(async (stageDir) => {
    for (const entry of topEntries) {
      if (entry === "SKILL.md") continue;

      await linkTreeEntry(
        join(treeDir, entry),
        `../../trees/${treeDirName}/${entry}`,
        join(stageDir, entry),
      );
    }

    await writeFile(join(stageDir, "SKILL.md"), patchedSkillMd, "utf8");
  }, env);
}

export async function buildManualProjection(options: {
  treeDigest: string;
  publicName?: string;
  env?: RuntimeEnv;
}) {
  const env = options.env ?? process.env;

  const treeDir = await assertTreePresent(options.treeDigest, env);

  const treeDirName = digestToDirName(options.treeDigest);

  const rawSkillMd = await readFile(join(treeDir, "SKILL.md"), "utf8");

  const updates: Record<string, unknown> = { "disable-model-invocation": true };

  if (options.publicName) {
    const parsed = parseSkillMarkdown(rawSkillMd).parsed;

    if (parsed && parsed.frontmatter.name !== options.publicName) {
      updates.name = options.publicName;
    }
  }

  const patchedSkillMd = updateSkillFrontmatter(rawSkillMd, updates);

  const topEntries = (await readdir(treeDir)).sort();

  const hasAgentsDir = topEntries.includes("agents");

  let existingOpenAiYaml: string | undefined;
  let agentsSiblings: string[] = [];

  if (hasAgentsDir) {
    const agentsPath = join(treeDir, "agents");

    const st = await lstat(agentsPath);

    if (st.isDirectory()) {
      const entries = (await readdir(agentsPath)).sort();

      agentsSiblings = entries.filter((e) => e !== "openai.yaml");

      if (entries.includes("openai.yaml")) {
        existingOpenAiYaml = await readFile(join(agentsPath, "openai.yaml"), "utf8");
      }
    }
  }

  const mergedOpenAiYaml = mergeOpenAiYamlDisableImplicit(existingOpenAiYaml);

  return putProjection(async (stageDir) => {
    for (const entry of topEntries) {
      if (entry === "SKILL.md" || entry === "agents") continue;

      await linkTreeEntry(
        join(treeDir, entry),
        `../../trees/${treeDirName}/${entry}`,
        join(stageDir, entry),
      );
    }

    await writeFile(join(stageDir, "SKILL.md"), patchedSkillMd, "utf8");

    const stageAgentsDir = join(stageDir, "agents");

    await mkdir(stageAgentsDir, { recursive: true });

    for (const sibling of agentsSiblings) {
      await linkTreeEntry(
        join(treeDir, "agents", sibling),
        `../../../trees/${treeDirName}/agents/${sibling}`,
        join(stageAgentsDir, sibling),
      );
    }

    await writeFile(join(stageAgentsDir, "openai.yaml"), mergedOpenAiYaml, "utf8");
  }, env);
}
