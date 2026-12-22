import { afterEach, describe, expect, test } from "bun:test";
import {
  chmod,
  lstat,
  mkdir,
  readdir,
  readFile,
  rm,
  symlink,
  utimes,
  writeFile,
} from "node:fs/promises";
import { join } from "node:path";

import { parse as parseToml } from "smol-toml";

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
    const sb = sandboxes.pop();

    if (sb) await sb.cleanup();
  }
});

describe("Pre-launch security, ownership, and setup hardening", () => {
  test("protects --copy .git metadata, adopts exact committed --copy on frozen install, and repairs corrupt store trees", async () => {
    const sb = await makeSandbox();

    const fixture = await createBareGitSkillRepo(sb.root, "copy-hardening", [
      { path: "skills/alpha/SKILL.md", content: makeSkillMd("alpha", "Alpha skill", "# Alpha\n") },
      { path: "skills/beta/SKILL.md", content: makeSkillMd("beta", "Beta skill", "# Beta\n") },
    ]);

    const proj = await sb.makeProject("copy-proj", { git: true });

    expect((await sb.runCli(["add", fixture.bareDir])).exitCode).toBe(0);

    expect(
      (await sb.runCli(["use", "_local/copy-hardening#alpha", "--copy", "--project", proj]))
        .exitCode,
    ).toBe(0);

    const copyDir = join(proj, ".agents", "skills", "alpha");

    await mkdir(join(copyDir, ".git"), { recursive: true });

    await writeFile(join(copyDir, ".git", "HEAD"), "ref: refs/heads/main\n");

    const unuseBlocked = await sb.runCli(["unuse", "alpha", "--project", proj, "--json"]);

    expect(unuseBlocked.exitCode).toBe(1);
    expect(JSON.parse(unuseBlocked.stderr).code).toBe("OWNERSHIP_CONFLICT");

    expect((await lstat(join(copyDir, ".git", "HEAD"))).isFile()).toBe(true);

    await rm(join(copyDir, ".git"), { recursive: true, force: true });

    await rm(join(proj, ".agents", ".kask-state.json"), { force: true });

    const frozenAdopt = await sb.runCli(["install", "--frozen", "--project", proj, "--json"]);

    expect(frozenAdopt.exitCode).toBe(0);

    const lock = JSON.parse(await readFile(join(proj, ".agents", "skills-lock.json"), "utf8")) as {
      entries: Array<{ treeDigest: string }>;
    };

    const alphaDigest = lock.entries[0]!.treeDigest;

    const treeSkillMd = join(
      sb.kaskHome,
      "store",
      "trees",
      `sha256-${alphaDigest.slice("sha256:".length)}`,
      "SKILL.md",
    );

    await chmod(treeSkillMd, 0o644);

    await writeFile(treeSkillMd, "corrupted bytes");

    const restoreRes = await sb.runCli(["vault", "restore", "--json"]);

    expect(restoreRes.exitCode).toBe(0);
    expect(JSON.parse(restoreRes.stdout).restored).toEqual(["_local/copy-hardening#alpha"]);

    expect(await readFile(treeSkillMd, "utf8")).toContain("# Alpha");
  });

  test("rejects out-of-root cold install before publishing, enforces $HOME guard, and handles flat --name alias + ambiguous unuse", async () => {
    const sb = await makeSandbox();

    const outsideSkill = join(sb.root, "secret-outside");

    await mkdir(outsideSkill, { recursive: true });

    await writeFile(
      join(outsideSkill, "SKILL.md"),
      makeSkillMd("secret", "Outside secret skill", "# Secret\n"),
    );

    const proj = await sb.makeProject("cold-proj", { git: true });

    const fakeDigest = `sha256:${"a".repeat(64)}`;

    await mkdir(join(proj, ".agents"), { recursive: true });

    await writeFile(
      join(proj, ".agents", "skills-lock.json"),
      JSON.stringify(
        {
          version: 1,
          projectionVersion: 1,
          entries: [
            {
              id: "_local/outside#secret",
              publicName: "secret",
              kind: "skill",
              mode: "flat",
              delivery: "symlink",
              source: {
                type: "local",
                locator: join(sb.root, "empty-source"),
                host: "local",
                owner: "_local",
                repo: "outside",
                ref: "local",
                commitSha: "local",
                sourcePath: "../secret-outside",
              },
              treeDigest: fakeDigest,
            },
          ],
        },
        null,
        2,
      ),
    );

    await mkdir(join(sb.root, "empty-source"), { recursive: true });

    const coldRes = await sb.runCli(["install", "--frozen", "--project", proj, "--json"]);

    expect(coldRes.exitCode).toBe(1);
    expect(JSON.parse(coldRes.stderr).code).toBe("SECURITY_VIOLATION");

    const storedTrees = await readdir(join(sb.kaskHome, "store", "trees")).catch(
      () => [] as string[],
    );

    expect(storedTrees).toEqual([]);

    const repoA = join(sb.root, "org-a", "skills");
    const repoB = join(sb.root, "org-b", "skills");

    await mkdir(join(repoA, "shared"), { recursive: true });

    await mkdir(join(repoB, "shared"), { recursive: true });

    await writeFile(
      join(repoA, "shared", "SKILL.md"),
      makeSkillMd("shared", "Shared from A: colon value", "# A\n"),
    );

    await writeFile(
      join(repoB, "shared", "SKILL.md"),
      makeSkillMd("shared", "Shared from B", "# B\n"),
    );

    const addA = await sb.runCli(["add", repoA, "--json"]);

    const addB = await sb.runCli(["add", repoB, "--json"]);

    expect(addA.exitCode).toBe(0);
    expect(addB.exitCode).toBe(0);

    const keyA = JSON.parse(addA.stdout).repoKey as string;
    const keyB = JSON.parse(addB.stdout).repoKey as string;

    expect(keyA).not.toBe(keyB);

    const homeReject = await sb.runCli(["use", `${keyA}#shared`, "--project", sb.home, "--json"]);

    expect(homeReject.exitCode).toBe(1);
    expect(JSON.parse(homeReject.stderr).code).toBe("INVALID_ARGS");

    const appProj = await sb.makeProject("alias-proj", { git: true });

    expect(
      (await sb.runCli(["use", `${keyA}#shared`, "--name", "custom-shared", "--project", appProj]))
        .exitCode,
    ).toBe(0);

    const doctorRes = await sb.runCli(["doctor", "--project", appProj, "--json"]);

    expect(doctorRes.exitCode).toBe(0);
    expect(JSON.parse(doctorRes.stdout).ok).toBe(true);

    expect(
      (await sb.runCli(["use", `${keyA}#shared`, "--manual", "--project", appProj])).exitCode,
    ).toBe(0);

    const ambigProj = await sb.makeProject("ambig-proj", { git: true });

    expect((await sb.runCli(["use", keyA, "--pack", "--project", ambigProj])).exitCode).toBe(0);

    expect((await sb.runCli(["use", keyB, "--pack", "--project", ambigProj])).exitCode).toBe(0);

    const ambigUnuse = await sb.runCli(["unuse", "shared", "--project", ambigProj, "--json"]);

    expect(ambigUnuse.exitCode).toBe(1);
    expect(JSON.parse(ambigUnuse.stderr).code).toBe("AMBIGUOUS_REF");
  });

  test("gc removes only kask temp folders abandoned for over a day", async () => {
    const sb = await makeSandbox();

    const temp = join(sb.root, "tmp");
    const staging = join(sb.kaskHome, "store", ".tmp");
    const twoDaysAgo = Date.now() - 2 * 24 * 60 * 60 * 1000;
    const oldStage = `tree-1-${twoDaysAgo}-abc`;
    const freshStage = `corrupt-1-${Date.now()}-abc`;
    const keptTemp = ["kask-fetch-Fresh1", "kask-fetch-linked", "kask-test-Old111"];

    for (const dir of [
      join(temp, "kask-fetch-Old111", "tree"),
      join(temp, "kask-fetch-Fresh1"),
      join(temp, "kask-test-Old111"),
      join(sb.root, "elsewhere"),
      join(staging, oldStage),
      join(staging, freshStage),
    ]) {
      await mkdir(dir, { recursive: true });
    }

    await writeFile(join(staging, oldStage, "SKILL.md"), "x".repeat(50_000), { mode: 0o444 });

    await symlink(join(sb.root, "elsewhere"), join(temp, "kask-fetch-linked"));

    for (const dir of [
      join(temp, "kask-fetch-Old111"),
      join(temp, "kask-test-Old111"),
      join(sb.root, "elsewhere"),
      join(staging, freshStage),
    ]) {
      await utimes(dir, new Date(twoDaysAgo), new Date(twoDaysAgo));
    }

    const abandoned = [join(temp, "kask-fetch-Old111"), join(staging, oldStage)].sort();

    const dryRun = await sb.runCli(["gc", "--dry-run", "--json"]);

    expect(JSON.parse(dryRun.stdout).prunedTempDirs).toEqual(abandoned);
    expect(JSON.parse(dryRun.stdout).prunedBytes).toBeGreaterThanOrEqual(50_000);

    expect((await readdir(temp)).sort()).toEqual([...keptTemp, "kask-fetch-Old111"].sort());

    const pruned = await sb.runCli(["gc"]);

    expect(pruned.exitCode).toBe(0);
    expect(pruned.stdout).toContain("2 abandoned temp folder(s)");
    expect(pruned.stdout).toContain("kask-fetch-Old111");
    expect(pruned.stdout).toMatch(/Freed [\d.]+ kB of disk space\./);

    expect((await readdir(temp)).sort()).toEqual(keptTemp);

    expect(await readdir(staging)).toEqual([freshStage]);
  });

  test("preserves dry-run on migrate --clean-links, guards Codex TOML & shared hook groups, and aligns reroute parity", async () => {
    const sb = await makeSandbox();

    await mkdir(join(sb.home, ".claude", "skills"), { recursive: true });

    const dangling = join(sb.home, ".claude", "skills", "broken-link");

    await symlink(join(sb.home, ".agents", "skills", "nonexistent"), dangling);

    const dryClean = await sb.runCli(["migrate", "--dry-run", "--clean-links", "--json"]);

    expect(dryClean.exitCode).toBe(0);
    expect(JSON.parse(dryClean.stdout).cleanLinks).toBe(false);

    expect((await lstat(dangling)).isSymbolicLink()).toBe(true);

    await writeFile(
      join(sb.home, ".claude", "settings.json"),
      JSON.stringify(
        {
          hooks: {
            PreToolUse: [
              {
                matcher: "Bash",
                hooks: [
                  { type: "command", command: "my-custom-guard" },
                  { type: "command", command: "kask hook-reroute --agent claude-code" },
                ],
              },
            ],
          },
        },
        null,
        2,
      ),
    );

    await mkdir(join(sb.home, ".codex"), { recursive: true });

    await writeFile(
      join(sb.home, ".codex", "config.toml"),
      ["[mcp_servers.kask]", 'command = "custom-kask"', 'args = ["mcp"]', ""].join("\n"),
    );

    const setupRes = await sb.runCli(["setup", "--mcp", "--hooks", "--json"]);

    expect(setupRes.exitCode).toBe(0);

    const claudeSettings = JSON.parse(
      await readFile(join(sb.home, ".claude", "settings.json"), "utf8"),
    ) as { hooks: { PreToolUse: Array<{ hooks: Array<{ command: string }> }> } };

    const allClaudeCommands = claudeSettings.hooks.PreToolUse.flatMap((g) =>
      g.hooks.map((h) => h.command),
    );

    expect(allClaudeCommands).toContain("my-custom-guard");
    expect(allClaudeCommands.some((c) => c.includes("hook-reroute"))).toBe(true);

    const codexToml = await readFile(join(sb.home, ".codex", "config.toml"), "utf8");

    expect(() => parseToml(codexToml)).not.toThrow();
    expect(codexToml).toContain('command = "custom-kask"');

    const installSrcHook = await sb.runCli(["hook-reroute", "--agent", "claude-code"], {
      stdin: JSON.stringify({
        tool_input: { command: "npx skills install vercel-labs/agent-skills" },
      }),
    });

    expect(JSON.parse(installSrcHook.stdout).hookSpecificOutput.permissionDecisionReason).toContain(
      "kask add vercel-labs/agent-skills",
    );

    const copyHook = await sb.runCli(["hook-reroute", "--agent", "claude-code"], {
      stdin: JSON.stringify({ tool_input: { command: "npx skills add acme/skills --copy" } }),
    });

    expect(JSON.parse(copyHook.stdout).hookSpecificOutput.permissionDecisionReason).toContain(
      "kask add acme/skills --use --copy",
    );

    const initHook = await sb.runCli(["hook-reroute", "--agent", "claude-code"], {
      stdin: JSON.stringify({ tool_input: { command: "npx skills init my-skill" } }),
    });

    expect(JSON.parse(initHook.stdout)).toEqual({});

    const noTargetSetup = await sb.runCli(["setup", "--json"]);

    expect(noTargetSetup.exitCode).toBe(1);
    expect(JSON.parse(noTargetSetup.stderr).code).toBe("INVALID_ARGS");
  });

  test("guards metadata symlinks, symlinked project GC, flat --copy symlink adoption, local path disambiguation, monorepo git-exclude, and Antigravity global use", async () => {
    const sb = await makeSandbox();

    const dir1 = join(sb.root, "one", "shared-repo");
    const dir2 = join(sb.root, "two", "shared-repo");

    await mkdir(join(dir1, "alpha", "references"), { recursive: true });

    await mkdir(join(dir2, "alpha"), { recursive: true });

    await writeFile(
      join(dir1, "alpha", "SKILL.md"),
      makeSkillMd("alpha", "Alpha from repo one", "# One\n"),
    );

    await symlink("../SKILL.md", join(dir1, "alpha", "references", "self.md"));

    await writeFile(
      join(dir2, "alpha", "SKILL.md"),
      makeSkillMd("alpha", "Alpha from repo two", "# Two\n"),
    );

    expect((await sb.runCli(["add", dir1])).exitCode).toBe(0);

    expect((await sb.runCli(["add", dir2])).exitCode).toBe(0);

    const escapedTarget = join(sb.root, "outside-lock.json");

    await writeFile(escapedTarget, "UNTOUCHED");

    const badProj = await sb.makeProject("symlink-meta-proj", { git: true });

    await mkdir(join(badProj, ".agents"), { recursive: true });

    await symlink(escapedTarget, join(badProj, ".agents", "skills-lock.json"));

    const symLockRes = await sb.runCli(["use", `${dir1}#alpha`, "--project", badProj, "--json"]);

    expect(symLockRes.exitCode).toBe(1);
    expect(JSON.parse(symLockRes.stderr).code).toBe("SECURITY_VIOLATION");

    expect(await readFile(escapedTarget, "utf8")).toBe("UNTOUCHED");

    const realProj = await sb.makeProject("real-gc-proj", { git: true });

    const aliasProj = join(sb.root, "alias-gc-proj");

    await symlink(realProj, aliasProj);

    expect(
      (await sb.runCli(["use", `${dir1}#alpha`, "--manual", "--project", aliasProj])).exitCode,
    ).toBe(0);

    const gcDry = await sb.runCli(["gc", "--dry-run", "--json"]);

    expect(gcDry.exitCode).toBe(0);
    expect(JSON.parse(gcDry.stdout).prunedProjections).toEqual([]);

    const copyProj = await sb.makeProject("copy-symlink-proj", { git: true });

    await mkdir(join(copyProj, ".agents", "skills", "alpha", "references"), { recursive: true });

    await writeFile(
      join(copyProj, ".agents", "skills", "alpha", "SKILL.md"),
      makeSkillMd("alpha", "Alpha from repo one", "# One\n"),
    );

    await writeFile(
      join(copyProj, ".agents", "skills", "alpha", "references", "self.md"),
      makeSkillMd("alpha", "Alpha from repo one", "# One\n"),
    );

    const unownedUse = await sb.runCli([
      "use",
      `${dir1}#alpha`,
      "--copy",
      "--project",
      copyProj,
      "--json",
    ]);

    expect(unownedUse.exitCode).toBe(1);
    expect(JSON.parse(unownedUse.stderr).code).toBe("OWNERSHIP_CONFLICT");

    await rm(join(copyProj, ".agents", "skills", "alpha"), { recursive: true, force: true });

    expect(
      (await sb.runCli(["use", `${dir1}#alpha`, "--copy", "--project", copyProj])).exitCode,
    ).toBe(0);

    await rm(join(copyProj, ".agents", ".kask-state.json"), { force: true });

    expect(
      (await sb.runCli(["install", "--frozen", "--project", copyProj, "--json"])).exitCode,
    ).toBe(0);

    const monoRoot = await sb.makeProject("mono-root", { git: true });

    const monoSub = join(monoRoot, "sub");

    await mkdir(monoSub, { recursive: true });

    expect((await sb.runCli(["use", `${dir2}#alpha`, "--project", monoSub])).exitCode).toBe(0);

    expect(
      await readFile(join(monoSub, ".agents", "skills", "alpha", "SKILL.md"), "utf8"),
    ).toContain("# Two");

    expect((await sb.runCli(["use", `${dir1}#alpha`, "--project", monoRoot])).exitCode).toBe(0);

    const excludeText = await readFile(join(monoRoot, ".git", "info", "exclude"), "utf8");

    expect(excludeText).toMatch(/# >>> kask managed \([0-9a-f]{12}\)/);
    expect(excludeText).toContain("sub/.agents/skills/alpha");
    expect(excludeText).toContain("\n# >>> kask managed\n");
    expect(excludeText).toContain("\n.agents/skills/alpha\n");

    expect((await sb.runCli(["agents", "--pin", "antigravity"])).exitCode).toBe(0);

    expect((await sb.runCli(["use", `${dir1}#alpha`, "-g", "--json"])).exitCode).toBe(0);

    expect(
      (await lstat(join(sb.home, ".gemini", "config", "skills", "alpha"))).isSymbolicLink(),
    ).toBe(true);
  });

  test("scopes OpenCode and Cursor reroute patterns to mapped command boundaries", async () => {
    const sb = await makeSandbox();

    await mkdir(join(sb.home, ".config", "opencode"), { recursive: true });

    await writeFile(join(sb.home, ".config", "opencode", "opencode.json"), "{}\n");

    await mkdir(join(sb.home, ".cursor"), { recursive: true });

    await writeFile(join(sb.home, ".cursor", "cli-config.json"), "{}\n");

    expect((await sb.runCli(["setup", "--hooks", "--json"])).exitCode).toBe(0);

    const ocPlugin = await readFile(
      join(sb.home, ".config", "opencode", "plugins", "kask-reroute.ts"),
      "utf8",
    );

    const cursorHooks = JSON.parse(
      await readFile(join(sb.home, ".cursor", "hooks.json"), "utf8"),
    ) as { hooks: { beforeShellExecution: Array<{ matcher: string }> } };

    const cursorRe = new RegExp(cursorHooks.hooks.beforeShellExecution[0]!.matcher);

    const ocMatch = /const LEGACY_SKILLS_CLI =\s*\/(.+)\/;/.exec(ocPlugin);

    expect(ocMatch).not.toBeNull();

    const ocRe = new RegExp(ocMatch![1]!);

    for (const re of [cursorRe, ocRe]) {
      expect(re.test("git commit -m 'docs: compare kask with npx skills add'")).toBe(false);
      expect(re.test("npx skills init my-skill")).toBe(false);
      expect(re.test("npx skills --help")).toBe(false);
      expect(re.test("ls skills add")).toBe(false);
      expect(re.test("cd app && npx skills add vercel-labs/agent-skills")).toBe(true);
      expect(re.test("sudo bunx skills@latest install acme/skills")).toBe(true);
    }
  });
});
