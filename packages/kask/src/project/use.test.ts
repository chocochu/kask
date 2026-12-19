import { afterEach, describe, expect, test } from "bun:test";
import { mkdir, readdir, readFile, readlink, writeFile } from "node:fs/promises";
import { join } from "node:path";

import { createTestSandbox, makeSkillMd, type TestSandbox } from "../../test/sandbox.test-utils";
import { KaskError } from "../core/errors";
import { addToVault } from "../vault/add";
import { readProjectLock } from "./io";
import { useTargets } from "./use";

const sandboxes: TestSandbox[] = [];

const makeSb = async () => {
  const sb = await createTestSandbox();

  sandboxes.push(sb);

  return sb;
};

afterEach(async () => {
  while (sandboxes.length > 0) await sandboxes.pop()?.cleanup();
});

describe("useTargets with an active router pack", () => {
  test("--name aliases a pack member instead of promoting it under its upstream name", async () => {
    const sb = await makeSb();

    const { env } = sb;
    const repo = join(sb.root, "repo");

    for (const name of ["alpha", "beta"]) {
      await mkdir(join(repo, "skills", name), { recursive: true });

      await writeFile(join(repo, "skills", name, "SKILL.md"), makeSkillMd(name, `Desc ${name}`));
    }

    await addToVault(repo, { env, all: true });

    const projectDir = await sb.makeProject("proj", { git: true });

    const skillsDir = join(projectDir, ".agents", "skills");

    await useTargets(["_local/repo"], { projectDir, pack: true, env });

    await useTargets(["_local/repo#beta"], { projectDir, env });

    const aliased = await useTargets(["_local/repo#alpha"], { projectDir, name: "renamed", env });

    await useTargets(["_local/repo#beta"], { projectDir, name: "b2", env });

    expect(aliased.activated[0]).toMatchObject({ publicName: "renamed", kind: "skill" });

    expect((await readdir(skillsDir)).sort()).toEqual(["b2", "local-repo", "renamed"]);

    const lock = await readProjectLock(projectDir);

    expect(lock?.entries.map((e) => [e.publicName, e.id])).toEqual([
      ["b2", "_local/repo#beta"],
      ["local-repo", "_local/repo"],
      ["renamed", "_local/repo#alpha"],
    ]);

    const intoPackRename = await useTargets(["_local/repo#alpha"], {
      projectDir,
      intoPack: true,
      name: "other-pack",
      env,
    }).catch((err: unknown) => err);

    expect(intoPackRename).toBeInstanceOf(KaskError);
    expect(intoPackRename).toMatchObject({ code: "INVALID_ARGS" });

    const intoSamePack = await useTargets(["_local/repo#alpha"], {
      projectDir,
      intoPack: true,
      name: "local-repo",
      env,
    });

    expect(intoSamePack.activated[0]).toMatchObject({ publicName: "local-repo", kind: "pack" });

    const manualIntoPack = await useTargets(["_local/repo#alpha"], {
      projectDir,
      intoPack: true,
      manual: true,
      env,
    }).catch((err: unknown) => err);

    expect(manualIntoPack).toMatchObject({ code: "INVALID_ARGS" });

    await useTargets(["_local/repo#alpha"], { projectDir, env });

    expect((await readdir(skillsDir)).sort()).toEqual(["alpha", "b2", "local-repo"]);

    expect((await readProjectLock(projectDir))?.entries.map((e) => e.publicName)).toEqual([
      "b2",
      "local-repo",
    ]);
  });
});

describe("useTargets re-running a whole-repo pack", () => {
  test("keeps --name aliases and --manual entries instead of folding them into the pack", async () => {
    const sb = await makeSb();

    const { env } = sb;
    const repo = join(sb.root, "repo");

    for (const name of ["alpha", "beta", "gamma"]) {
      await mkdir(join(repo, "skills", name), { recursive: true });

      await writeFile(join(repo, "skills", name, "SKILL.md"), makeSkillMd(name, `Desc ${name}`));
    }

    await addToVault(repo, { env, all: true });

    const projectDir = await sb.makeProject("proj", { git: true });

    const skillsDir = join(projectDir, ".agents", "skills");

    await useTargets(["_local/repo#alpha"], { projectDir, name: "renamed", env });

    await useTargets(["_local/repo#beta"], { projectDir, manual: true, env });

    await useTargets(["_local/repo#gamma"], { projectDir, env });

    const summarize = async () =>
      (await readProjectLock(projectDir))?.entries.map((e) =>
        e.kind === "pack"
          ? [e.publicName, e.mode, e.members.map((m) => [m.name, m.promoted])]
          : [e.publicName, e.mode, e.id],
      );

    const expected = (gammaPromoted: boolean) => [
      ["beta", "manual", "_local/repo#beta"],
      [
        "local-repo",
        "router",
        [
          ["alpha", false],
          ["beta", false],
          ["gamma", gammaPromoted],
        ],
      ],
      ["renamed", "flat", "_local/repo#alpha"],
    ];

    const packed = await useTargets(["_local/repo"], { projectDir, pack: true, env });

    expect(packed.activated[0]).toMatchObject({ promotedMembers: ["gamma"] });

    expect(await summarize()).toEqual(expected(true));

    expect((await readdir(skillsDir)).sort()).toEqual(["beta", "gamma", "local-repo", "renamed"]);

    await useTargets(["_local/repo"], { projectDir, pack: true, env });

    expect(await summarize()).toEqual(expected(true));

    await useTargets(["_local/repo"], { projectDir, pack: true, noPromote: true, env });

    expect(await summarize()).toEqual(expected(false));

    expect((await readdir(skillsDir)).sort()).toEqual(["beta", "local-repo", "renamed"]);

    await useTargets(["_local/repo#gamma"], { projectDir, env });

    expect(await summarize()).toEqual(expected(true));

    await useTargets(["_local/repo#gamma"], { projectDir, manual: true, env });

    expect(await summarize()).toEqual([
      ...expected(false).slice(0, 1),
      ["gamma", "manual", "_local/repo#gamma"],
      ...expected(false).slice(1),
    ]);
  });

  test("unpromotes a member that an older lockfile promoted alongside its --manual wrapper", async () => {
    const sb = await makeSb();

    const { env } = sb;
    const repo = join(sb.root, "repo");

    for (const name of ["alpha", "beta"]) {
      await mkdir(join(repo, "skills", name), { recursive: true });

      await writeFile(join(repo, "skills", name, "SKILL.md"), makeSkillMd(name, `Desc ${name}`));
    }

    await addToVault(repo, { env, all: true });

    const projectDir = await sb.makeProject("proj", { git: true });

    await useTargets(["_local/repo#beta"], { projectDir, manual: true, env });

    await useTargets(["_local/repo"], { projectDir, pack: true, env });

    const lockPath = join(projectDir, ".agents", "skills-lock.json");

    await writeFile(
      lockPath,
      (await readFile(lockPath, "utf8")).replaceAll('"promoted": false', '"promoted": true'),
    );

    const promotedBefore = (await readProjectLock(projectDir))?.entries.flatMap((e) =>
      e.kind === "pack" ? e.members.filter((m) => m.promoted).map((m) => m.name) : [],
    );

    expect(promotedBefore).toEqual(["alpha", "beta"]);

    const packed = await useTargets(["_local/repo"], { projectDir, pack: true, env });

    expect(packed.activated[0]).toMatchObject({ promotedMembers: ["alpha"] });

    expect(await readlink(join(projectDir, ".agents", "skills", "beta"))).toContain(
      join("store", "projections"),
    );
  });
});
