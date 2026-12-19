import { afterEach, describe, expect, test } from "bun:test";
import { chmod, lstat, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { COMPLETION_MARKER_END, COMPLETION_MARKER_START, planCompletion } from "./completion";
import { upsertFencedBlock } from "./fs";
import { applyImplode, planImplode } from "./implode";
import { getShellRcPath } from "./shell";

const tempDirs: string[] = [];

async function makeTempHome() {
  const dir = await mkdtemp(join(tmpdir(), "kask-setup-test-"));

  tempDirs.push(dir);

  const home = join(dir, "home");
  const kaskHome = join(dir, "kask-home");

  await mkdir(home, { recursive: true });

  await mkdir(kaskHome, { recursive: true });

  return {
    dir,
    home,
    kaskHome,
    env: {
      HOME: home,
      KASK_HOME: kaskHome,
      XDG_CONFIG_HOME: join(home, ".config"),
    },
  };
}

afterEach(async () => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!;

    await rm(dir, { recursive: true, force: true });
  }
});

describe("setup completion and implode file safety", () => {
  test("upsertFencedBlock is byte-idempotent when text follows the managed block", () => {
    const initial = [
      "export FIRST=1",
      "",
      COMPLETION_MARKER_START,
      "old loader",
      COMPLETION_MARKER_END,
      "",
      "export LAST=2",
      "",
    ].join("\n");

    const first = upsertFencedBlock(
      initial,
      COMPLETION_MARKER_START,
      COMPLETION_MARKER_END,
      "new loader",
    );

    expect(first.changed).toBe(true);

    const second = upsertFencedBlock(
      first.content,
      COMPLETION_MARKER_START,
      COMPLETION_MARKER_END,
      "new loader",
    );

    expect(second.changed).toBe(false);
    expect(second.content).toBe(first.content);
  });

  test("planCompletion ignores commented completion lines and preserves concurrent edits on write", async () => {
    const { home, env } = await makeTempHome();

    const zshrc = join(home, ".zshrc");

    await writeFile(zshrc, '# eval "$(kask completion zsh)"\nexport KEEP=1\n');

    const plan = await planCompletion("zsh", env);

    expect(plan.installed).toBe(false);

    await writeFile(
      zshrc,
      '# eval "$(kask completion zsh)"\nexport KEEP=1\nexport ADDED_DURING_PROMPT=2\n',
    );

    await plan.write();

    const written = await readFile(zshrc, "utf8");

    expect(written).toContain("export KEEP=1");
    expect(written).toContain("export ADDED_DURING_PROMPT=2");
    expect(written).toContain(COMPLETION_MARKER_START);
  });

  test.skipIf(process.platform === "win32" || process.getuid?.() === 0)(
    "planCompletion propagates read errors instead of treating unreadable rc files as empty",
    async () => {
      const { home, env } = await makeTempHome();

      const zshrc = join(home, ".zshrc");

      await writeFile(zshrc, "export SECRET=1\n");

      await chmod(zshrc, 0o000);

      try {
        await expect(planCompletion("zsh", env)).rejects.toThrow();
      } finally {
        await chmod(zshrc, 0o600);
      }
    },
  );

  test.skipIf(process.platform !== "darwin")(
    "getShellRcPath preserves existing .profile and .bash_login on macOS",
    async () => {
      const { home, env } = await makeTempHome();

      await writeFile(join(home, ".profile"), "export PATH=$HOME/bin:$PATH\n");

      expect(getShellRcPath("bash", env)).toBe(join(home, ".profile"));

      await writeFile(join(home, ".bash_login"), "export LOGIN=1\n");

      expect(getShellRcPath("bash", env)).toBe(join(home, ".bash_login"));

      await writeFile(join(home, ".bash_profile"), "export PROFILE=1\n");

      expect(getShellRcPath("bash", env)).toBe(join(home, ".bash_profile"));
    },
  );

  test("applyImplode re-reads rc and jsonc files to keep concurrent edits and removes notifier-only KASK_HOME", async () => {
    const { home, kaskHome, env } = await makeTempHome();

    const zshrc = join(home, ".zshrc");
    const claudeConfig = join(home, ".claude.json");

    await writeFile(join(kaskHome, "update-notifier.json"), '{"lastCheckedAt":1}\n');

    await writeFile(
      claudeConfig,
      JSON.stringify({
        mcpServers: { kask: { command: "kask", args: ["mcp"] }, keep: { command: "echo" } },
      }),
    );

    const compPlan = await planCompletion("zsh", env);

    await compPlan.write();

    const implodePlan = await planImplode(env);

    expect(implodePlan.warnings).toEqual([]);
    expect(implodePlan.steps.some((s) => s.path === kaskHome)).toBe(true);

    const currentZshrc = await readFile(zshrc, "utf8");

    await writeFile(zshrc, `${currentZshrc}export ADDED_LATER=1\n`);

    await writeFile(
      claudeConfig,
      JSON.stringify({
        mcpServers: {
          kask: { command: "kask", args: ["mcp"] },
          keep: { command: "echo" },
          addedLater: { command: "cat" },
        },
      }),
    );

    await applyImplode(implodePlan.steps);

    expect(await readFile(zshrc, "utf8")).toBe("export ADDED_LATER=1\n");

    const updatedClaude = JSON.parse(await readFile(claudeConfig, "utf8")) as {
      mcpServers: Record<string, unknown>;
    };

    expect(updatedClaude.mcpServers).toEqual({
      keep: { command: "echo" },
      addedLater: { command: "cat" },
    });

    const kaskHomeExists = await lstat(kaskHome)
      .then(() => true)
      .catch(() => false);

    expect(kaskHomeExists).toBe(false);
  });
});
