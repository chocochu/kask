import { afterEach, describe, expect, test } from "bun:test";
import { mkdir, mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { captureExecute } from "crustjs/testing";

import { createApp } from "./app";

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
      { argv: ["implode", "--dry-run"], isTTY: true },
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
});
