import { afterEach, describe, expect, test } from "bun:test";
import { chmod, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { join, resolve } from "node:path";
import { stripVTControlCharacters } from "node:util";

import { captureExecute } from "crustjs/testing";
import type { InteractiveRun } from "crustjs/testing/interactive";

import { createApp } from "../src/app";
import { withProgressScope } from "../src/core/progress";
import { applyImplode } from "../src/setup/implode";
import { runVaultAutoLoop } from "../src/vault/auto";
import { readVaultLock } from "../src/vault/catalog";
import {
  createBareGitSkillRepo,
  createTestSandbox,
  makeSkillMd,
  type TestSandbox,
} from "./sandbox.test-utils";
import { StdioJsonRpcClient } from "./stdio-rpc.test-utils";

const sandboxes: TestSandbox[] = [];
const activeRuns: InteractiveRun[] = [];

async function makeSandbox() {
  const sb = await createTestSandbox();

  sandboxes.push(sb);

  return sb;
}

function trackRun(run: InteractiveRun) {
  activeRuns.push(run);

  return run;
}

function ttyEnv(sb: TestSandbox, extra?: Record<string, string | undefined>) {
  return {
    ...sb.env,
    CI: undefined,
    TERM: "xterm-256color",
    ...extra,
  };
}

afterEach(async () => {
  while (activeRuns.length > 0) {
    const run = activeRuns.pop()!;

    run.cancel();

    await run.done;
  }

  while (sandboxes.length > 0) {
    const sb = sandboxes.pop();

    if (sb) await sb.cleanup();
  }
});

describe("TTY progress indicators across CLI commands", () => {
  test("shows Crust progress on stderr for work commands and keeps fast local commands noise-free", async () => {
    const sb = await makeSandbox();

    const repoA = await createBareGitSkillRepo(sb.root, "repo-alpha", [
      {
        path: "skills/alpha-one/SKILL.md",
        content: makeSkillMd("alpha-one", "Alpha one", "# A1\n"),
      },
      {
        path: "skills/alpha-two/SKILL.md",
        content: makeSkillMd("alpha-two", "Alpha two", "# A2\n"),
      },
    ]);

    const repoB = await createBareGitSkillRepo(sb.root, "repo-beta", [
      { path: "skills/beta-one/SKILL.md", content: makeSkillMd("beta-one", "Beta one", "# B1\n") },
    ]);

    const proj = await sb.makeProject("tty-proj", { git: true });

    const app = createApp();

    const runTty = (argv: string[], cwd = proj) =>
      captureExecute(app, argv, { cwd, env: ttyEnv(sb), isTTY: true });

    const addA = await runTty(["add", repoA.bareDir, "--all"]);

    expect(addA.exitCode).toBe(0);
    expect(addA.stderr).toContain("✓ Fetched _local/repo-alpha (2 skills)");
    expect(addA.stderr).toContain("✓ Stored skills (2/2)");
    expect(addA.stdout).not.toContain("✓");

    const addB = await runTty(["add", repoB.bareDir, "--all"]);

    expect(addB.exitCode).toBe(0);
    expect(addB.stderr).toContain("✓ Fetched _local/repo-beta (1 skill)");
    expect(addB.stderr).toContain("✓ Stored skill");
    expect(addB.stderr).not.toContain("(1/1)");

    const listTty = await runTty(["list"]);

    expect(listTty.exitCode).toBe(0);
    expect(listTty.stderr).toBe("");

    const searchTty = await runTty(["search", "alpha"]);

    expect(searchTty.exitCode).toBe(0);
    expect(searchTty.stderr).toBe("");

    const inspectTty = await runTty(["inspect", "alpha-one"]);

    expect(inspectTty.exitCode).toBe(0);
    expect(inspectTty.stderr).toBe("");

    const outdatedTty = await runTty(["outdated"]);

    expect(outdatedTty.exitCode).toBe(0);
    expect(outdatedTty.stderr).toContain("✓ Checked repositories (2/2)");

    await repoA.commitFiles(
      [
        {
          path: "skills/alpha-one/SKILL.md",
          content: makeSkillMd("alpha-one", "Alpha one", "# A1 v2\n"),
        },
      ],
      "bump alpha-one",
    );

    const updateTty = await runTty(["update"]);

    expect(updateTty.exitCode).toBe(0);
    expect(updateTty.stderr).toContain("✓ Checked repositories (2/2)");

    const autoTty = await runTty(["vault", "auto"]);

    expect(autoTty.exitCode).toBe(0);
    expect(autoTty.stderr).toContain("✓ Checked repositories (2/2)");

    const useTty = await runTty(["use", "alpha-one", "beta-one"]);

    expect(useTty.exitCode).toBe(0);
    expect(useTty.stderr).toContain("✓ Activated 2 entries");

    const statusTty = await runTty(["status"]);

    expect(statusTty.exitCode).toBe(0);
    expect(statusTty.stderr).toContain("✓ Inspected project status");

    const doctorTty = await runTty(["doctor"]);

    expect(doctorTty.exitCode).toBe(0);
    expect(doctorTty.stderr).toContain("✓ Verified vault skills (3/3)");
    expect(doctorTty.stderr).toContain("✓ Checked active skills and lockfile drift");

    const upgradeTty = await runTty(["upgrade", "--dry-run"]);

    expect(upgradeTty.exitCode).toBe(0);
    expect(upgradeTty.stderr).toContain("✓ Checked project pins against vault");

    await rm(join(sb.kaskHome, "store", "trees"), { recursive: true, force: true });

    const installTty = await runTty(["install", "--frozen"]);

    expect(installTty.exitCode).toBe(0);
    expect(installTty.stderr).toContain("✓ Checked pinned trees · 2 missing (2/2)");
    expect(installTty.stderr).toContain("✓ Fetched _local/repo-alpha (1/1)");
    expect(installTty.stderr).toContain("✓ Fetched _local/repo-beta (1/1)");
    expect(installTty.stderr).toContain("✓ Restored skills from lockfile");

    const restoreTty = await runTty(["vault", "restore"]);

    expect(restoreTty.exitCode).toBe(0);
    expect(restoreTty.stderr).toContain("✓ Checked vault store · 1 to restore (3/3)");
    expect(restoreTty.stderr).toContain("✓ Fetched pinned source");
    expect(restoreTty.stderr).toContain("✓ Rebuilt vault catalog");

    const restoreCleanTty = await runTty(["vault", "restore"]);

    expect(restoreCleanTty.exitCode).toBe(0);
    expect(restoreCleanTty.stderr).toContain("✓ Checked vault store · all intact (3/3)");

    const unuseTty = await runTty(["unuse", "beta-one"]);

    expect(unuseTty.exitCode).toBe(0);
    expect(unuseTty.stderr).toContain("✓ Deactivated 1 entry");

    const gcTty = await runTty(["gc", "--dry-run"]);

    expect(gcTty.exitCode).toBe(0);
    expect(gcTty.stderr).toContain("✓ Scanned");

    const migrateTty = await runTty(["migrate", "--dry-run"]);

    expect(migrateTty.exitCode).toBe(0);
    expect(migrateTty.stderr).toContain("✓ Scanned legacy skills and symlinks");

    const setupTty = await runTty(["setup", "--skills", "--dry-run"]);

    expect(setupTty.exitCode).toBe(0);
    expect(setupTty.stderr).toContain("✓ Detected coding agents");
    expect(setupTty.stderr).toContain("✓ Planned setup changes");

    const agentsTty = await runTty(["agents"]);

    expect(agentsTty.exitCode).toBe(0);
    expect(agentsTty.stderr).toContain("✓ Detected");

    const cfgSetTty = await runTty(["config", "set", "trust.mode", "open"]);

    expect(cfgSetTty.exitCode).toBe(0);
    expect(cfgSetTty.stderr).toBe("");

    const cfgGetTty = await runTty(["config", "get", "trust.mode"]);

    expect(cfgGetTty.exitCode).toBe(0);
    expect(cfgGetTty.stderr).toBe("");
    expect(cfgGetTty.stdout.trim()).toBe("open");

    const presetSetTty = await runTty(["preset", "set", "starter", "alpha-one"]);

    expect(presetSetTty.exitCode).toBe(0);
    expect(presetSetTty.stderr).toBe("");

    const presetListTty = await runTty(["preset", "list"]);

    expect(presetListTty.exitCode).toBe(0);
    expect(presetListTty.stderr).toBe("");

    const presetRmTty = await runTty(["preset", "remove", "starter", "--yes"]);

    expect(presetRmTty.exitCode).toBe(0);
    expect(presetRmTty.stderr).toBe("");

    const mcpCfgTty = await runTty(["mcp", "config", "--agent", "cursor"]);

    expect(mcpCfgTty.exitCode).toBe(0);
    expect(mcpCfgTty.stderr).toBe("");

    const implodeTty = await runTty(["implode", "--dry-run"]);

    expect(implodeTty.exitCode).toBe(0);
    expect(implodeTty.stderr).toContain("✓ Scanned kask installation");

    const removeTty = await runTty(["remove", "_local/repo-beta", "--yes"]);

    expect(removeTty.exitCode).toBe(0);
    expect(removeTty.stderr).toContain("✓ Removed 1 skill from vault");
  });

  test("reports accurate outcomes for well-known fallback, doctor corruption, and partial vault auto failures", async () => {
    const sb = await makeSandbox();

    const proj = await sb.makeProject("err-proj", { git: true });

    const app = createApp();

    const runTty = (argv: string[], cwd = proj) =>
      captureExecute(app, argv, { cwd, env: ttyEnv(sb), isTTY: true });

    const httpRepo = await createBareGitSkillRepo(sb.root, "http-fallback", [
      {
        path: "skills/fallback-skill/SKILL.md",
        content: makeSkillMd("fallback-skill", "Fallback skill", "# Fallback\n"),
      },
    ]);

    const server = createServer((req, res) => {
      const urlPath = (req.url ?? "/").split("?")[0] ?? "/";
      const match = /^\/org\/repo(?:\.git)?\/(.+)$/.exec(urlPath);

      if (!match?.[1]) {
        res.statusCode = 404;

        res.end("not found");

        return;
      }

      const abs = join(httpRepo.bareDir, match[1]);

      void readFile(abs).then(
        (buf) => {
          res.statusCode = 200;

          res.end(buf);
        },
        () => {
          res.statusCode = 404;

          res.end("not found");
        },
      );
    });

    await new Promise<void>((resolveListen) => server.listen(0, "127.0.0.1", resolveListen));

    const addr = server.address();

    if (!addr || typeof addr === "string") throw new Error("Failed to bind local test server");

    try {
      const fallbackRes = await runTty(["add", `http://127.0.0.1:${addr.port}/org/repo`, "--all"]);

      expect(fallbackRes.exitCode).toBe(0);
      expect(fallbackRes.stderr).not.toContain("✗");
      expect(fallbackRes.stderr).toContain("✓ Fetched");
    } finally {
      await new Promise<void>((resolveClose) => server.close(() => resolveClose()));
    }

    const repoOk = await createBareGitSkillRepo(sb.root, "repo-ok", [
      { path: "skills/ok-skill/SKILL.md", content: makeSkillMd("ok-skill", "OK skill", "# OK\n") },
    ]);

    const repoBroken = await createBareGitSkillRepo(sb.root, "repo-broken", [
      {
        path: "skills/broken-skill/SKILL.md",
        content: makeSkillMd("broken-skill", "Broken skill", "# Broken\n"),
      },
    ]);

    await runTty(["add", repoOk.bareDir, "--all"]);

    await runTty(["add", repoBroken.bareDir, "--all"]);

    await repoOk.commitFiles(
      [
        {
          path: "skills/ok-skill/SKILL.md",
          content: makeSkillMd("ok-skill", "OK skill", "# OK v2\n"),
        },
      ],
      "bump ok-skill",
    );

    await repoBroken.commitFiles(
      [
        {
          path: "skills/broken-skill/SKILL.md",
          content: makeSkillMd("broken-skill", "Broken skill", "# Broken v2\n"),
        },
      ],
      "bump broken-skill",
    );

    const vaultBefore = await readVaultLock(sb.env);

    const brokenSkill = vaultBefore.repos["_local/repo-broken"]?.skills["broken-skill"];

    expect(brokenSkill).toBeDefined();

    const digestHex = brokenSkill!.treeDigest.replace(/^sha256:/, "");
    const corruptDir = join(sb.kaskHome, "store", "trees", `sha256-${digestHex}`);
    const corruptPath = join(corruptDir, "SKILL.md");

    await chmod(corruptDir, 0o755);

    await chmod(corruptPath, 0o644);

    await writeFile(corruptPath, "corrupted content\n");

    const corruptDoctor = await runTty(["doctor"]);

    expect(corruptDoctor.exitCode).toBe(1);
    expect(corruptDoctor.stderr).toContain("✗ Checked vault skills · 1 issue (3/3)");

    await rm(join(repoBroken.bareDir, "objects"), { recursive: true, force: true });

    await mkdir(join(repoBroken.bareDir, "objects"), { recursive: true });

    const autoApply = await runTty(["vault", "auto", "--apply"]);

    expect(autoApply.exitCode).toBe(1);
    expect(autoApply.stderr).toContain("✗ Checked 2 of 3 repositories (1 failed) (3/3)");
    expect(autoApply.stderr).toContain("✗ Updated 1 of 2 repositories (1 failed) (2/2)");
  });

  test("suppresses progress for mcp, hook-reroute, shell print, --json, CI, TERM=dumb, and pipes", async () => {
    const sb = await makeSandbox();

    const proj = await sb.makeProject("quiet-proj", { git: true });

    const configNamedRoot = join(sb.root, "config");

    await mkdir(configNamedRoot, { recursive: true });

    const app = createApp();

    const hookTty = await captureExecute(app, ["hook-reroute", "--command", "npx skills add a/b"], {
      cwd: proj,
      env: ttyEnv(sb),
      isTTY: true,
    });

    expect(hookTty.exitCode).toBe(0);
    expect(hookTty.stderr).toBe("");

    const setupShellTty = await captureExecute(app, ["setup", "--shell", "zsh"], {
      cwd: proj,
      env: ttyEnv(sb),
      isTTY: true,
    });

    expect(setupShellTty.exitCode).toBe(0);
    expect(setupShellTty.stderr).toBe("");

    const jsonTty = await captureExecute(app, ["doctor", "--json"], {
      cwd: proj,
      env: ttyEnv(sb),
      isTTY: true,
    });

    expect(jsonTty.exitCode).toBe(0);
    expect(jsonTty.stderr).toBe("");
    expect(JSON.parse(jsonTty.stdout)).toMatchObject({ ok: true });

    const ciTty = await captureExecute(app, ["doctor"], {
      cwd: proj,
      env: ttyEnv(sb, { CI: "1" }),
      isTTY: true,
    });

    expect(ciTty.exitCode).toBe(0);
    expect(ciTty.stderr).toBe("");

    const dumbTty = await captureExecute(app, ["doctor"], {
      cwd: proj,
      env: ttyEnv(sb, { TERM: "dumb" }),
      isTTY: true,
    });

    expect(dumbTty.exitCode).toBe(0);
    expect(dumbTty.stderr).toBe("");

    const pipeOut = await captureExecute(app, ["doctor"], { cwd: proj, env: ttyEnv(sb) });

    expect(pipeOut.exitCode).toBe(0);
    expect(pipeOut.stderr).toBe("");

    const cliEntry = resolve(import.meta.dir, "../src/cli.ts");

    const client = new StdioJsonRpcClient(
      [process.execPath, "run", cliEntry, "mcp", "--allow-root", configNamedRoot],
      { cwd: configNamedRoot, env: { ...sb.env, TERM: "xterm-256color" } },
    );

    try {
      await client.request("initialize", {
        protocolVersion: "2024-11-05",
        capabilities: {},
        clientInfo: { name: "progress-test", version: "1.0.0" },
      });

      const statusResp = await client.request("tools/call", {
        name: "project_status",
        arguments: { projectDir: configNamedRoot },
      });

      expect(statusResp.error).toBeUndefined();
      expect(client.stderrChunks.join("")).toBe("");
    } finally {
      await client.close();
    }
  });

  test("redacts secret URLs, stops cleanly on abort, and completes progress before interactive prompts", async () => {
    const sb = await makeSandbox();

    const proj = await sb.makeProject("safe-proj", { git: true });

    const app = createApp();

    const secretTarget = "https://alice:top-secret-token@example.com/org/repo.git?api_key=leakme";

    const useErr = await captureExecute(app, ["use", secretTarget], {
      cwd: proj,
      env: ttyEnv(sb),
      isTTY: true,
    });

    const progressSection = useErr.stderr.split("\nError:")[0] ?? "";

    expect(useErr.exitCode).toBe(1);
    expect(progressSection).toContain("✗ Activating example.com/org/repo");
    expect(progressSection).not.toContain("top-secret-token");
    expect(progressSection).not.toContain("leakme");

    const controller = new AbortController();
    const ran: string[] = [];

    const abortErr = await applyImplode(
      [
        {
          path: "/tmp/one",
          what: "step one",
          apply: async () => {
            ran.push("one");

            controller.abort();
          },
        },
        {
          path: "/tmp/two",
          what: "step two",
          apply: async () => {
            ran.push("two");
          },
        },
      ],
      controller.signal,
    ).catch((err: unknown) => err);

    expect(abortErr).toBeInstanceOf(Error);
    expect(ran).toEqual(["one"]);

    let loopStderr = "";
    const loopAbort = new AbortController();

    const sink = {
      isTTY: true,
      columns: 100,
      write(text: string) {
        loopStderr += text;

        if (stripVTControlCharacters(loopStderr).includes("Waiting 1m until pass 2")) {
          loopAbort.abort();
        }
      },
    };

    const loopSummary = await withProgressScope(
      { enabled: true, sink, env: { TERM: "xterm-256color" } },
      async () => {
        const gen = runVaultAutoLoop({
          apply: false,
          intervalSeconds: 60,
          signal: loopAbort.signal,
          env: sb.env,
        });

        while (true) {
          const step = await gen.next();

          if (step.done) return step.value;
        }
      },
    );

    const plainLoop = stripVTControlCharacters(loopStderr);

    expect(loopSummary.passes).toBe(1);
    expect(loopSummary.stoppedBySignal).toBe(true);
    expect(plainLoop).toContain("Waiting 1m until pass 2...");
    expect(plainLoop).not.toContain("Starting pass 2");

    const multiRepo = await createBareGitSkillRepo(sb.root, "pick-repo", [
      { path: "skills/pick-a/SKILL.md", content: makeSkillMd("pick-a", "Pick A", "# A\n") },
      { path: "skills/pick-b/SKILL.md", content: makeSkillMd("pick-b", "Pick B", "# B\n") },
    ]);

    const pickRun = trackRun(
      sb.runInteractiveCli(["add", multiRepo.bareDir, "--pick"], { cwd: proj, env: ttyEnv(sb) }),
    );

    await pickRun.waitFor(/Select skills to add/);

    pickRun.keys("space", "return");

    const pickRes = await pickRun.done;

    expect(pickRes.exitCode).toBe(0);
    expect(pickRes.stderr).toContain("✓ Fetched");
    expect(pickRes.stderr).toContain("✓ Stored skill");

    const setupRun = trackRun(
      sb.runInteractiveCli(["setup", "-y"], { cwd: proj, env: ttyEnv(sb) }),
    );

    await setupRun.waitFor(/Select kask integrations to configure/);

    setupRun.keys("return");

    const setupRes = await setupRun.done;

    const detectedCount = stripVTControlCharacters(setupRes.stderr).match(
      /✓ Detected coding agents/g,
    )?.length;

    expect(setupRes.exitCode).toBe(0);
    expect(detectedCount).toBe(1);
    expect(stripVTControlCharacters(setupRes.stderr)).not.toContain("✓ Planned setup changes");
  });
});
