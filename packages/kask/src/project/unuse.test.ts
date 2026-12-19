import { afterEach, describe, expect, test } from "bun:test";
import { mkdir, readdir, writeFile } from "node:fs/promises";
import { join } from "node:path";

import { createTestSandbox, makeSkillMd, type TestSandbox } from "../../test/sandbox.test-utils";
import { addToVault } from "../vault/add";
import { readProjectLock } from "./io";
import { unuseTargets } from "./unuse";
import { useTargets } from "./use";

const sandboxes: TestSandbox[] = [];

afterEach(async () => {
  while (sandboxes.length > 0) await sandboxes.pop()?.cleanup();
});

const setup = async () => {
  const sb = await createTestSandbox();

  sandboxes.push(sb);

  const { env } = sb;

  for (const [repoName, skills] of [
    ["repo", ["alpha", "beta"]],
    ["other", ["alpha"]],
  ] as const) {
    for (const name of skills) {
      const dir = join(sb.root, repoName, "skills", name);

      await mkdir(dir, { recursive: true });

      await writeFile(join(dir, "SKILL.md"), makeSkillMd(name, `${repoName} ${name}`));
    }

    await addToVault(join(sb.root, repoName), { env, all: true });
  }

  const projectDir = await sb.makeProject("proj", { git: true });

  await useTargets(["_local/repo"], { projectDir, pack: true, env });

  const state = async () => ({
    dirs: (await readdir(join(projectDir, ".agents", "skills"))).sort(),
    entries: (await readProjectLock(projectDir))?.entries.map((e) =>
      e.kind === "pack" ? [e.publicName, e.members.map((m) => m.name)] : [e.publicName, e.id],
    ),
  });

  return { env, projectDir, state };
};

describe("unuseTargets with a pack member that also has a top-level entry", () => {
  test("canonical id deactivates the alias and the pack member together", async () => {
    const { env, projectDir, state } = await setup();

    await useTargets(["_local/repo#alpha"], { projectDir, name: "renamed", env });

    const res = await unuseTargets(["_local/repo#alpha"], { projectDir, env });

    expect(res.deactivated).toEqual(["_local/repo#alpha"]);

    expect(await state()).toEqual({
      dirs: ["local-repo"],
      entries: [["local-repo", ["beta"]]],
    });
  });

  test("--from-pack and --unpromote leave the manual wrapper in place", async () => {
    const { env, projectDir, state } = await setup();

    await useTargets(["_local/repo#alpha"], { projectDir, manual: true, env });

    await unuseTargets(["_local/repo#alpha"], { projectDir, unpromote: true, env });

    await unuseTargets(["_local/repo#alpha"], { projectDir, fromPack: true, env });

    expect(await state()).toEqual({
      dirs: ["alpha", "local-repo"],
      entries: [
        ["alpha", "_local/repo#alpha"],
        ["local-repo", ["beta"]],
      ],
    });
  });

  test("a public name deactivates only that top-level entry", async () => {
    const { env, projectDir, state } = await setup();

    await useTargets(["_local/repo#alpha"], { projectDir, manual: true, env });

    await useTargets(["_local/repo#beta"], { projectDir, name: "b2", env });

    await unuseTargets(["alpha", "b2"], { projectDir, env });

    expect(await state()).toEqual({
      dirs: ["local-repo"],
      entries: [["local-repo", ["alpha", "beta"]]],
    });
  });

  test("different skills stay ambiguous with distinct, actionable candidates", async () => {
    const { env, projectDir } = await setup();

    await useTargets(["_local/other#alpha"], { projectDir, name: "oalpha", env });

    const err = await unuseTargets(["alpha"], { projectDir, env }).catch((e: unknown) => e);

    expect(err).toMatchObject({
      code: "AMBIGUOUS_REF",
      details: {
        candidates: [
          '_local/other#alpha (skill "oalpha")',
          '_local/repo#alpha (member of pack "local-repo")',
        ],
      },
      hint: "Run one of: `kask unuse _local/other#alpha`, `kask unuse _local/repo#alpha`.",
    });

    expect(
      await unuseTargets(["alpha"], { projectDir, fromPack: true, env }).catch((e: unknown) => e),
    ).toMatchObject({
      code: "AMBIGUOUS_REF",
      hint: "Run one of: `kask unuse _local/other#alpha`, `kask unuse _local/repo#alpha --from-pack`.",
    });
  });
});
