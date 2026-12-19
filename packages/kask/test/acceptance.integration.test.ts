import { afterEach, describe, expect, test } from "bun:test";
import { lstat, mkdir, readFile, readlink, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";

import {
  createBareGitSkillRepo,
  createTestSandbox,
  makeSkillMd,
  type TestSandbox,
} from "./sandbox.test-utils";

const sandboxes: TestSandbox[] = [];

async function makeSandbox() {
  const sb = await createTestSandbox();

  sandboxes.push(sb);

  return sb;
}

afterEach(async () => {
  while (sandboxes.length > 0) {
    const sb = sandboxes.pop()!;

    await sb.cleanup();
  }
});

describe("Phase 1 Acceptance Gate", () => {
  test("Gate 1: two projects pinned to different revisions preserve original Markdown and raw binary bytes independently", async () => {
    const sb = await makeSandbox();

    const binaryV1 = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x00, 0x01, 0x02, 0x03]);
    const binaryV2 = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x00, 0xfe, 0xed, 0xfa]);

    const fixture = await createBareGitSkillRepo(sb.root, "emil-skills", [
      {
        path: "skills/animate/SKILL.md",
        content: makeSkillMd("animate", "Spring animations v1", "# Animate v1\n\nUse springs.\n"),
      },
      {
        path: "skills/animate/assets/curve.bin",
        content: binaryV1,
      },
    ]);

    const projA = await sb.makeProject("proj-a", { git: true });

    const projB = await sb.makeProject("proj-b", { git: true });

    const addRes = await sb.runCli(["add", fixture.bareDir]);

    expect(addRes.exitCode).toBe(0);

    const globalSkillsExists = await lstat(join(sb.home, ".agents", "skills"))
      .then(() => true)
      .catch(() => false);

    expect(globalSkillsExists).toBe(false);

    expect((await sb.runCli(["use", "animate"], { cwd: projA })).exitCode).toBe(0);

    expect((await sb.runCli(["use", "animate"], { cwd: projB })).exitCode).toBe(0);

    await fixture.commitFiles(
      [
        {
          path: "skills/animate/SKILL.md",
          content: makeSkillMd(
            "animate",
            "Spring animations v2",
            "# Animate v2\n\nUpdated physics.\n",
          ),
        },
        {
          path: "skills/animate/assets/curve.bin",
          content: binaryV2,
        },
      ],
      "release v2",
    );

    const checkRes = await sb.runCli(["outdated", "--json"]);

    expect(checkRes.exitCode).toBe(0);

    const checkData = JSON.parse(checkRes.stdout);

    expect(checkData.repos[0].status).toBe("update-available");

    const updRes = await sb.runCli(["update", "--diff", "--json"]);

    expect(updRes.exitCode).toBe(0);

    const updData = JSON.parse(updRes.stdout);

    expect(updData.updates.length).toBe(1);
    expect(updData.updates[0].fileDiff.modified).toContain("SKILL.md");
    expect(updData.updates[0].fileDiff.modified).toContain("assets/curve.bin");

    expect(
      await readFile(join(projA, ".agents", "skills", "animate", "SKILL.md"), "utf8"),
    ).toContain("Animate v1");

    expect(
      await readFile(join(projB, ".agents", "skills", "animate", "SKILL.md"), "utf8"),
    ).toContain("Animate v1");

    const syncB = await sb.runCli(["upgrade", "--diff"], { cwd: projB });

    expect(syncB.exitCode).toBe(0);

    expect(
      await readFile(join(projB, ".agents", "skills", "animate", "SKILL.md"), "utf8"),
    ).toContain("Animate v2");

    expect(
      new Uint8Array(
        await readFile(join(projB, ".agents", "skills", "animate", "assets", "curve.bin")),
      ),
    ).toEqual(binaryV2);

    expect(
      await readFile(join(projA, ".agents", "skills", "animate", "SKILL.md"), "utf8"),
    ).toContain("Animate v1");

    expect(
      new Uint8Array(
        await readFile(join(projA, ".agents", "skills", "animate", "assets", "curve.bin")),
      ),
    ).toEqual(binaryV1);

    const gcRes = await sb.runCli(["gc", "--json"]);

    expect(gcRes.exitCode).toBe(0);

    const gcData = JSON.parse(gcRes.stdout);

    expect(gcData.prunedTrees.length).toBe(0);
    expect(gcData.keptTrees).toBe(2);
  });

  test("Gate 2: recreating a project cleanly from .agents/skills-lock.json with an empty vault via `kask install --frozen`", async () => {
    const sb = await makeSandbox();

    const binaryAsset = new Uint8Array([0x01, 0x00, 0xff, 0x0d, 0x0a, 0x42]);

    const fixture = await createBareGitSkillRepo(sb.root, "repro-pack", [
      {
        path: "skills/alpha/SKILL.md",
        content: makeSkillMd("alpha", "Alpha skill", "# Alpha v1\n"),
      },
      {
        path: "skills/alpha/assets/data.bin",
        content: binaryAsset,
      },
      {
        path: "skills/legacy-beta/SKILL.md",
        content: makeSkillMd("beta", "Beta skill", "# Beta v1\n"),
      },
    ]);

    const proj1 = await sb.makeProject("orig-proj", { git: true });

    expect((await sb.runCli(["add", fixture.bareDir])).exitCode).toBe(0);

    expect((await sb.runCli(["use", "_local/repro-pack#alpha"], { cwd: proj1 })).exitCode).toBe(0);

    expect((await sb.runCli(["use", "_local/repro-pack", "--pack"], { cwd: proj1 })).exitCode).toBe(
      0,
    );

    await fixture.commitFiles(
      [
        {
          path: "skills/alpha/SKILL.md",
          content: makeSkillMd("alpha", "Alpha v2", "# Alpha v2\n"),
        },
      ],
      "advance upstream to v2",
    );

    const cleanProj = await sb.makeProject("clean-proj", { git: true });

    const freshKaskHome = join(sb.root, "fresh-empty-kask-home");

    await mkdir(join(cleanProj, ".agents"), { recursive: true });

    const lockBytes = await readFile(join(proj1, ".agents", "skills-lock.json"), "utf8");

    await writeFile(join(cleanProj, ".agents", "skills-lock.json"), lockBytes);

    const installRes = await sb.runCli(["install", "--frozen"], {
      cwd: cleanProj,
      env: { KASK_HOME: freshKaskHome },
    });

    expect(installRes.exitCode).toBe(0);

    expect(await readFile(join(cleanProj, ".agents", "skills-lock.json"), "utf8")).toBe(lockBytes);

    expect(
      await readFile(join(cleanProj, ".agents", "skills", "alpha", "SKILL.md"), "utf8"),
    ).toContain("Alpha v1");

    expect(
      new Uint8Array(
        await readFile(join(cleanProj, ".agents", "skills", "alpha", "assets", "data.bin")),
      ),
    ).toEqual(binaryAsset);

    expect(
      await readFile(join(cleanProj, ".agents", "skills", "local-repro-pack", "SKILL.md"), "utf8"),
    ).toContain("./kask-skills/beta/SKILL.md");

    const emptyProj = await sb.makeProject("no-lock");

    const missingLockRes = await sb.runCli(["install", "--frozen"], {
      cwd: emptyProj,
      env: { KASK_HOME: freshKaskHome },
    });

    expect(missingLockRes.exitCode).not.toBe(0);
  });

  test("Gate 3: replacing a managed destination with a handwritten file/directory causes kask to refuse without disturbing active entries", async () => {
    const sb = await makeSandbox();

    const fixture = await createBareGitSkillRepo(sb.root, "conflict-pack", [
      { path: "skills/one/SKILL.md", content: makeSkillMd("one", "Skill one", "# One\n") },
      { path: "skills/two/SKILL.md", content: makeSkillMd("two", "Skill two", "# Two\n") },
      { path: "skills/three/SKILL.md", content: makeSkillMd("three", "Skill three", "# Three\n") },
    ]);

    const proj = await sb.makeProject("conflict-proj", { git: true });

    expect((await sb.runCli(["add", fixture.bareDir])).exitCode).toBe(0);

    expect((await sb.runCli(["use", "one", "two"], { cwd: proj })).exitCode).toBe(0);

    const twoPath = join(proj, ".agents", "skills", "two");

    const twoTargetBefore = await readlink(twoPath);

    const lockBefore = await readFile(join(proj, ".agents", "skills-lock.json"), "utf8");

    const onePath = join(proj, ".agents", "skills", "one");

    await rm(onePath, { force: true });

    await mkdir(onePath, { recursive: true });

    await writeFile(
      join(onePath, "SKILL.md"),
      makeSkillMd("one", "Handwritten custom one", "# Custom\n"),
    );

    const conflictRes = await sb.runCli(["use", "three"], { cwd: proj });

    expect(conflictRes.exitCode).not.toBe(0);
    expect(conflictRes.stderr).toContain("Refusing to overwrite");

    expect((await lstat(onePath)).isSymbolicLink()).toBe(false);

    expect(await readFile(join(onePath, "SKILL.md"), "utf8")).toContain("Custom");

    expect(await readlink(twoPath)).toBe(twoTargetBefore);

    expect(
      await lstat(join(proj, ".agents", "skills", "three"))
        .then(() => true)
        .catch(() => false),
    ).toBe(false);

    expect(await readFile(join(proj, ".agents", "skills-lock.json"), "utf8")).toBe(lockBefore);

    const docRes = await sb.runCli(["doctor", "--json"], { cwd: proj });

    expect(docRes.exitCode).toBe(1);

    const docJson = JSON.parse(docRes.stdout);

    expect(docJson.issues.some((i: { category: string }) => i.category === "ownership")).toBe(true);

    const forceRes = await sb.runCli(["use", "three", "--force"], { cwd: proj });

    expect(forceRes.exitCode).toBe(0);

    expect((await lstat(onePath)).isSymbolicLink()).toBe(true);

    expect((await lstat(join(proj, ".agents", "skills", "three"))).isSymbolicLink()).toBe(true);
  });
});
