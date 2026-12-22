import { spawn, spawnSync } from "node:child_process";
import { once } from "node:events";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, join, resolve } from "node:path";
import { createInterface } from "node:readline";

import manifest from "../package.json" with { type: "json" };

const installDir = process.argv[2];

if (!installDir) {
  throw new Error("Usage: bun packages/kask/test/smoke.ts <directory-containing-kask>");
}

const root = mkdtempSync(join(tmpdir(), "kask-smoke-"));
const skillDir = join(root, "source", "smoke-skill");
const projectDir = join(root, "project");
const command = "kask";
const isWindows = process.platform === "win32";

const inherited = Object.fromEntries(
  ["ComSpec", "PATHEXT", "SystemRoot", "TEMP"].flatMap((key) =>
    process.env[key] ? [[key, process.env[key]]] : [],
  ),
);

const env = {
  ...inherited,
  HOME: join(root, "home"),
  USERPROFILE: join(root, "home"),
  KASK_HOME: join(root, "kask"),
  PATH: `${resolve(installDir)}${delimiter}${process.env.PATH}`,
  NO_COLOR: "1",
  NO_UPDATE_NOTIFIER: "1",
};

function expectEqual(label: string, actual: unknown, expected: unknown) {
  if (actual !== expected) {
    throw new Error(`${label}: expected ${String(expected)}, got ${String(actual)}`);
  }
}

function runKask(...args: string[]) {
  const result = spawnSync(command, args, {
    cwd: projectDir,
    env,
    encoding: "utf8",
    shell: isWindows,
    timeout: 20_000,
  });

  expectEqual(`kask ${args.join(" ")} exit code (${result.stderr})`, result.status, 0);

  return result.stdout;
}

async function checkMcpServer() {
  const child = spawn(command, ["mcp", "--allow-root", root], {
    cwd: projectDir,
    env,
    shell: isWindows,
    timeout: 20_000,
  });

  const closed = once(child, "close");
  let errorText = "";

  child.stderr.on("data", (chunk: Buffer) => {
    errorText += chunk.toString();
  });

  const lines = createInterface({ input: child.stdout })[Symbol.asyncIterator]();

  const notify = (message: object) =>
    child.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", ...message })}\n`);

  const request = async (id: number, method: string, params?: object) => {
    notify({ id, method, ...(params ? { params } : {}) });

    const line = await lines.next();

    if (line.done) throw new Error(`MCP server exited during ${method}: ${errorText}`);

    const reply = JSON.parse(line.value);

    expectEqual(`${method} reply id`, reply.id, id);

    return reply.result;
  };

  await request(1, "initialize", {
    protocolVersion: "2025-11-25",
    capabilities: {},
    clientInfo: { name: "smoke", version: "1.0.0" },
  });

  notify({ method: "notifications/initialized" });

  const { tools } = await request(2, "tools/list");

  const { skills } = await request(3, "skills/list");

  child.stdin.end();

  const [exitCode] = await closed;

  expectEqual("MCP server exit code after stdin closes", exitCode, 0);

  expectEqual("MCP tool count", tools.length, 6);

  expectEqual(
    "bundled kask skill is served",
    skills.some((skill: { uri: string }) => skill.uri === "skill://kask/SKILL.md"),
    true,
  );

  expectEqual("MCP stderr", errorText, "");
}

function checkSkillLifecycle() {
  runKask("add", join(root, "source"), "--json");

  runKask("use", "smoke-skill", "--json");

  for (const agentDir of [".agents", ".claude"]) {
    const activated = readFileSync(
      join(projectDir, agentDir, "skills", "smoke-skill", "SKILL.md"),
      "utf8",
    );

    expectEqual(`${agentDir} skill content`, activated.includes("name: smoke-skill"), true);
  }

  expectEqual("doctor", JSON.parse(runKask("doctor", "--json")).ok, true);

  runKask("unuse", "smoke-skill", "--json");

  runKask("remove", "smoke-skill", "--yes", "--json");

  expectEqual("gc", JSON.parse(runKask("gc", "--yes", "--json")).prunedTrees.length, 1);
}

try {
  mkdirSync(skillDir, { recursive: true });

  mkdirSync(projectDir);

  mkdirSync(join(root, "home", ".claude"), { recursive: true });

  writeFileSync(join(root, "home", ".claude", "settings.json"), "{}");

  writeFileSync(
    join(skillDir, "SKILL.md"),
    "---\nname: smoke-skill\ndescription: Checks a built kask\n---\n\n# Smoke\n",
  );

  expectEqual("version", runKask("--version").trim(), `kask v${manifest.version}`);

  const setup = JSON.parse(runKask("setup", "--skills", "--json"));

  expectEqual("setup found the bundled skills", setup.actions.length > 0, true);

  const mcpConfig = JSON.parse(runKask("mcp", "config"));

  expectEqual("MCP launch command", mcpConfig.mcpServers.kask.command, "kask");

  checkSkillLifecycle();

  await checkMcpServer();

  console.log(`✓ ${installDir}`);
} finally {
  rmSync(root, { recursive: true, force: true });
}
