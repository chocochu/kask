import { afterEach, describe, expect, test } from "bun:test";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { resolveCliLaunch } from "./mcp";

const tempDirs: string[] = [];

afterEach(async () => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();

    if (dir) {
      await rm(dir, { recursive: true, force: true });
    }
  }
});

describe("resolveCliLaunch", () => {
  test("ignores ephemeral _npx and project-local node_modules/.bin PATH entries", async () => {
    const root = await mkdtemp(join(tmpdir(), "kask-launch-"));

    tempDirs.push(root);

    const npxBinDir = join(root, ".npm", "_npx", "deadbeef", "node_modules", ".bin");

    await mkdir(npxBinDir, { recursive: true });

    const fakeNpxKask = join(npxBinDir, "kask");

    await writeFile(fakeNpxKask, "#!/bin/sh\necho ok\n", { mode: 0o755 });

    const origArgv1 = process.argv[1];

    process.argv[1] = fakeNpxKask;

    try {
      const launch = await resolveCliLaunch({ HOME: root, PATH: npxBinDir });

      expect(launch.command).toBe("npx");
      expect(launch.baseArgs).toEqual(["-y", "kask"]);
      expect(launch.ephemeralCache).toBe(true);

      const pnpmDlxBin = join(
        root,
        "Library",
        "Caches",
        "pnpm",
        "dlx",
        "abc123",
        "1",
        "node_modules",
        ".pnpm",
        "kask@0.1.0",
        "node_modules",
        "kask",
        "bin",
        "kask.js",
      );

      await mkdir(join(pnpmDlxBin, ".."), { recursive: true });

      await writeFile(pnpmDlxBin, "#!/usr/bin/env node\n", { mode: 0o755 });

      process.argv[1] = pnpmDlxBin;

      const pnpmLaunch = await resolveCliLaunch({ HOME: root, PATH: "" });

      expect(pnpmLaunch.command).toBe("npx");
      expect(pnpmLaunch.baseArgs).toEqual(["-y", "kask"]);
      expect(pnpmLaunch.ephemeralCache).toBe(true);
    } finally {
      process.argv[1] = origArgv1!;
    }
  });
});
