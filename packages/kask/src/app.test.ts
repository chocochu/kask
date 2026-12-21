import { afterEach, describe, expect, test } from "bun:test";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { captureExecute } from "crustjs/testing";

import { createApp, executeKask } from "./app";

const tempDirs: string[] = [];

afterEach(async () => {
  while (tempDirs.length > 0) await rm(tempDirs.pop()!, { recursive: true, force: true });
});

async function makeTempEnv() {
  const root = await mkdtemp(join(tmpdir(), "kask-notifier-"));

  tempDirs.push(root);

  const home = join(root, "home");
  const kaskHome = join(root, "kask-home");

  await mkdir(home, { recursive: true });

  await mkdir(kaskHome, { recursive: true });

  return {
    root,
    kaskHome,
    env: {
      HOME: home,
      KASK_HOME: kaskHome,
      PATH: process.env.PATH ?? "/usr/bin:/bin",
      TERM: "xterm-256color",
      NO_COLOR: "1",
      CI: undefined,
      NO_UPDATE_NOTIFIER: undefined,
    } satisfies Record<string, string | undefined>,
  };
}

describe("updateNotifier extension", () => {
  test("notifies once per newer version on TTY stderr and caches inside KASK_HOME", async () => {
    const { root, kaskHome, env } = await makeTempEnv();

    let lookups = 0;

    const app = createApp({
      updateNotifier: {
        latestVersion: () => {
          lookups += 1;

          return "99.0.0";
        },
      },
    });

    const first = await captureExecute(app, ["list"], { cwd: root, env, isTTY: true });

    expect(first.exitCode).toBe(0);
    expect(lookups).toBe(1);
    expect(first.stderr).toContain("Update available");
    expect(first.stderr).toContain("99.0.0");
    expect(first.stderr).toContain("Run kask self-update");
    expect(first.stdout).not.toContain("Update available");

    const cache = JSON.parse(await readFile(join(kaskHome, "update-notifier.json"), "utf8")) as {
      latestVersion?: string;
      lastNotifiedVersion?: string;
    };

    expect(cache.latestVersion).toBe("99.0.0");
    expect(cache.lastNotifiedVersion).toBe("99.0.0");

    const second = await captureExecute(app, ["list"], { cwd: root, env, isTTY: true });

    expect(second.exitCode).toBe(0);
    expect(lookups).toBe(1);
    expect(second.stderr).not.toContain("Update available");
  });

  test("suppresses update checks on --json, silent commands, pipes, CI, and NO_UPDATE_NOTIFIER", async () => {
    const { root, env } = await makeTempEnv();

    let lookups = 0;

    const app = createApp({
      updateNotifier: {
        latestVersion: () => {
          lookups += 1;

          return "99.0.0";
        },
      },
    });

    const cases: Array<{
      argv: string[];
      isTTY: boolean;
      extraEnv?: Record<string, string | undefined>;
    }> = [
      { argv: ["list", "--json"], isTTY: true },
      { argv: ["hook-reroute", "--command", "npx skills add a/b"], isTTY: true },
      { argv: ["setup", "--shell", "zsh"], isTTY: true },
      { argv: ["completion", "zsh"], isTTY: true },
      { argv: ["__complete", "--", "kask use targets", ""], isTTY: true },
      { argv: ["implode", "--dry-run"], isTTY: true },
      { argv: ["help"], isTTY: true },
      { argv: ["list"], isTTY: false },
      { argv: ["list"], isTTY: true, extraEnv: { CI: "1" } },
      { argv: ["list"], isTTY: true, extraEnv: { NO_UPDATE_NOTIFIER: "1" } },
    ];

    for (const c of cases) {
      const res = await captureExecute(app, c.argv, {
        cwd: root,
        env: { ...env, ...c.extraEnv },
        isTTY: c.isTTY,
      });

      expect(res.exitCode).toBe(0);
      expect(res.stderr).not.toContain("Update available");
    }

    expect(lookups).toBe(0);
  });

  test("suppresses notifier on piped stdout, isolates progress/notifier across executeKask, and keeps --json stderr clean", async () => {
    const { root, kaskHome, env } = await makeTempEnv();

    let lookups = 0;

    const app = createApp({
      updateNotifier: {
        latestVersion: async () => {
          lookups += 1;

          await Promise.resolve();

          return "99.0.0";
        },
      },
    });

    const makeStream = (isTTY: boolean) => {
      let text = "";

      return {
        isTTY,
        columns: 100,
        write(chunk: string | Uint8Array) {
          text += typeof chunk === "string" ? chunk : Buffer.from(chunk).toString("utf8");
        },
        read: () => text,
      };
    };

    const savedEnv = { ...process.env };
    const savedCwd = process.cwd();

    Object.assign(process.env, env);

    delete process.env.CI;

    delete process.env.NO_UPDATE_NOTIFIER;

    process.chdir(root);

    try {
      const pipedStdout = makeStream(false);
      const ttyStderr = makeStream(true);

      const pipedExit = await executeKask(app, {
        argv: ["list"],
        io: { stdout: pipedStdout, stderr: ttyStderr },
      });

      expect(pipedExit).toBe(0);
      expect(lookups).toBe(0);
      expect(ttyStderr.read()).not.toContain("Update available");

      const silentOut = makeStream(true);
      const silentErr = makeStream(true);
      const noisyOut = makeStream(true);
      const noisyErr = makeStream(true);

      const [silentCode, noisyCode] = await Promise.all([
        executeKask(app, {
          argv: ["hook-reroute", "--command", "npx skills add a/b", "--json"],
          io: { stdout: silentOut, stderr: silentErr },
        }),
        executeKask(app, {
          argv: ["list"],
          io: { stdout: noisyOut, stderr: noisyErr },
        }),
      ]);

      expect(silentCode).toBe(0);
      expect(noisyCode).toBe(0);
      expect(process.env.NO_UPDATE_NOTIFIER).toBeUndefined();
      expect(silentErr.read()).toBe("");
      expect(noisyErr.read()).toContain("Update available");
      expect(lookups).toBe(1);

      await writeFile(join(kaskHome, "config.json"), '{"version":1}\n');

      const implodeOut = makeStream(false);
      const implodeErr = makeStream(false);

      const implodeCode = await executeKask(app, {
        argv: ["implode", "--json"],
        io: { stdout: implodeOut, stderr: implodeErr },
      });

      expect(implodeCode).not.toBe(0);
      expect(implodeOut.read()).toBe("");
      expect(JSON.parse(implodeErr.read())).toMatchObject({ code: "CONFIRMATION_REQUIRED" });

      const mcpOut = makeStream(false);
      const mcpErr = makeStream(false);

      const mcpCode = await executeKask(app, {
        argv: ["mcp", "config", "--agent", "claude", "--json"],
        io: { stdout: mcpOut, stderr: mcpErr },
      });

      expect(mcpCode).toBe(0);
      expect(mcpErr.read()).toBe("");
      expect(JSON.parse(mcpOut.read())).toHaveProperty("mcpServers.kask");
    } finally {
      process.chdir(savedCwd);

      for (const key of Object.keys(process.env)) {
        if (!(key in savedEnv)) delete process.env[key];
      }

      Object.assign(process.env, savedEnv);
    }
  });
});
