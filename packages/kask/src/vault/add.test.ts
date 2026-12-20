import { afterEach, describe, expect, test } from "bun:test";
import { mkdir, readdir, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";

import {
  createBareGitSkillRepo,
  createTestSandbox,
  makeSkillMd,
  type TestSandbox,
} from "../../test/sandbox.test-utils";
import { addToVault } from "./add";
import { readVaultLock, writeVaultLock } from "./catalog";
import { DISCOVERY_VERSION } from "./git/tree";

const sandboxes: TestSandbox[] = [];

const makeSb = async () => {
  const sb = await createTestSandbox();

  sandboxes.push(sb);

  return sb;
};

afterEach(async () => {
  while (sandboxes.length > 0) await sandboxes.pop()?.cleanup();
});

describe("addToVault selectors, exclusions, and discovery", () => {
  test("discovers catalog dirs, resolves globs/--exclude/pickSkills, and persists excludedSkills", async () => {
    const sb = await makeSb();

    const { env } = sb;
    const repo = join(sb.root, "multi");

    const files = [
      ["skills/dist/react-hooks", "react-hooks"],
      ["Skills/target/react-router", "react-router"],
      ["skills/react-legacy", "react-legacy"],
      ["skills/draft-a", "draft-a"],
      ["skills/vue-core", "vue-core"],
      ["dist/ignored", "ignored"],
    ] as const;

    for (const [rel, name] of files) {
      await mkdir(dirname(join(repo, rel, "SKILL.md")), { recursive: true });

      await writeFile(join(repo, rel, "SKILL.md"), makeSkillMd(name, `Desc ${name}`));
    }

    const glob = await addToVault(repo, { env, skills: ["react-*"], exclude: ["react-legacy"] });

    expect(glob.addedSkills.map((s) => s.name)).toEqual(["react-hooks", "react-router"]);

    const errs: Array<[{ skills?: string[]; exclude?: string[] }, RegExp]> = [
      [{ skills: ["svelte-*"] }, /matched no skills/],
      [{ skills: ["react-legacy"], exclude: ["*-legacy"] }, /were excluded/],
    ];

    for (const [opts, re] of errs) {
      const err = await addToVault(repo, { env, ...opts }).catch((e: unknown) => e);

      expect(String(err)).toMatch(re);
    }

    const seen: string[][] = [];

    const recordPick = (out?: string[]) => async (avail: Array<{ name: string }>) => {
      const names = avail.map((a) => a.name);

      seen.push(names);

      return out ?? names;
    };

    const pick = await addToVault(repo, {
      env,
      exclude: ["react-*"],
      pickSkills: recordPick(["vue-core"]),
    });

    const pickOne = await addToVault(repo, {
      env,
      exclude: ["react-*", "vue-core"],
      pickSkills: recordPick(),
    });

    const lockRec = async (k: string) => (await readVaultLock(env)).repos[k];

    expect(seen).toEqual([["draft-a", "vue-core"], ["draft-a"]]);
    expect(pick.addedSkills.map((s) => s.name)).toEqual(["vue-core"]);
    expect(pickOne.wholeRepoSelected).toBe(false);

    expect((await lockRec(pickOne.repoKey))?.skills["vue-core"]).toBeDefined();

    const allEx = await addToVault(repo, { env, all: true, exclude: ["draft-a,react-legacy"] });

    expect(allEx.addedSkills.map((s) => s.name)).toEqual([
      "react-hooks",
      "react-router",
      "vue-core",
    ]);

    expect((await lockRec(allEx.repoKey))?.excludedSkills).toEqual(["draft-a", "react-legacy"]);

    await addToVault(repo, { env, skills: ["draft-a"] });

    expect((await lockRec(allEx.repoKey))?.excludedSkills).toEqual(["react-legacy"]);
  });

  test("isolates invocation scope from cumulative selection and recomputes retained detectedRouter", async () => {
    const sb = await makeSb();

    const routerMd = (name: string) =>
      makeSkillMd(name, "Router for alpha and beta", "Route alpha and beta.\n");

    const fixture = await createBareGitSkillRepo(sb.root, "router-rev", [
      { path: "skills/alpha/SKILL.md", content: makeSkillMd("alpha", "Alpha") },
      { path: "skills/beta/SKILL.md", content: makeSkillMd("beta", "Beta") },
      { path: "skills/ask-ex/SKILL.md", content: routerMd("ask-ex") },
    ]);

    const addAll = await sb.runCli([
      "add",
      fixture.bareDir,
      "--all",
      "--exclude",
      "ask-ex",
      "--json",
    ]);

    const repoKey = JSON.parse(addAll.stdout).repoKey as string;

    const router = async () => (await readVaultLock(sb.env)).repos[repoKey]?.detectedRouter;

    expect(await router()).toBeNull();

    const proj = await sb.makeProject("p1");

    const part = await sb.runCli([
      "add",
      `${fixture.bareDir}#alpha`,
      "--exclude",
      "beta",
      "--use",
      "--project",
      proj,
      "--json",
    ]);

    expect(JSON.parse(part.stdout).wholeRepoSelected).toBe(false);

    expect(await readdir(join(proj, ".agents", "skills"))).toEqual(["alpha"]);

    await fixture.commitFiles(
      [{ path: "skills/ask-team/SKILL.md", content: routerMd("ask-team") }],
      "add",
    );

    expect((await sb.runCli(["update", repoKey, "--json"])).exitCode).toBe(0);

    expect(await router()).toBe("ask-team");

    expect((await sb.runCli(["remove", `${repoKey}#ask-team`, "--yes"])).exitCode).toBe(0);

    expect(await router()).toBeNull();
  });

  test("accepts overlong skill descriptions and groups repetitive warnings on add and update", async () => {
    const sb = await makeSb();

    const longSpecs = [
      ["alpha", 1300],
      ["beta", 2400],
      ["delta", 1500],
      ["epsilon", 1600],
      ["gamma", 1700],
      ["zeta", 1800],
    ] as const;

    const fixture = await createBareGitSkillRepo(sb.root, "verbose-repo", [
      { path: "skills/compact/SKILL.md", content: makeSkillMd("compact", "Short description") },
      ...longSpecs.map(([name, len]) => ({
        path: `skills/${name}/SKILL.md`,
        content: makeSkillMd(name, `${name} ${"x".repeat(len - name.length - 1)}`),
      })),
    ]);

    const added = await addToVault(fixture.bareDir, { env: sb.env, all: true });

    expect(added.addedSkills).toHaveLength(7);

    const vaultRec = (await readVaultLock(sb.env)).repos[added.repoKey];

    expect(vaultRec?.skills["beta"]?.description.length).toBe(2400);

    const longWarnings = added.warnings.filter((w) => w.includes("exceeding 1024 characters"));

    expect(longWarnings).toEqual([
      `6 skills in "${added.repoKey}" have SKILL.md frontmatter \`description\` exceeding 1024 characters (up to 2400): alpha, beta, delta, epsilon, gamma (+1 more); keep descriptions to at most 1024 for strict Agent Skills compliance.`,
    ]);

    await fixture.commitFiles(
      [
        {
          path: "skills/omega/SKILL.md",
          content: makeSkillMd("omega", `omega ${"y".repeat(2600 - 6)}`),
        },
      ],
      "add omega",
    );

    const updated = await sb.runCli(["update", added.repoKey, "--json"]);

    expect(updated.exitCode).toBe(0);

    const updateWarnings = (JSON.parse(updated.stdout) as { warnings: string[] }).warnings.filter(
      (w) => w.includes("exceeding 1024 characters"),
    );

    expect(updateWarnings).toEqual([
      `7 skills in "${added.repoKey}" have SKILL.md frontmatter \`description\` exceeding 1024 characters (up to 2600): alpha, beta, delta, epsilon, gamma (+2 more); keep descriptions to at most 1024 for strict Agent Skills compliance.`,
    ]);

    const vaultBeforeUpgrade = await readVaultLock(sb.env);

    const repoRec = vaultBeforeUpgrade.repos[added.repoKey]!;
    const compactOnly = repoRec.skills["compact"]!;

    vaultBeforeUpgrade.repos[added.repoKey] = {
      ...repoRec,
      discoveryVersion: DISCOVERY_VERSION - 1,
      availableSkills: ["compact"],
      skills: { compact: compactOnly },
    };

    await writeVaultLock(vaultBeforeUpgrade, sb.env);

    const outdated = await sb.runCli(["outdated", added.repoKey, "--json"]);

    expect(outdated.exitCode).toBe(0);

    const outdatedEntry = (JSON.parse(outdated.stdout) as { repos: Array<{ status: string }> })
      .repos[0];

    expect(outdatedEntry?.status).toBe("update-available");

    const refreshed = await sb.runCli(["update", added.repoKey, "--json"]);

    expect(refreshed.exitCode).toBe(0);

    const refreshedVault = (await readVaultLock(sb.env)).repos[added.repoKey]!;

    expect(refreshedVault.discoveryVersion).toBe(DISCOVERY_VERSION);
    expect(Object.keys(refreshedVault.skills)).toHaveLength(8);
  });
});
