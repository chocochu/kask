import { afterEach, describe, expect, test } from "bun:test";
import { mkdir, mkdtemp, realpath, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { captureExecute } from "crustjs/testing";

import { createApp } from "../app";

const tempDirs: string[] = [];

afterEach(async () => {
  while (tempDirs.length > 0) await rm(tempDirs.pop()!, { recursive: true, force: true });
});

async function sandbox() {
  const root = await realpath(await mkdtemp(join(tmpdir(), "kask-errors-")));

  tempDirs.push(root);

  const project = join(root, "proj");

  await mkdir(join(project, ".git"), { recursive: true });

  return {
    project,
    env: {
      ...process.env,
      HOME: join(root, "home"),
      KASK_HOME: join(root, "kask"),
      FORCE_COLOR: undefined,
      NO_COLOR: "1",
      NO_UPDATE_NOTIFIER: "1",
    },
  };
}

describe("error rendering", () => {
  test("a terminal gets the problem and the fix on separate lines, with paths shortened", async () => {
    const { project, env } = await sandbox();

    const run = (argv: string[]) =>
      captureExecute(createApp(), argv, { isTTY: true, env, cwd: project });

    const missing = await run(["inspect", "nope"]);

    expect(missing.exitCode).toBe(1);

    expect(missing.stderr.trimEnd().split("\n")).toEqual([
      'Error: Skill "nope" was not found in the local vault.',
      "→ Run `kask list` to see vault skills, or `kask add <owner>/<repo>` to fetch one.",
    ]);

    const frozen = await run(["install", "--frozen"]);

    expect(frozen.stderr).toContain('missing lockfile ".agents/skills-lock.json".');
    expect(frozen.stderr).not.toContain(project);

    const typo = await run(["lisst"]);

    expect(typo.stderr).toContain('Error: Unknown command "lisst".\n→ Did you mean `kask list`?');
    expect(typo.stderr).not.toContain("Available commands");

    expect((await run(["vault", "nope"])).stderr).toContain(
      "→ Run `kask vault --help` to see available commands.",
    );

    expect((await run(["list", "--nope"])).stderr).toContain("→ Run `kask list --help` for usage.");
  });

  test("pipes and --json keep the hint inside the one-line message", async () => {
    const { project, env } = await sandbox();

    const hint = "Run `kask list` to see vault skills, or `kask add <owner>/<repo>` to fetch one.";

    const piped = await captureExecute(createApp(), ["inspect", "nope"], { env, cwd: project });

    expect(piped.stderr.trimEnd()).toBe(
      `Error: Skill "nope" was not found in the local vault. ${hint}`,
    );

    const json = await captureExecute(createApp(), ["inspect", "nope", "--json"], {
      env,
      cwd: project,
    });

    expect(JSON.parse(json.stderr)).toEqual({
      code: "NOT_FOUND",
      message: `Skill "nope" was not found in the local vault. ${hint}`,
    });
  });
});
