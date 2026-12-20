import { afterEach, describe, expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { mkdir, mkdtemp, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { ProtocolError, ResourceNotFoundError } from "@modelcontextprotocol/server";
import { DIRECTORY_MIME_TYPE, SKILL_LIMITS } from "@modelcontextprotocol/server/ext/skills";

import { computeTreeDigest } from "../../core/digest";
import { loadSkillFromDirectory, type LoadSkillResult, readVerifiedSkillFile } from "./loader";

const tempDirs: string[] = [];

async function makeTempDir(prefix: string) {
  const dir = await mkdtemp(join(tmpdir(), prefix));

  tempDirs.push(dir);

  return dir;
}

function expectedSha256(bytes: Uint8Array) {
  return `sha256:${createHash("sha256").update(bytes).digest("hex")}`;
}

function unwrapLoaded(result: LoadSkillResult) {
  if (!result.ok) {
    throw new Error(`Expected loaded skill, got error: ${result.reason}`);
  }

  return result.loaded;
}

afterEach(async () => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();

    if (dir) {
      await rm(dir, { recursive: true, force: true });
    }
  }
});

describe("MCP skill directory loader", () => {
  test("loads text and binary resources, skips dotfiles, verifies storeTree digest, and catches tampering", async () => {
    const root = await makeTempDir("kask-loader-");

    const treesRoot = join(root, "trees");
    const skillDir = join(treesRoot, "sha256-demo");

    await mkdir(join(skillDir, "references"), { recursive: true });

    await mkdir(join(skillDir, "assets"), { recursive: true });

    await mkdir(join(skillDir, ".hidden"), { recursive: true });

    const skillMd = [
      "---",
      "name: demo-skill",
      "description: Demonstrates text and binary skill resources",
      "---",
      "",
      "# Demo Skill",
      "",
    ].join("\n");

    const guideMd = "# Guide\n\nFollow the steps.\n";
    const binaryPng = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0xff, 0xfe]);

    await writeFile(join(skillDir, "SKILL.md"), skillMd);

    await writeFile(join(skillDir, "references", "guide.md"), guideMd);

    await writeFile(join(skillDir, "assets", "pixel.png"), binaryPng);

    await writeFile(join(skillDir, ".env"), "SECRET=1");

    await writeFile(join(skillDir, ".hidden", "notes.md"), "hidden");

    const treeDigest = await computeTreeDigest(skillDir);

    const rootUri = "skill://vault/github.com/acme/repo/demo-skill";
    const cache = new Map<string, LoadSkillResult>();

    const badDigest = await loadSkillFromDirectory({
      rootUri,
      dir: skillDir,
      policy: { kind: "storeTree", treesRoot, expectedDigest: "sha256:0000" },
    });

    expect(badDigest.ok).toBe(false);

    const res = await loadSkillFromDirectory({
      rootUri,
      dir: skillDir,
      policy: { kind: "storeTree", treesRoot, expectedDigest: treeDigest },
      immutableKey: `tree:${treeDigest}:${rootUri}`,
      cache,
    });

    expect(res.ok).toBe(true);

    const loaded = unwrapLoaded(res);

    expect(loaded.skill.uri).toBe(`${rootUri}/SKILL.md`);
    expect(loaded.skill.frontmatter.name).toBe("demo-skill");

    expect(loaded.skill.resources).toEqual([
      {
        uri: `${rootUri}/SKILL.md`,
        digest: expectedSha256(Buffer.from(skillMd, "utf8")),
        size: Buffer.byteLength(skillMd),
      },
      {
        uri: `${rootUri}/assets/pixel.png`,
        digest: expectedSha256(binaryPng),
        size: binaryPng.byteLength,
      },
      {
        uri: `${rootUri}/references/guide.md`,
        digest: expectedSha256(Buffer.from(guideMd, "utf8")),
        size: Buffer.byteLength(guideMd),
      },
    ]);

    expect(loaded.dirs.get(rootUri)).toEqual([
      {
        uri: `${rootUri}/SKILL.md`,
        name: "SKILL.md",
        mimeType: "text/markdown",
        size: Buffer.byteLength(skillMd),
      },
      { uri: `${rootUri}/assets`, name: "assets", mimeType: DIRECTORY_MIME_TYPE },
      { uri: `${rootUri}/references`, name: "references", mimeType: DIRECTORY_MIME_TYPE },
    ]);

    const cached = await loadSkillFromDirectory({
      rootUri,
      dir: skillDir,
      policy: { kind: "storeTree", treesRoot, expectedDigest: treeDigest },
      immutableKey: `tree:${treeDigest}:${rootUri}`,
      cache,
    });

    expect(cached).toBe(res);

    expect(await readVerifiedSkillFile(loaded, `${rootUri}/references/guide.md`)).toEqual({
      text: guideMd,
      mimeType: "text/markdown",
    });

    expect(await readVerifiedSkillFile(loaded, `${rootUri}/assets/pixel.png`)).toEqual({
      bytes: binaryPng,
      mimeType: "image/png",
    });

    expect(await readVerifiedSkillFile(loaded, `${rootUri}/.env`)).toBeUndefined();

    const dirErr = await readVerifiedSkillFile(loaded, rootUri).then(
      () => null,
      (err: unknown) => err,
    );

    expect(dirErr).toBeInstanceOf(ResourceNotFoundError);

    await writeFile(join(skillDir, "references", "guide.md"), "# Tampered\n");

    const tamperErr = await readVerifiedSkillFile(loaded, `${rootUri}/references/guide.md`).then(
      () => null,
      (err: unknown) => err,
    );

    expect(tamperErr).toBeInstanceOf(ProtocolError);
  });

  test("enforces storeProjection and projectCopy root policies and rejects symlink escapes and DAG fan-out", async () => {
    const root = await makeTempDir("kask-loader-sec-");

    const outsideDir = join(root, "outside");
    const projectionsRoot = join(root, "projections");
    const treesRoot = join(root, "trees");
    const allowedTree = join(treesRoot, "sha256-allowed");
    const otherTree = join(treesRoot, "sha256-other");
    const packDir = join(projectionsRoot, "sha256-pack");
    const projectSkillsRoot = join(root, "project", ".agents", "skills");

    await mkdir(outsideDir, { recursive: true });

    await mkdir(join(allowedTree, "references"), { recursive: true });

    await mkdir(otherTree, { recursive: true });

    await mkdir(join(packDir, "kask-skills"), { recursive: true });

    await mkdir(projectSkillsRoot, { recursive: true });

    await writeFile(join(outsideDir, "secret.txt"), "top-secret");

    await writeFile(
      join(outsideDir, "SKILL.md"),
      "---\nname: evil\ndescription: Escaped skill\n---\n# Evil\n",
    );

    await writeFile(
      join(allowedTree, "SKILL.md"),
      "---\nname: member-a\ndescription: Allowed member\n---\n# Member A\n",
    );

    await writeFile(join(allowedTree, "references", "notes.md"), "Allowed notes");

    await writeFile(join(otherTree, "secret-other.txt"), "wrong-tree");

    await writeFile(
      join(packDir, "SKILL.md"),
      "---\nname: pack-skill\ndescription: Router pack skill\n---\n# Router\n",
    );

    await symlink(allowedTree, join(packDir, "kask-skills", "member-a"));

    await symlink(otherTree, join(packDir, "kask-skills", "member-b"));

    await symlink(join(outsideDir, "secret.txt"), join(packDir, "escape.txt"));

    const allowedTreeDigest = await computeTreeDigest(allowedTree);

    const packUri = "skill://active/proj-12345678/pack-skill";

    const packRes = await loadSkillFromDirectory({
      rootUri: packUri,
      dir: packDir,
      policy: {
        kind: "storeProjection",
        projectionsRoot,
        treesRoot,
        allowedTrees: [{ dir: allowedTree, expectedDigest: allowedTreeDigest }],
      },
    });

    expect(packRes.ok).toBe(true);

    const packLoaded = unwrapLoaded(packRes);

    const uris =
      packLoaded.skill.resources === "dynamic" ? [] : packLoaded.skill.resources.map((r) => r.uri);

    expect(uris).toContain(`${packUri}/SKILL.md`);
    expect(uris).toContain(`${packUri}/kask-skills/member-a/references/notes.md`);
    expect(uris.some((u) => u.includes("member-b"))).toBe(false);
    expect(uris).not.toContain(`${packUri}/escape.txt`);

    await writeFile(join(allowedTree, "references", "notes.md"), "Corrupted notes");

    const corruptedBackingRes = await loadSkillFromDirectory({
      rootUri: packUri,
      dir: packDir,
      policy: {
        kind: "storeProjection",
        projectionsRoot,
        treesRoot,
        allowedTrees: [{ dir: allowedTree, expectedDigest: allowedTreeDigest }],
      },
    });

    expect(corruptedBackingRes.ok).toBe(false);

    await writeFile(join(allowedTree, "references", "notes.md"), "Allowed notes");

    const evilSymlink = join(projectSkillsRoot, "evil");

    await symlink(outsideDir, evilSymlink);

    const projectRoot = join(root, "project");

    const copyEscape = await loadSkillFromDirectory({
      rootUri: "skill://active/proj-12345678/evil",
      dir: evilSymlink,
      policy: { kind: "projectCopy", projectRoot, projectSkillsRoot },
    });

    expect(copyEscape.ok).toBe(false);

    const ancestorEscapeProject = join(root, "ancestor-project");
    const outsideSkills = join(root, "outside-skills");
    const outsideSkillDir = join(outsideSkills, "sneaky");

    await mkdir(join(ancestorEscapeProject, ".agents"), { recursive: true });

    await mkdir(outsideSkillDir, { recursive: true });

    await writeFile(
      join(outsideSkillDir, "SKILL.md"),
      "---\nname: sneaky\ndescription: Escaped via symlinked .agents/skills\n---\n# Sneaky\n",
    );

    await symlink(outsideSkills, join(ancestorEscapeProject, ".agents", "skills"));

    const ancestorEscapeRes = await loadSkillFromDirectory({
      rootUri: "skill://active/proj-12345678/sneaky",
      dir: join(ancestorEscapeProject, ".agents", "skills", "sneaky"),
      policy: {
        kind: "projectCopy",
        projectRoot: ancestorEscapeProject,
        projectSkillsRoot: join(ancestorEscapeProject, ".agents", "skills"),
      },
    });

    expect(ancestorEscapeRes.ok).toBe(false);

    const projEscape = await loadSkillFromDirectory({
      rootUri: "skill://active/proj-12345678/evil",
      dir: evilSymlink,
      policy: {
        kind: "storeProjection",
        projectionsRoot,
        treesRoot,
        allowedTrees: [{ dir: allowedTree, expectedDigest: allowedTreeDigest }],
      },
    });

    expect(projEscape.ok).toBe(false);

    const restoreCache = new Map<string, LoadSkillResult>();
    const missingTreeDir = join(treesRoot, "sha256-restorable");
    const restorableUri = "skill://vault/github.com/acme/repo/member-a";

    const beforeRestore = await loadSkillFromDirectory({
      rootUri: restorableUri,
      dir: missingTreeDir,
      policy: { kind: "storeTree", treesRoot, expectedDigest: allowedTreeDigest },
      immutableKey: `tree:${allowedTreeDigest}:${restorableUri}`,
      cache: restoreCache,
    });

    expect(beforeRestore.ok).toBe(false);

    await mkdir(join(missingTreeDir, "references"), { recursive: true });

    await writeFile(
      join(missingTreeDir, "SKILL.md"),
      "---\nname: member-a\ndescription: Allowed member\n---\n# Member A\n",
    );

    await writeFile(join(missingTreeDir, "references", "notes.md"), "Allowed notes");

    const afterRestore = await loadSkillFromDirectory({
      rootUri: restorableUri,
      dir: missingTreeDir,
      policy: { kind: "storeTree", treesRoot, expectedDigest: allowedTreeDigest },
      immutableKey: `tree:${allowedTreeDigest}:${restorableUri}`,
      cache: restoreCache,
    });

    expect(afterRestore.ok).toBe(true);

    const dagDir = join(root, "dag-skill");

    await mkdir(dagDir, { recursive: true });

    await writeFile(
      join(dagDir, "SKILL.md"),
      "---\nname: dag-skill\ndescription: Symlink fan-out test\n---\n# DAG\n",
    );

    for (let i = 0; i <= 12; i += 1) {
      await mkdir(join(dagDir, `d${i}`), { recursive: true });
    }

    await writeFile(join(dagDir, "d12", "leaf.txt"), "leaf");

    for (let i = 0; i < 12; i += 1) {
      await symlink(`../d${i + 1}`, join(dagDir, `d${i}`, "a"));

      await symlink(`../d${i + 1}`, join(dagDir, `d${i}`, "b"));
    }

    const dagRes = await loadSkillFromDirectory({
      rootUri: "skill://vault/github.com/acme/repo/dag-skill",
      dir: dagDir,
      policy: { kind: "directory" },
    });

    expect(dagRes.ok).toBe(true);

    const dagLoaded = unwrapLoaded(dagRes);

    expect(dagLoaded.skill.resources === "dynamic" ? 0 : dagLoaded.skill.resources.length).toBe(2);
  });

  test("enforces SKILL_LIMITS file cap and rejects non-conforming SDK frontmatter", async () => {
    const root = await makeTempDir("kask-loader-limits-");

    const bigDir = join(root, "big-skill");

    await mkdir(bigDir, { recursive: true });

    await writeFile(
      join(bigDir, "SKILL.md"),
      "---\nname: big-skill\ndescription: Exceeds file limit\n---\n# Big\n",
    );

    for (let i = 0; i < SKILL_LIMITS.files; i += 1) {
      await writeFile(join(bigDir, `f-${i}.txt`), "x");
    }

    const bigRes = await loadSkillFromDirectory({
      rootUri: "skill://vault/github.com/acme/repo/big-skill",
      dir: bigDir,
      policy: { kind: "directory" },
    });

    expect(bigRes.ok).toBe(false);

    const badMetaDir = join(root, "bad-meta");

    await mkdir(badMetaDir, { recursive: true });

    await writeFile(
      join(badMetaDir, "SKILL.md"),
      "---\nname: bad-meta\ndescription: Numeric metadata\nmetadata:\n  version: 2\n---\n# Bad\n",
    );

    const badMetaRes = await loadSkillFromDirectory({
      rootUri: "skill://vault/github.com/acme/repo/bad-meta",
      dir: badMetaDir,
      policy: { kind: "directory" },
    });

    expect(badMetaRes.ok).toBe(false);

    const leadBlankDir = join(root, "lead-blank");

    await mkdir(leadBlankDir, { recursive: true });

    await writeFile(
      join(leadBlankDir, "SKILL.md"),
      "\n---\nname: lead-blank\ndescription: Leading blank line\n---\n# Blank\n",
    );

    const leadBlankRes = await loadSkillFromDirectory({
      rootUri: "skill://vault/github.com/acme/repo/lead-blank",
      dir: leadBlankDir,
      policy: { kind: "directory" },
    });

    expect(leadBlankRes.ok).toBe(false);

    const longDescDir = join(root, "long-desc");

    await mkdir(longDescDir, { recursive: true });

    await writeFile(
      join(longDescDir, "SKILL.md"),
      `---\nname: long-desc\ndescription: "${"x".repeat(1025)}"\n---\n# Long\n`,
    );

    const longDescRes = await loadSkillFromDirectory({
      rootUri: "skill://vault/github.com/acme/repo/long-desc",
      dir: longDescDir,
      policy: { kind: "directory" },
    });

    expect(longDescRes.ok).toBe(false);
  });
});
