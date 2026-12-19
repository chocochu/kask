import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { execFile } from "node:child_process";
import { lstat, mkdir, realpath, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

import { createTestSandbox, type TestSandbox } from "./sandbox.test-utils";

const CLI_SOURCE_ENTRY = fileURLToPath(new URL("../src/cli.ts", import.meta.url));

const execFileAsync = promisify(execFile);

const exists = (path: string) =>
  lstat(path).then(
    () => true,
    () => false,
  );

async function makeSkillsSandbox() {
  const sb = await createTestSandbox();

  const buildOut = join(sb.root, "build");
  const skillDir = join(buildOut, "skills", "demo");

  await mkdir(skillDir, { recursive: true });

  await writeFile(
    join(skillDir, "SKILL.md"),
    "---\nname: demo\ndescription: Demo packaged skill.\n---\n\n# Demo\n",
  );

  const project = await realpath(await sb.makeProject("skills"));

  const skills = async (argv: string[], cwd = project) => {
    const { stdout, stderr } = await execFileAsync(
      process.execPath,
      [CLI_SOURCE_ENTRY, "skills", ...argv],
      { cwd, env: { ...sb.env, CRUST_INTERNAL_BUILD_OUT_DIR: buildOut } },
    ).catch((error: { stdout: string; stderr: string }) => error);

    return { stderr, json: JSON.parse(stdout || stderr) as unknown };
  };

  return { sb, project, skills };
}

describe("kask skills --json", () => {
  const sandboxes: TestSandbox[] = [];
  const runs: Record<string, { stderr: string; json: unknown }> = {};
  const paths = { globalHome: "", projectLink: "" };

  const state = {
    linkedAfterInstall: false,
    globalTouched: true,
    linkedAfterUninstall: true,
    homeTouched: true,
  };

  beforeAll(async () => {
    const local = await makeSkillsSandbox();

    sandboxes.push(local.sb);

    paths.projectLink = join(local.project, ".agents", "skills", "demo");

    runs.install = await local.skills(["install", "--all", "--json"]);

    state.linkedAfterInstall = await exists(paths.projectLink);

    state.globalTouched = await exists(join(local.sb.home, ".agents"));

    runs.repair = await local.skills(["repair", "--json"]);

    runs.uninstall = await local.skills(["uninstall", "--all", "--json"]);

    state.linkedAfterUninstall = await exists(paths.projectLink);

    const global = await makeSkillsSandbox();

    sandboxes.push(global.sb);

    paths.globalHome = global.sb.home;

    runs.homeInstall = await global.skills(["install", "--all", "--json"], global.sb.home);

    state.homeTouched = await exists(join(global.sb.home, ".agents"));

    runs.globalInstall = await global.skills(["install", "--all", "--scope", "global", "--json"]);
  });

  afterAll(async () => {
    await Promise.all(sandboxes.map((sb) => sb.cleanup()));
  });

  test("install --all prints the resulting project links and leaves ~/.agents untouched", () => {
    expect(runs.install!.stderr).toContain('Installed "demo"');

    expect(runs.install!.json).toMatchObject({
      action: "install",
      scope: "project",
      skills: [{ name: "demo", links: [{ outputDir: paths.projectLink, status: "linked" }] }],
    });

    expect(state.linkedAfterInstall).toBe(true);
    expect(state.globalTouched).toBe(false);
  });

  test("repair and uninstall print their results", () => {
    expect(runs.repair!.json).toMatchObject({ action: "repair", scope: "project" });

    expect(runs.uninstall!.json).toEqual({
      action: "uninstall",
      scope: "project",
      skills: [{ name: "demo", links: [] }],
    });

    expect(state.linkedAfterUninstall).toBe(false);
  });

  test("refuses the home directory as a project scope instead of linking globally", () => {
    expect(runs.homeInstall!.json).toMatchObject({ code: "INVALID_ARGS" });

    expect(state.homeTouched).toBe(false);
  });

  test("--scope global targets ~/.agents/skills only when passed explicitly", () => {
    expect(runs.globalInstall!.json).toMatchObject({
      action: "install",
      scope: "global",
      skills: [
        {
          name: "demo",
          links: [{ outputDir: join(paths.globalHome, ".agents", "skills", "demo") }],
        },
      ],
    });
  });
});
