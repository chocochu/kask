import { afterAll, afterEach, beforeAll, describe, expect, test } from "bun:test";
import { chmod, lstat, mkdir, readdir, readFile, readlink, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import { parse as parseJsonc } from "jsonc-parser/lib/esm/main.js";

import {
  createBareGitSkillRepo,
  createTestSandbox,
  makeSkillMd,
  type TestSandbox,
} from "./sandbox.test-utils";

const CLI_SOURCE_ENTRY = fileURLToPath(new URL("../src/cli.ts", import.meta.url));

const sandboxes: TestSandbox[] = [];

async function makeSandbox() {
  const sb = await createTestSandbox();

  sandboxes.push(sb);

  return sb;
}

afterEach(async () => {
  while (sandboxes.length > 0) {
    const sb = sandboxes.pop()!;

    await sb.cleanup();
  }
});

describe("Phase 3: Bundled skill, hook-reroute, and setup", () => {
  test("hook-reroute intercepts legacy skills CLI across all 5 harnesses and respects KASK_BYPASS=1 & non-skills pass-through", async () => {
    const sb = await makeSandbox();

    const ccRes = await sb.runCli(["hook-reroute", "--agent", "claude-code"], {
      stdin: JSON.stringify({
        tool_name: "Bash",
        tool_input: { command: "npx skills add emilkowalski/skills --skill animate -y" },
      }),
    });

    expect(ccRes.exitCode).toBe(0);

    const ccJson = JSON.parse(ccRes.stdout) as {
      hookSpecificOutput: { permissionDecision: string; permissionDecisionReason: string };
    };

    expect(ccJson.hookSpecificOutput.permissionDecision).toBe("deny");

    expect(ccJson.hookSpecificOutput.permissionDecisionReason).toContain(
      "kask add emilkowalski/skills -s animate",
    );

    const curRes = await sb.runCli(["hook-reroute", "--agent", "cursor"], {
      stdin: JSON.stringify({
        hook_event_name: "beforeShellExecution",
        command: "bunx skills add vercel-labs/agent-skills -g",
      }),
    });

    expect(curRes.exitCode).toBe(0);

    const curJson = JSON.parse(curRes.stdout) as {
      permission: string;
      agent_message: string;
    };

    expect(curJson.permission).toBe("deny");
    expect(curJson.agent_message).toContain("kask add vercel-labs/agent-skills --use -g");

    const curPassRes = await sb.runCli(["hook-reroute", "--agent", "cursor"], {
      stdin: JSON.stringify({ command: "KASK_BYPASS=1 npx skills add x" }),
    });

    expect(JSON.parse(curPassRes.stdout)).toEqual({ permission: "ask" });

    const codexRes = await sb.runCli(["hook-reroute", "--agent", "codex"], {
      stdin: JSON.stringify({ tool_input: { command: "pnpx skills find animation" } }),
    });

    expect(JSON.parse(codexRes.stdout).decision).toBe("block");
    expect(JSON.parse(codexRes.stdout).reason).toContain("kask search animation");

    const gemRes = await sb.runCli(["hook-reroute", "--agent", "gemini-cli"], {
      stdin: JSON.stringify({ tool_input: { command: "skills update" } }),
    });

    expect(JSON.parse(gemRes.stdout).decision).toBe("deny");
    expect(JSON.parse(gemRes.stdout).reason).toContain("kask update --diff");

    const checkRes = await sb.runCli(["hook-reroute", "--agent", "gemini-cli"], {
      stdin: JSON.stringify({ tool_input: { command: "npx skills check" } }),
    });

    expect(JSON.parse(checkRes.stdout).decision).toBe("deny");
    expect(JSON.parse(checkRes.stdout).reason).toContain("kask outdated");

    const passRes = await sb.runCli(["hook-reroute", "--agent", "claude-code"], {
      stdin: JSON.stringify({ tool_input: { command: "npx tsc --noEmit" } }),
    });

    expect(JSON.parse(passRes.stdout)).toEqual({});

    const bypassInline = await sb.runCli(["hook-reroute", "--agent", "claude-code"], {
      stdin: JSON.stringify({
        tool_input: { command: "KASK_BYPASS=1 npx skills add emilkowalski/skills" },
      }),
    });

    expect(JSON.parse(bypassInline.stdout)).toEqual({});

    const bypassEnv = await sb.runCli(["hook-reroute", "--agent", "claude-code"], {
      env: { KASK_BYPASS: "1" },
      stdin: JSON.stringify({
        tool_input: { command: "npx skills add emilkowalski/skills" },
      }),
    });

    expect(JSON.parse(bypassEnv.stdout)).toEqual({});

    const chainedRes = await sb.runCli(["hook-reroute", "--agent", "claude-code"], {
      stdin: JSON.stringify({
        tool_input: { command: "cd web && npx skills add emilkowalski/skills -s animate" },
      }),
    });

    const chainedJson = JSON.parse(chainedRes.stdout) as {
      hookSpecificOutput: { permissionDecision: string; permissionDecisionReason: string };
    };

    expect(chainedJson.hookSpecificOutput.permissionDecision).toBe("deny");

    expect(chainedJson.hookSpecificOutput.permissionDecisionReason).toContain(
      "kask add emilkowalski/skills -s animate",
    );

    const commentedRes = await sb.runCli(["hook-reroute", "--agent", "claude-code"], {
      stdin: JSON.stringify({
        tool_input: { command: 'echo "done" # npx skills add emilkowalski/skills' },
      }),
    });

    expect(JSON.parse(commentedRes.stdout)).toEqual({});

    const subshellRes = await sb.runCli(["hook-reroute", "--agent", "claude-code"], {
      stdin: JSON.stringify({
        tool_input: {
          command:
            'if true; then (bunx skills add emilkowalski/skills -s "spring animate" 2>/dev/null); fi',
        },
      }),
    });

    const subshellJson = JSON.parse(subshellRes.stdout) as {
      hookSpecificOutput: { permissionDecision: string; permissionDecisionReason: string };
    };

    expect(subshellJson.hookSpecificOutput.permissionDecision).toBe("deny");

    expect(subshellJson.hookSpecificOutput.permissionDecisionReason).toContain(
      "kask add emilkowalski/skills -s 'spring animate'",
    );
  });

  test("setup --skills --mcp --hooks touches ONLY detected harnesses, preserves existing configs, is idempotent, and writes shell shims", async () => {
    const sb = await makeSandbox();

    await mkdir(join(sb.home, ".claude"), { recursive: true });

    await writeFile(
      join(sb.home, ".claude", "settings.json"),
      JSON.stringify({ theme: "dark", existingKey: true }, null, 2),
    );

    await writeFile(
      join(sb.home, ".claude.json"),
      JSON.stringify({ mcpServers: { existingServer: { command: "echo" } } }, null, 2),
    );

    await mkdir(join(sb.home, ".config", "opencode"), { recursive: true });

    await writeFile(
      join(sb.home, ".config", "opencode", "opencode.jsonc"),
      '{\n  // keep user comment\n  "model": "default",\n  "mcp": { "kask": { "type": "local", "command": ["kask", "mcp"], "enabled": true } },\n}\n',
    );

    const setupRes = await sb.runCli(["setup", "--skills", "--mcp", "--hooks", "--json"]);

    expect(setupRes.exitCode).toBe(0);

    expect((await lstat(join(sb.home, ".agents", "skills", "kask"))).isSymbolicLink()).toBe(true);

    expect((await lstat(join(sb.home, ".claude", "skills", "kask"))).isSymbolicLink()).toBe(true);

    expect(
      (
        await lstat(join(sb.home, ".agents", "skills", "kask-migrate-and-reroute"))
      ).isSymbolicLink(),
    ).toBe(true);

    const bundledTarget = await readlink(
      join(sb.home, ".agents", "skills", "kask-migrate-and-reroute"),
    );

    expect(bundledTarget).toStartWith(
      join(sb.kaskHome, "bundled", "kask-migrate-and-reroute", "sha256-"),
    );

    expect(
      (
        await lstat(join(sb.home, ".claude", "skills", "kask-migrate-and-reroute"))
      ).isSymbolicLink(),
    ).toBe(true);

    expect(
      await lstat(join(sb.home, ".cursor"))
        .then(() => true)
        .catch(() => false),
    ).toBe(false);

    expect(
      await lstat(join(sb.home, ".codex"))
        .then(() => true)
        .catch(() => false),
    ).toBe(false);

    expect(
      await lstat(join(sb.home, ".gemini"))
        .then(() => true)
        .catch(() => false),
    ).toBe(false);

    const claudeSettings = JSON.parse(
      await readFile(join(sb.home, ".claude", "settings.json"), "utf8"),
    ) as { existingKey: boolean; hooks: { PreToolUse: unknown[] } };

    expect(claudeSettings.existingKey).toBe(true);
    expect(claudeSettings.hooks.PreToolUse.length).toBe(1);

    const claudeJson = JSON.parse(await readFile(join(sb.home, ".claude.json"), "utf8")) as {
      mcpServers: Record<string, unknown>;
    };

    expect(claudeJson.mcpServers.existingServer).toBeDefined();
    expect(claudeJson.mcpServers.kask).toBeDefined();

    const ocPlugin = await readFile(
      join(sb.home, ".config", "opencode", "plugins", "kask-reroute.ts"),
      "utf8",
    );

    expect(ocPlugin).toContain('ctx.tool.hook("execute.before"');

    const ocRaw = await readFile(join(sb.home, ".config", "opencode", "opencode.jsonc"), "utf8");

    expect(ocRaw).toContain("// keep user comment");

    const ocConfig = parseJsonc(ocRaw) as {
      model: string;
      mcp: { kask?: unknown; servers: Record<string, unknown> };
    };

    expect(ocConfig.model).toBe("default");
    expect(ocConfig.mcp.kask).toBeUndefined();
    expect(ocConfig.mcp.servers.kask).toMatchObject({ type: "local" });

    const repeatRes = await sb.runCli(["setup", "--skills", "--mcp", "--hooks", "--json"]);

    expect(repeatRes.exitCode).toBe(0);

    const claudeSettingsAfter = JSON.parse(
      await readFile(join(sb.home, ".claude", "settings.json"), "utf8"),
    ) as { hooks: { PreToolUse: unknown[] } };

    expect(claudeSettingsAfter.hooks.PreToolUse.length).toBe(1);

    const sb2 = await makeSandbox();

    await mkdir(join(sb2.home, ".cursor"), { recursive: true });

    await writeFile(join(sb2.home, ".cursor", "mcp.json"), "{}\n");

    await mkdir(join(sb2.home, ".codex"), { recursive: true });

    await writeFile(join(sb2.home, ".codex", "config.toml"), 'model = "gpt-5"\n');

    await mkdir(join(sb2.home, ".gemini"), { recursive: true });

    await writeFile(join(sb2.home, ".gemini", "settings.json"), "{}\n");

    expect((await sb2.runCli(["setup", "--mcp", "--hooks"])).exitCode).toBe(0);

    expect(
      JSON.parse(await readFile(join(sb2.home, ".cursor", "hooks.json"), "utf8")).hooks
        .beforeShellExecution.length,
    ).toBe(1);

    expect(
      JSON.parse(await readFile(join(sb2.home, ".codex", "hooks.json"), "utf8")).hooks.PreToolUse
        .length,
    ).toBe(1);

    expect(await readFile(join(sb2.home, ".codex", "config.toml"), "utf8")).toContain(
      "[mcp_servers.kask]",
    );

    expect(
      JSON.parse(await readFile(join(sb2.home, ".gemini", "settings.json"), "utf8")).hooks
        .BeforeTool.length,
    ).toBe(1);

    const bashShimRes = await sb.runCli(["setup", "--shell", "bash"]);

    expect(bashShimRes.exitCode).toBe(0);
    expect(bashShimRes.stdout).toContain("KASK_BYPASS");
    expect(bashShimRes.stdout).toContain("__kask_runner_shim");

    const fishShimRes = await sb.runCli(["setup", "--shell", "fish"]);

    expect(fishShimRes.exitCode).toBe(0);
    expect(fishShimRes.stdout).toContain("function __kask_runner_shim");

    expect((await sb.runCli(["setup", "--shell", "zsh", "--write"])).exitCode).toBe(0);

    expect(await readFile(join(sb.home, ".zshrc"), "utf8")).toContain("# >>> kask shell shim");
  });
});

describe("Phase 3: Live bash shell shim execution", () => {
  let sb: TestSandbox;
  let exitCode = -1;
  let lines: string[] = [];

  beforeAll(async () => {
    sb = await createTestSandbox();

    const bashShimRes = await sb.runCli(["setup", "--shell", "bash"]);

    const fakeBin = join(sb.root, "fake-bin");
    const fakeBinNoKask = join(sb.root, "fake-bin-no-kask");

    await mkdir(fakeBin, { recursive: true });

    await mkdir(fakeBinNoKask, { recursive: true });

    await writeFile(join(fakeBin, "kask"), '#!/bin/sh\necho "KASK_CALLED:$*"\n', { mode: 0o755 });

    await writeFile(join(fakeBin, "npx"), '#!/bin/sh\necho "NPX_CALLED:$*"\n', { mode: 0o755 });

    await writeFile(join(fakeBinNoKask, "npx"), '#!/bin/sh\necho "NPX_NO_KASK:$*"\n', {
      mode: 0o755,
    });

    const shimScript = `set -e
${bashShimRes.stdout}
a=keep
npx skills add vercel-labs/agent-skills --skill web-design-guidelines -y
npx other-tool --version
KASK_BYPASS=1 npx skills add vercel-labs/agent-skills
npx skills init my-skill
npx skills list >/dev/null
echo "VAR_A:$a"
PATH="${fakeBinNoKask}" npx skills add vercel-labs/agent-skills
`;

    const bashProc = Bun.spawn(["bash", "-c", shimScript], {
      env: { ...sb.env, PATH: `${fakeBin}:${sb.env.PATH}` },
      stdout: "pipe",
      stderr: "pipe",
    });

    const bashOut = await new Response(bashProc.stdout).text();

    exitCode = await bashProc.exited;

    lines = bashOut.trim().split("\n");
  });

  afterAll(async () => {
    if (sb) {
      await sb.cleanup();
    }
  });

  test("intercepts npx skills add, passes other tools, honors KASK_BYPASS=1, and falls back when kask is absent", () => {
    expect(exitCode).toBe(0);
    expect(lines[0]).toBe("KASK_CALLED:add vercel-labs/agent-skills -s web-design-guidelines");
    expect(lines[1]).toBe("NPX_CALLED:other-tool --version");
    expect(lines[2]).toBe("NPX_CALLED:skills add vercel-labs/agent-skills");
    expect(lines[3]).toBe("NPX_CALLED:skills init my-skill");
    expect(lines[4]).toBe("VAR_A:keep");
    expect(lines[5]).toBe("NPX_NO_KASK:skills add vercel-labs/agent-skills");
  });
});

describe("completion", () => {
  test("prints the script whenever stdout is not a terminal, even from an interactive shell", async () => {
    const sb = await makeSandbox();

    const piped = await sb.runInteractiveCli(["completion", "zsh"]).done;

    expect(piped.exitCode).toBe(0);
    expect(piped.stdout.startsWith("#compdef kask\n")).toBe(true);

    expect(await readdir(sb.home)).toEqual([]);

    const noShell = await sb.runCli(["completion"]);

    expect(noShell.exitCode).toBe(1);
    expect(noShell.stderr).toContain("Specify a shell");

    const outDir = join(sb.root, "completions");

    expect((await sb.runCli(["completion", "--output-dir", outDir])).exitCode).toBe(0);

    expect((await readdir(outDir)).sort()).toEqual(["_kask", "kask", "kask.fish", "kask.ps1"]);
  });

  test("--write adds one loader per shell, once, and respects a hand-written one", async () => {
    const sb = await makeSandbox();

    const zshrc = join(sb.home, ".zshrc");
    const fishFile = join(sb.home, ".config", "fish", "completions", "kask.fish");

    await writeFile(zshrc, "export KEEP=1\n");

    await writeFile(join(sb.home, ".bashrc"), "");

    for (let i = 0; i < 2; i += 1) {
      for (const shell of ["zsh", "bash", "fish"]) {
        expect((await sb.runCli(["completion", shell, "--write"])).exitCode).toBe(0);
      }
    }

    expect(await readFile(zshrc, "utf8")).toBe(
      [
        "export KEEP=1",
        "",
        "# >>> kask completion",
        "(( $+functions[compdef] )) || { autoload -Uz compinit && compinit -i; }",
        '_kask_load() { eval "$(kask completion zsh)" && _kask "$@"; }',
        "compdef _kask_load kask",
        "# <<< kask completion",
        "",
      ].join("\n"),
    );

    expect(await readFile(join(sb.home, ".bashrc"), "utf8")).toBe(
      [
        "# >>> kask completion",
        '_kask_load() { eval "$(kask completion bash)" && _kask "$@"; }',
        "complete -o default -F _kask_load kask",
        "# <<< kask completion",
        "",
      ].join("\n"),
    );

    expect(await readFile(fishFile, "utf8")).toBe(
      "# >>> kask completion\nkask completion fish | source\n# <<< kask completion\n",
    );

    expect((await sb.runCli(["completion", "zsh", "--write"])).stdout).toContain(
      "already set up in ~/.zshrc",
    );

    const handWritten = "source <(kask completion zsh)\n";

    await writeFile(zshrc, handWritten);

    expect((await sb.runCli(["completion", "zsh", "--write"])).stdout).toContain("already set up");

    expect(await readFile(zshrc, "utf8")).toBe(handWritten);
  });

  test("emits dynamic __complete hooks across shells, hides __complete from help, and resolves local candidates", async () => {
    const sb = await makeSandbox();

    const helpRes = await sb.runCli(["--help"]);

    expect(helpRes.exitCode).toBe(0);
    expect(helpRes.stdout).not.toContain("__complete");

    for (const [shell, expected] of [
      ["zsh", '{_kask_complete "kask use targets"}'],
      ["bash", "pos_complete='kask use targets'"],
      ["fish", '__complete -- "kask use targets"'],
      ["powershell", "Complete = 'kask use targets'"],
    ] as const) {
      const res = await sb.runCli(["completion", shell]);

      expect(res.exitCode).toBe(0);
      expect(res.stdout).toContain(expected);
      expect(res.stdout).toContain("kask unuse targets");
      expect(res.stdout).toContain("kask config get key");
      expect(res.stdout).toContain("kask agents --pin");
    }

    const fixture = await createBareGitSkillRepo(sb.root, "tab-repo", [
      { path: "skills/focus-flow/SKILL.md", content: makeSkillMd("focus-flow", "Focus flow") },
      { path: "skills/ui-casing/SKILL.md", content: makeSkillMd("ui-casing", "UI casing") },
    ]);

    expect((await sb.runCli(["add", fixture.bareDir, "--all"])).exitCode).toBe(0);

    expect((await sb.runCli(["preset", "set", "design", "focus-flow"])).exitCode).toBe(0);

    const useAll = await sb.runCli(["__complete", "--", "kask use targets", ""]);

    expect(useAll.exitCode).toBe(0);
    expect(useAll.stderr).toBe("");

    expect(useAll.stdout.trim().split("\n")).toEqual([
      "@design",
      "_local/tab-repo",
      "focus-flow",
      "ui-casing",
    ]);

    const usePreset = await sb.runCli(["__complete", "--", "kask use targets", "@"]);

    expect(usePreset.exitCode).toBe(0);
    expect(usePreset.stdout.trim().split("\n")).toEqual(["@design"]);

    const useRepoSkills = await sb.runCli(["__complete", "--", "kask use targets", "_local/"]);

    expect(useRepoSkills.exitCode).toBe(0);

    expect(useRepoSkills.stdout.trim().split("\n")).toEqual([
      "_local/tab-repo",
      "_local/tab-repo#focus-flow",
      "_local/tab-repo#ui-casing",
    ]);

    const proj = await sb.makeProject("tab-proj", { git: true });

    expect((await sb.runCli(["use", "focus-flow"], { cwd: proj })).exitCode).toBe(0);

    const unuseRes = await sb.runCli(["__complete", "--", "kask unuse targets", ""], {
      cwd: proj,
    });

    expect(unuseRes.exitCode).toBe(0);
    expect(unuseRes.stdout.trim().split("\n")).toEqual(["focus-flow"]);

    const getKeys = await sb.runCli(["__complete", "--", "kask config get key", ""]);

    const setKeys = await sb.runCli(["__complete", "--", "kask config set key", ""]);

    expect(getKeys.stdout.trim().split("\n")).toContain("vaultDir");
    expect(setKeys.stdout.trim().split("\n")).not.toContain("vaultDir");
    expect(setKeys.stdout.trim().split("\n")).toContain("defaults.copy");

    const staticChoice = await sb.runCli(["__complete", "--", "kask agents --mode", ""]);

    expect(staticChoice.exitCode).toBe(0);
    expect(staticChoice.stdout).toBe("");
  });
});

describe("Live bash dynamic completion", () => {
  let sb: TestSandbox | undefined;
  let exitCode = -1;
  let stderr = "";
  let lines: string[] = [];

  beforeAll(async () => {
    sb = await createTestSandbox();

    const fixture = await createBareGitSkillRepo(sb.root, "shell-repo", [
      { path: "skills/focus-flow/SKILL.md", content: makeSkillMd("focus-flow", "Focus flow") },
      { path: "skills/ui-casing/SKILL.md", content: makeSkillMd("ui-casing", "UI casing") },
    ]);

    await sb.runCli(["add", fixture.bareDir, "--all"]);

    await sb.runCli(["preset", "set", "design", "focus-flow"]);

    await sb.runCli(["preset", "set", "frontend", "ui-casing"]);

    const proj = await sb.makeProject("bash-proj", { git: true });

    await sb.runCli(["use", "_local/shell-repo", "--pack"], { cwd: proj });

    await sb.runCli(["use", "focus-flow"], { cwd: proj });

    await sb.runCli(["use", "ui-casing", "-g"], { cwd: proj });

    const binDir = join(sb.root, "bin");

    await mkdir(binDir, { recursive: true });

    const kaskShim = join(binDir, "kask");

    await writeFile(
      kaskShim,
      `#!/bin/sh\nexec "${process.execPath}" "${CLI_SOURCE_ENTRY}" "$@"\n`,
      "utf8",
    );

    await chmod(kaskShim, 0o755);

    const bashScriptRes = await sb.runCli(["completion", "bash"]);

    const compPath = join(sb.root, "kask.bash");

    await writeFile(compPath, bashScriptRes.stdout, "utf8");

    const probe = [
      `source "${compPath}"`,
      `COMP_WORDBREAKS=$' \\t\\n"\\'@><=;|&(:'`,
      `run_case() { COMP_LINE="$1"; shift; COMP_WORDS=("$@"); COMP_CWORD=$(( ${"${#COMP_WORDS[@]}"} - 1 )); _kask; printf '%s\\n' "${"${COMPREPLY[*]}"}"; }`,
      `run_case 'kask use @des' kask use @ des`,
      `run_case 'kask use @f' kask use @ f`,
      `run_case 'kask use focus-flow @des' kask use focus-flow @ des`,
      `run_case 'kask inspect _loc' kask inspect _loc`,
      `run_case 'kask unuse -g ' kask unuse -g ''`,
      `run_case 'kask unuse --unpromote ' kask unuse --unpromote ''`,
      `run_case 'kask unuse --from-pack ' kask unuse --from-pack ''`,
    ].join("\n");

    const proc = Bun.spawn(["bash", "--norc", "--noprofile", "-c", probe], {
      cwd: proj,
      env: {
        ...sb.env,
        PATH: `${binDir}:${sb.env.PATH ?? "/usr/bin:/bin"}`,
      },
      stdout: "pipe",
      stderr: "pipe",
    });

    const [out, err, code] = await Promise.all([
      new Response(proc.stdout).text(),
      new Response(proc.stderr).text(),
      proc.exited,
    ]);

    exitCode = code;

    stderr = err;

    lines = out.trimEnd().split("\n");
  });

  afterAll(async () => {
    if (sb) {
      await sb.cleanup();
    }
  });

  test("preserves Bash 5 @ presets, owner prefixes, and scoped unuse flags", () => {
    expect(exitCode).toBe(0);
    expect(stderr).toBe("");

    expect(lines).toEqual([
      "@design",
      "@frontend",
      "@design",
      "_local/shell-repo#focus-flow _local/shell-repo#ui-casing",
      "ui-casing",
      "focus-flow",
      "focus-flow ui-casing",
    ]);
  });
});

describe("implode", () => {
  test("removes setup integrations, vault skill links, and KASK_HOME while keeping user config", async () => {
    const sb = await makeSandbox();

    const exists = (p: string) =>
      lstat(p)
        .then(() => true)
        .catch(() => false);

    await mkdir(join(sb.home, ".claude"), { recursive: true });

    await mkdir(join(sb.home, ".config", "opencode"), { recursive: true });

    await writeFile(join(sb.home, ".config", "opencode", "opencode.json"), "{}\n");

    await writeFile(
      join(sb.home, ".claude.json"),
      JSON.stringify({ mcpServers: { other: { command: "echo" } } }),
    );

    await writeFile(join(sb.home, ".zshrc"), "export KEEP=1\n");

    const skillSrc = join(sb.root, "skill-src", "demo");

    await mkdir(skillSrc, { recursive: true });

    await writeFile(join(skillSrc, "SKILL.md"), makeSkillMd("demo", "Demo skill", "# Demo\n"));

    const project = await sb.makeProject("proj", { git: true });

    for (const argv of [
      ["setup", "--skills", "--mcp", "--hooks"],
      ["setup", "--shell", "zsh", "--write"],
      ["completion", "zsh", "--write"],
      ["completion", "fish", "--write"],
      ["add", join(sb.root, "skill-src")],
      ["use", "demo", "-g"],
    ]) {
      expect((await sb.runCli(argv)).exitCode).toBe(0);
    }

    expect((await sb.runCli(["use", "demo"], { cwd: project })).exitCode).toBe(0);

    const links = [
      join(sb.home, ".agents", "skills", "kask"),
      join(sb.home, ".agents", "skills", "demo"),
      join(sb.home, ".claude", "skills", "demo"),
      join(project, ".agents", "skills", "demo"),
    ];

    const dryRun = await sb.runCli(["implode", "--dry-run", "--json"]);

    expect(dryRun.exitCode).toBe(0);

    const plan = JSON.parse(dryRun.stdout) as {
      removed: Array<{ path: string }>;
      install: { uninstallCommand: string | null };
    };

    expect(plan.install.uninstallCommand).toBeNull();
    expect(plan.removed.map((r) => r.path)).toContain(sb.kaskHome);

    expect(await exists(sb.kaskHome)).toBe(true);

    expect((await sb.runCli(["implode"])).exitCode).not.toBe(0);

    expect(await exists(sb.kaskHome)).toBe(true);

    expect((await sb.runCli(["implode", "--yes"])).exitCode).toBe(0);

    expect(await exists(sb.kaskHome)).toBe(false);

    for (const link of links) expect(await exists(link)).toBe(false);

    expect(await exists(join(sb.home, ".config", "opencode", "plugins", "kask-reroute.ts"))).toBe(
      false,
    );

    expect(JSON.parse(await readFile(join(sb.home, ".claude.json"), "utf8"))).toEqual({
      mcpServers: { other: { command: "echo" } },
    });

    expect(await readFile(join(sb.home, ".claude", "settings.json"), "utf8")).not.toContain(
      "hook-reroute",
    );

    expect(
      parseJsonc(await readFile(join(sb.home, ".config", "opencode", "opencode.json"), "utf8")),
    ).not.toHaveProperty("mcp.servers.kask");

    expect(await readFile(join(sb.home, ".zshrc"), "utf8")).toBe("export KEEP=1\n");

    expect(await exists(join(sb.home, ".config", "fish", "completions", "kask.fish"))).toBe(false);

    expect(await exists(join(project, ".agents", "skills-lock.json"))).toBe(true);

    expect((await sb.runCli(["implode", "--yes"])).stdout).toContain("Nothing to remove.");
  });

  test("refuses a KASK_HOME that contains the home directory", async () => {
    const sb = await makeSandbox();

    const res = await sb.runCli(["implode", "--yes"], { env: { KASK_HOME: sb.root } });

    expect(res.exitCode).not.toBe(0);
    expect(res.stderr).toContain("Refusing to delete KASK_HOME");

    expect(await readdir(sb.root)).toContain("home");
  });
});
