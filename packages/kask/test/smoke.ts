import { spawn, spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, join, resolve } from "node:path";
import { createInterface } from "node:readline";

import manifest from "../package.json" with { type: "json" };

const target = process.argv[2];

if (!target) throw new Error("Usage: bun packages/kask/test/smoke.ts <path-to-kask>");

const root = mkdtempSync(join(tmpdir(), "kask-smoke-"));
const binDir = join(root, "bin");
const command = join(binDir, "kask");

mkdirSync(binDir);

symlinkSync(resolve(target), command);

const env = {
  HOME: join(root, "home"),
  KASK_HOME: join(root, "kask"),
  PATH: `${binDir}${delimiter}${process.env.PATH}`,
  NO_COLOR: "1",
  NO_UPDATE_NOTIFIER: "1",
};

function expectEqual(label: string, actual: unknown, expected: unknown) {
  if (actual !== expected) {
    throw new Error(`${label}: expected ${String(expected)}, got ${String(actual)}`);
  }
}

function runKask(...args: string[]) {
  const result = spawnSync(command, args, { cwd: root, env, encoding: "utf8", timeout: 20_000 });

  expectEqual(`kask ${args.join(" ")} exit code (${result.stderr})`, result.status, 0);

  return result.stdout;
}

async function checkMcpServer() {
  const child = spawn(command, ["mcp", "--allow-root", root], { cwd: root, env, timeout: 20_000 });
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

  expectEqual("MCP tool count", tools.length, 6);

  expectEqual(
    "bundled kask skill is served",
    skills.some((skill: { uri: string }) => skill.uri === "skill://kask/SKILL.md"),
    true,
  );

  expectEqual("MCP stderr", errorText, "");
}

try {
  expectEqual("version", runKask("--version").trim(), `kask v${manifest.version}`);

  const setup = JSON.parse(runKask("setup", "--skills", "--json"));

  expectEqual("setup found the bundled skills", setup.actions.length > 0, true);

  const mcpConfig = JSON.parse(runKask("mcp", "config"));

  expectEqual("MCP launch command", mcpConfig.mcpServers.kask.command, "kask");

  await checkMcpServer();

  console.log(`✓ ${target}`);
} finally {
  rmSync(root, { recursive: true, force: true });
}
