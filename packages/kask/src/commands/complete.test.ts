import { afterEach, describe, expect, test } from "bun:test";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";

import {
  createBareGitSkillRepo,
  createTestSandbox,
  makeSkillMd,
  type TestSandbox,
} from "../../test/sandbox.test-utils";
import { updateConfig } from "../core/config";
import { getConfigPath, getVaultLockPath } from "../core/paths";
import { useTargets } from "../project/use";
import { addToVault } from "../vault/add";
import { readVaultLock, writeVaultLock } from "../vault/catalog";
import {
  completeActiveTargets,
  completeAdapterAgents,
  completeDisabledAgents,
  completePinnedAgents,
  completePresetNames,
  completeVaultGroups,
  completeVaultRefs,
  completeVaultRepos,
  completeVaultSkills,
  completeVaultTargets,
  runWithCompletionContext,
} from "./complete";

const sandboxes: TestSandbox[] = [];

async function makeSandbox() {
  const sb = await createTestSandbox();

  sandboxes.push(sb);

  return sb;
}

afterEach(async () => {
  while (sandboxes.length > 0) await sandboxes.pop()?.cleanup();
});

describe("dynamic shell completion candidates", () => {
  test("returns vault skills, repos, presets, active project targets, and agent IDs cleanly", async () => {
    const sb = await makeSandbox();

    expect(await completeVaultTargets("", sb.env)).toEqual([]);

    expect(await completeVaultRepos("", sb.env)).toEqual([]);

    expect(await completeActiveTargets("", { cwd: sb.root, env: sb.env })).toEqual([]);

    const repoA = await createBareGitSkillRepo(sb.root, "alpha-pack", [
      { path: "skills/unique-a/SKILL.md", content: makeSkillMd("unique-a", "Unique A") },
      { path: "skills/shared/SKILL.md", content: makeSkillMd("shared", "Shared A") },
    ]);

    const repoB = await createBareGitSkillRepo(sb.root, "beta-pack", [
      { path: "skills/unique-b/SKILL.md", content: makeSkillMd("unique-b", "Unique B") },
      { path: "skills/shared/SKILL.md", content: makeSkillMd("shared", "Shared B") },
    ]);

    const addedA = await addToVault(repoA.bareDir, { env: sb.env, all: true });

    const addedB = await addToVault(repoB.bareDir, { env: sb.env, all: true });

    const vault = await readVaultLock(sb.env);

    const ghKey = "github.com/acme/tools";
    const ghRec = vault.repos[addedA.repoKey]!;

    vault.repos[ghKey] = {
      ...ghRec,
      host: "github.com",
      owner: "acme",
      repo: "tools",
    };

    delete vault.repos[addedA.repoKey];

    await writeVaultLock(vault, sb.env);

    await updateConfig(
      (curr) => ({
        ...curr,
        presets: {
          frontend: ["acme/tools#unique-a"],
          backend: [addedB.repoKey],
        },
        agents: {
          ...curr.agents,
          pinned: ["claude-code"],
          disabled: ["cursor"],
        },
      }),
      sb.env,
    );

    expect(await completeVaultTargets("", sb.env)).toEqual([
      "@backend",
      "@frontend",
      "_local/beta-pack",
      "_local/beta-pack#shared",
      "acme/tools",
      "acme/tools#shared",
      "unique-a",
      "unique-b",
    ]);

    expect(await completeVaultTargets("@", sb.env)).toEqual(["@backend", "@frontend"]);

    expect(await completeVaultTargets("acm", sb.env)).toContain("acme/tools#unique-a");

    expect(await completeVaultSkills("acm", sb.env)).toContain("acme/tools#unique-a");

    expect(await completeVaultSkills("github.c", sb.env)).toContain(
      "github.com/acme/tools#unique-a",
    );

    expect(await completeVaultTargets("acme/", sb.env)).toEqual([
      "_local/beta-pack",
      "_local/beta-pack#shared",
      "_local/beta-pack#unique-b",
      "acme/tools",
      "acme/tools#shared",
      "acme/tools#unique-a",
    ]);

    expect(await completeVaultTargets("github.com/acme/", sb.env)).toEqual([
      "_local/beta-pack",
      "_local/beta-pack#shared",
      "_local/beta-pack#unique-b",
      "github.com/acme/tools",
      "github.com/acme/tools#shared",
      "github.com/acme/tools#unique-a",
    ]);

    expect(await completeVaultRefs("", sb.env)).toEqual([
      "_local/beta-pack",
      "_local/beta-pack#shared",
      "acme/tools",
      "acme/tools#shared",
      "unique-a",
      "unique-b",
    ]);

    expect(await completeVaultSkills("", sb.env)).toEqual([
      "_local/beta-pack#shared",
      "acme/tools#shared",
      "unique-a",
      "unique-b",
    ]);

    expect(await completeVaultRepos("", sb.env)).toEqual(["_local/beta-pack", "acme/tools"]);

    expect(await completeVaultRepos("github.com/", sb.env)).toEqual([
      "_local/beta-pack",
      "github.com/acme/tools",
    ]);

    expect(await completeVaultGroups("", sb.env)).toEqual([
      "_local/beta-pack",
      "acme",
      "acme/tools",
    ]);

    expect(await completePresetNames("", sb.env)).toEqual(["backend", "frontend"]);

    expect(await completePresetNames("@", sb.env)).toEqual(["@backend", "@frontend"]);

    expect(completeAdapterAgents()).toContain("claude-code");

    expect(await completePinnedAgents("", sb.env)).toEqual(["claude-code"]);

    expect(await completeDisabledAgents("", sb.env)).toEqual(["cursor"]);

    const proj = await sb.makeProject("complete-proj", { git: true });

    await useTargets(["acme/tools"], {
      projectDir: proj,
      pack: true,
      name: "acme-pack",
      env: sb.env,
    });

    await useTargets(["unique-b"], {
      projectDir: proj,
      name: "beta-alias",
      env: sb.env,
    });

    await useTargets(["acme/tools#unique-a"], {
      projectDir: proj,
      env: sb.env,
    });

    expect(await completeActiveTargets("", { cwd: proj, env: sb.env })).toEqual([
      "acme-pack",
      "acme/tools",
      "beta-alias",
      "unique-a",
    ]);

    expect(await completeActiveTargets("acme/tools#", { cwd: proj, env: sb.env })).toEqual([
      "_local/beta-pack#unique-b",
      "acme/tools",
      "acme/tools#shared",
      "acme/tools#unique-a",
    ]);

    await mkdir(join(sb.kaskHome), { recursive: true });

    await writeFile(getVaultLockPath(sb.env), "{broken json");

    await writeFile(getConfigPath(sb.env), "{broken json");

    expect(await completeVaultTargets("", sb.env)).toEqual([]);

    expect(await completePinnedAgents("", sb.env)).toEqual([]);

    expect(await completePresetNames("", sb.env)).toEqual([]);
  });

  test("handles scope/flag context, $HOME guard, promoted collisions, and well-known disambiguation", async () => {
    const sb = await makeSandbox();

    const repoA = await createBareGitSkillRepo(sb.root, "pack-a", [
      { path: "skills/shared/SKILL.md", content: makeSkillMd("shared", "Shared A") },
      { path: "skills/only-a/SKILL.md", content: makeSkillMd("only-a", "Only A") },
    ]);

    const repoB = await createBareGitSkillRepo(sb.root, "pack-b", [
      { path: "skills/shared/SKILL.md", content: makeSkillMd("shared", "Shared B") },
      { path: "skills/only-b/SKILL.md", content: makeSkillMd("only-b", "Only B") },
    ]);

    const addedA = await addToVault(repoA.bareDir, { env: sb.env, all: true });

    const addedB = await addToVault(repoB.bareDir, { env: sb.env, all: true });

    const vault = await readVaultLock(sb.env);

    const gitCollisionKey = "example.org/org/tools";
    const wkCollisionKey = "example.org/org/tools/.well-known/agent-skills";
    const baseRec = vault.repos[addedA.repoKey]!;

    vault.repos[gitCollisionKey] = {
      ...baseRec,
      source: "https://example.org/org/tools.git",
      sourceType: "git",
      host: "example.org",
      owner: "org",
      repo: "tools",
    };

    vault.repos[wkCollisionKey] = {
      ...baseRec,
      source: "https://example.org/org/tools",
      sourceType: "well-known",
      host: "example.org",
      owner: "org/tools/.well-known",
      repo: "agent-skills",
      skills: {
        wktool: {
          ...baseRec.skills["only-a"]!,
          name: "wktool",
        },
      },
    };

    await writeVaultLock(vault, sb.env);

    expect(await completeVaultRepos("", sb.env)).toContain("example.org/org/tools.git");

    expect(await completeVaultTargets("example.org/org/tools", sb.env)).toContain(
      "example.org/org/tools.git#only-a",
    );

    const groups = await completeVaultGroups("", sb.env);

    expect(groups).not.toContain(".well-known");
    expect(groups).not.toContain("org/tools/.well-known");

    const projA = await sb.makeProject("proj-a", { git: true });

    const projB = await sb.makeProject("proj-b", { git: true });

    await useTargets([addedA.repoKey], {
      projectDir: projA,
      pack: true,
      name: "pack-a",
      env: sb.env,
    });

    await useTargets([`${addedA.repoKey}#shared`], { projectDir: projA, env: sb.env });

    await useTargets([addedB.repoKey], {
      projectDir: projA,
      pack: true,
      name: "pack-b",
      env: sb.env,
    });

    await useTargets([`${addedB.repoKey}#only-b`], {
      projectDir: projA,
      manual: true,
      name: "solo-manual",
      env: sb.env,
    });

    await useTargets([`${addedA.repoKey}#only-a`], { projectDir: projB, env: sb.env });

    await useTargets([`${addedB.repoKey}#only-b`], { global: true, env: sb.env });

    expect(await completeActiveTargets("", { cwd: sb.home, env: sb.env })).toEqual([]);

    expect(
      await runWithCompletionContext(["unuse", "-g"], () =>
        completeActiveTargets("", { cwd: sb.home, env: sb.env }),
      ),
    ).toEqual(["only-b"]);

    expect(
      await completeActiveTargets("", {
        cwd: projA,
        env: sb.env,
        context: ["unuse", "--global"],
      }),
    ).toEqual(["only-b"]);

    expect(
      await completeActiveTargets("", {
        cwd: sb.root,
        env: sb.env,
        context: ["unuse", "--project", "./projects/proj-b"],
      }),
    ).toEqual(["only-a"]);

    expect(
      await completeActiveTargets("", {
        cwd: sb.root,
        env: sb.env,
        context: ["unuse", `--project=${projB}`],
      }),
    ).toEqual(["only-a"]);

    const plainProjA = await completeActiveTargets("", { cwd: projA, env: sb.env });

    expect(plainProjA).not.toContain("shared");
    expect(plainProjA).toContain("_local/pack-a#shared");
    expect(plainProjA).toContain("solo-manual");

    const unpromoteProjA = await completeActiveTargets("", {
      cwd: projA,
      env: sb.env,
      context: ["unuse", "--unpromote"],
    });

    expect(unpromoteProjA).toEqual(["_local/pack-a#shared"]);

    const fromPackProjA = await completeActiveTargets("", {
      cwd: projA,
      env: sb.env,
      context: ["unuse", "--from-pack"],
    });

    expect(fromPackProjA).toEqual([
      "_local/pack-a#shared",
      "_local/pack-b#shared",
      "only-a",
      "only-b",
    ]);

    expect(
      await completeActiveTargets("", {
        cwd: projA,
        env: sb.env,
        context: ["unuse", "--", "-g"],
      }),
    ).toEqual(plainProjA);
  });
});
