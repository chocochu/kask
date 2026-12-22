import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { once } from "node:events";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, join, resolve } from "node:path";
import { createInterface } from "node:readline";
import { text } from "node:stream/consumers";

import { zipSync } from "fflate";

import manifest from "../package.json" with { type: "json" };

const installDir = process.argv[2];

if (!installDir) {
  throw new Error("Usage: bun packages/kask/test/smoke.ts <directory-containing-kask>");
}

const root = mkdtempSync(join(tmpdir(), "kask-smoke-"));
const skillDir = join(root, "source", "smoke-skill");
const projectDir = join(root, "project");
const tempDir = join(root, "tmp");
const command = "kask";
const isWindows = process.platform === "win32";

const inherited = Object.fromEntries(
  ["ComSpec", "PATHEXT", "SystemRoot"].flatMap((key) =>
    process.env[key] ? [[key, process.env[key]]] : [],
  ),
);

const env = {
  ...inherited,
  HOME: join(root, "home"),
  USERPROFILE: join(root, "home"),
  KASK_HOME: join(root, "kask"),
  TMPDIR: tempDir,
  TEMP: tempDir,
  TMP: tempDir,
  PATH: `${resolve(installDir)}${delimiter}${process.env.PATH}`,
  NO_COLOR: "1",
  NO_UPDATE_NOTIFIER: "1",
};

function expectEqual(label: string, actual: unknown, expected: unknown) {
  if (actual !== expected) {
    throw new Error(`${label}: expected ${String(expected)}, got ${String(actual)}`);
  }
}

async function spawnKask(args: string[]) {
  const child = spawn(command, args, {
    cwd: projectDir,
    env,
    shell: isWindows,
    stdio: ["ignore", "pipe", "pipe"],
    timeout: 30_000,
  });

  const [stdout, stderr, [exitCode]] = await Promise.all([
    text(child.stdout),
    text(child.stderr),
    once(child, "close"),
  ]);

  return { stdout, stderr, exitCode };
}

async function runKask(...args: string[]) {
  const { stdout, stderr, exitCode } = await spawnKask(args);

  expectEqual(`kask ${args.join(" ")} exit code (${stderr})`, exitCode, 0);

  return stdout;
}

async function runKaskJson(...args: string[]) {
  return JSON.parse(await runKask(...args, "--json"));
}

function skillMarkdown(name: string) {
  return `---\nname: ${name}\ndescription: Checks a built kask\n---\n\n# Smoke\n`;
}

async function startSkillSite() {
  const archives = new Map<string, Uint8Array>([
    [
      "smoke-tar",
      await new Bun.Archive(
        { "SKILL.md": skillMarkdown("smoke-tar") },
        { compress: "gzip" },
      ).bytes(),
    ],
    ["smoke-zip", zipSync({ "SKILL.md": new TextEncoder().encode(skillMarkdown("smoke-zip")) })],
  ]);

  const index = {
    $schema: "https://schemas.agentskills.io/discovery/0.2.0/schema.json",
    skills: [...archives].map(([name, bytes]) => ({
      name,
      type: "archive",
      description: "Checks a built kask",
      url: `/moved/${name}`,
      digest: `sha256:${createHash("sha256").update(bytes).digest("hex")}`,
    })),
  };

  return Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    fetch(request) {
      const { origin, pathname } = new URL(request.url);

      if (pathname === "/.well-known/agent-skills/index.json") return Response.json(index);

      if (pathname.startsWith("/moved/")) {
        return Response.redirect(`${origin}/${pathname.slice("/moved/".length)}`, 302);
      }

      const bytes = archives.get(pathname.slice(1));

      return bytes ? new Response(bytes) : new Response(null, { status: 404 });
    },
  });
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

  const callTool = async (id: number, name: string, args: object) => {
    const result = await request(id, "tools/call", { name, arguments: args });

    expectEqual(
      `${name} error (${JSON.stringify(result.content)})`,
      result.isError ?? false,
      false,
    );

    return JSON.parse(result.content[0].text);
  };

  const target = { projectDir, targets: ["smoke-skill"] };

  const listed = await callTool(4, "vault_list", {});

  const found = await callTool(5, "vault_search", { query: "smoke", projectDir });

  const inspected = await callTool(6, "vault_inspect", { ref: "smoke-skill", includeBody: true });

  const used = await callTool(7, "project_use", { ...target, mode: "pack", includeContent: true });

  const status = await callTool(8, "project_status", { projectDir });

  const unused = await callTool(9, "project_unuse", target);

  const rejected = await request(10, "tools/call", { name: "vault_search", arguments: {} });

  child.stdin.end();

  const [exitCode] = await closed;

  expectEqual("MCP server exit code after stdin closes", exitCode, 0);

  expectEqual("MCP tool count", tools.length, 6);

  expectEqual(
    "bundled kask skill is served",
    skills.some((skill: { uri: string }) => skill.uri === "skill://kask/SKILL.md"),
    true,
  );

  expectEqual("vault_list count", listed.count, 1);

  expectEqual("vault_search count", found.count, 1);

  expectEqual("vault_inspect name", inspected.name, "smoke-skill");

  expectEqual("project_use installs", used.filesystem.installed.length, 1);

  expectEqual("project_status entries", status.filesystem.entries.length, 1);

  expectEqual("project_unuse deactivates", unused.deactivated.length, 1);

  expectEqual("vault_search without a query fails", rejected.isError, true);

  expectEqual("MCP stderr", errorText, "");
}

async function checkSkillLifecycle() {
  await runKask("add", join(root, "source"), "--json");

  await runKask("use", "smoke-skill", "--json");

  for (const agentDir of [".agents", ".claude"]) {
    const activated = readFileSync(
      join(projectDir, agentDir, "skills", "smoke-skill", "SKILL.md"),
      "utf8",
    );

    expectEqual(`${agentDir} skill content`, activated.includes("name: smoke-skill"), true);
  }

  expectEqual("doctor", (await runKaskJson("doctor")).ok, true);

  expectEqual("search count", (await runKaskJson("search", "smoke")).count, 1);

  await runKask("unuse", "smoke-skill", "--json");

  await checkMcpServer();

  await runKask("remove", "smoke-skill", "--yes", "--json");

  expectEqual("gc", (await runKaskJson("gc", "--yes")).prunedTrees.length, 1);
}

async function checkDownloads() {
  const site = await startSkillSite();

  try {
    const added = await runKaskJson("add", site.url.origin);

    expectEqual("downloaded skills", added.addedSkills.length, 2);

    await runKask("use", "smoke-tar", "smoke-zip", "--json");

    expectEqual("outdated repos", (await runKaskJson("outdated")).repos.length, 1);

    await runKask("update", "--json");

    rmSync(env.KASK_HOME, { recursive: true });

    rmSync(join(projectDir, ".agents", "skills"), { recursive: true });

    await runKask("install", "--frozen", "--json");

    for (const name of ["smoke-tar", "smoke-zip"]) {
      expectEqual(
        `${name} content after a clean install`,
        readFileSync(join(projectDir, ".agents", "skills", name, "SKILL.md"), "utf8"),
        skillMarkdown(name),
      );
    }
  } finally {
    await site.stop(true);
  }

  const https = await spawnKask(["add", "https://registry.npmjs.org", "--json"]);

  expectEqual(
    `HTTPS response (${https.stdout}${https.stderr})`,
    /HTTP 404/.test(https.stdout + https.stderr),
    true,
  );
}

async function checkReadOnlyCommands() {
  for (const args of [
    ["--help"],
    ["list", "--json"],
    ["status", "--json"],
    ["agents", "--json"],
    ["config", "--json"],
    ["preset", "--help"],
    ["migrate", "--json"],
    ["completion", "zsh"],
    ["skills", "--help"],
  ]) {
    await runKask(...args);
  }
}

try {
  mkdirSync(skillDir, { recursive: true });

  mkdirSync(projectDir);

  mkdirSync(tempDir);

  mkdirSync(join(root, "home", ".claude"), { recursive: true });

  writeFileSync(join(root, "home", ".claude", "settings.json"), "{}");

  writeFileSync(join(skillDir, "SKILL.md"), skillMarkdown("smoke-skill"));

  expectEqual("version", (await runKask("--version")).trim(), `kask v${manifest.version}`);

  const setup = await runKaskJson("setup", "--skills");

  expectEqual("setup found the bundled skills", setup.actions.length > 0, true);

  const mcpConfig = JSON.parse(await runKask("mcp", "config"));

  expectEqual("MCP launch command", mcpConfig.mcpServers.kask.command, "kask");

  await checkReadOnlyCommands();

  await checkSkillLifecycle();

  await checkDownloads();

  console.log(`✓ ${installDir}`);
} finally {
  rmSync(root, { recursive: true, force: true });
}
