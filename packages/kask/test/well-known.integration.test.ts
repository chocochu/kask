import { afterEach, describe, expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { gzipSync } from "node:zlib";
import { packTar } from "modern-tar";
import { createTestSandbox, makeSkillMd, type TestSandbox } from "./sandbox.test-utils";

const sandboxes: TestSandbox[] = [];
const servers: Array<ReturnType<typeof Bun.serve>> = [];

afterEach(async () => {
  for (const server of servers.splice(0)) await server.stop(true);

  for (const sb of sandboxes.splice(0)) await sb.cleanup();
});

function sha256(bytes: Uint8Array) {
  return `sha256:${createHash("sha256").update(bytes).digest("hex")}`;
}

async function startPublisher() {
  const alphaV1 = new TextEncoder().encode(makeSkillMd("alpha", "Alpha skill", "# Alpha v1\n"));
  const betaBody = makeSkillMd("beta", "Beta skill", "# Beta\n\nSee references/guide.md.\n");

  const betaArchive = new Uint8Array(
    gzipSync(
      await packTar([
        { header: { name: "SKILL.md", size: Buffer.byteLength(betaBody) }, body: betaBody },
        { header: { name: "references/guide.md", size: 5 }, body: "Guide" },
      ]),
    ),
  );

  const state = {
    artifacts: new Map<string, Uint8Array>([
      ["/.well-known/agent-skills/alpha/SKILL.md", alphaV1],
      ["/.well-known/agent-skills/beta.tar.gz", betaArchive],
    ]),
    digests: new Map([
      ["alpha", sha256(alphaV1)],
      ["beta", sha256(betaArchive)],
    ]),
    requests: [] as string[],
    schema: "https://schemas.agentskills.io/discovery/0.2.0/schema.json",
    serveCurrentIndex: true,
    redirectTo: "",
  };

  const legacyFiles = new Map([
    ["/.well-known/skills/legacy/SKILL.md", makeSkillMd("legacy", "Legacy skill", "# Legacy\n")],
    ["/.well-known/skills/legacy/references/notes.md", "Notes"],
  ]);

  const server = Bun.serve({
    port: 0,
    hostname: "127.0.0.1",
    fetch(req) {
      const { pathname } = new URL(req.url);

      state.requests.push(pathname);

      if (pathname.startsWith("/r/")) {
        return Response.redirect(`${state.redirectTo}${pathname.slice(2)}`, 302);
      }

      if (pathname === "/.well-known/skills/index.json") {
        return Response.json({
          skills: [
            {
              name: "legacy",
              description: "Legacy skill",
              files: ["SKILL.md", "references/notes.md"],
            },
          ],
        });
      }

      const legacyFile = legacyFiles.get(pathname);

      if (legacyFile !== undefined) return new Response(legacyFile);

      if (pathname === "/.well-known/agent-skills/index.json" && state.serveCurrentIndex) {
        return Response.json({
          $schema: state.schema,
          skills: [
            {
              name: "alpha",
              type: "skill-md",
              description: "Alpha skill",
              url: "/.well-known/agent-skills/alpha/SKILL.md",
              digest: state.digests.get("alpha"),
            },
            {
              name: "beta",
              type: "archive",
              description: "Beta skill",
              url: "beta.tar.gz",
              digest: state.digests.get("beta"),
            },
            { name: "gamma", type: "future-format", description: "Gamma", url: "/g", digest: "" },
          ],
        });
      }

      const artifact = state.artifacts.get(pathname);

      return artifact ? new Response(artifact) : new Response("not found", { status: 404 });
    },
  });

  servers.push(server);

  return { origin: `http://127.0.0.1:${server.port}`, state, alphaV1 };
}

describe("well-known Agent Skills discovery sources", () => {
  test("adds, pins, updates, and reproduces skills from /.well-known/agent-skills/", async () => {
    const sb = await createTestSandbox();

    sandboxes.push(sb);

    const { origin, state, alphaV1 } = await startPublisher();

    const repoKey = `${new URL(origin).host}/.well-known/agent-skills`;

    const addAlpha = await sb.runCli(["add", `${origin}#alpha`]);

    expect(addAlpha.exitCode).toBe(0);

    expect(addAlpha.stderr).toContain("gamma");

    expect(state.requests).not.toContain("/.well-known/agent-skills/beta.tar.gz");

    const missing = await sb.runCli(["add", `${origin}#nope`]);

    expect(missing.exitCode).not.toBe(0);

    expect(missing.stderr).toContain(
      `Skill "nope" not found in "${repoKey}". Available: alpha, beta.`,
    );

    expect((await sb.runCli(["add", origin, "--all"])).exitCode).toBe(0);

    const proj = await sb.makeProject("proj", { git: true });

    expect(
      (await sb.runCli(["use", `${repoKey}#alpha`, `${repoKey}#beta`], { cwd: proj })).exitCode,
    ).toBe(0);

    expect(await readFile(join(proj, ".agents/skills/beta/references/guide.md"), "utf8")).toBe(
      "Guide",
    );

    const lockBytes = await readFile(join(proj, ".agents/skills-lock.json"), "utf8");

    expect(JSON.parse(lockBytes).entries[1].source).toMatchObject({
      type: "well-known",
      locator: origin,
      ref: "0.2.0",
      commitSha: state.digests.get("beta"),
      sourcePath: `${origin}/.well-known/agent-skills/beta.tar.gz`,
    });

    const alphaV2 = new TextEncoder().encode(makeSkillMd("alpha", "Alpha skill", "# Alpha v2\n"));

    state.artifacts.set("/.well-known/agent-skills/alpha/SKILL.md", alphaV2);

    state.digests.set("alpha", sha256(alphaV2));

    const outdated = await sb.runCli(["outdated", "--json"]);

    expect(JSON.parse(outdated.stdout)).toMatchObject({
      repos: [{ repoKey, status: "update-available" }],
    });

    expect((await sb.runCli(["update"])).exitCode).toBe(0);

    const vault = JSON.parse(await readFile(join(sb.kaskHome, "vault-lock.json"), "utf8"));

    expect(vault.repos[repoKey].skills.alpha.commitSha).toBe(sha256(alphaV2));

    const clean = await sb.makeProject("clean", { git: true });

    await mkdir(join(clean, ".agents"), { recursive: true });

    await writeFile(join(clean, ".agents/skills-lock.json"), lockBytes);

    const tampered = await sb.runCli(["install", "--frozen"], {
      cwd: clean,
      env: { KASK_HOME: join(sb.root, "empty-home-1") },
    });

    expect(tampered.exitCode).not.toBe(0);

    expect(tampered.stderr).toContain(`but the index publishes ${sha256(alphaV1)}`);

    state.artifacts.set("/.well-known/agent-skills/alpha/SKILL.md", alphaV1);

    const reproduced = await sb.runCli(["install", "--frozen"], {
      cwd: clean,
      env: { KASK_HOME: join(sb.root, "empty-home-2") },
    });

    expect(reproduced.exitCode).toBe(0);

    expect(await readFile(join(clean, ".agents/skills/alpha/SKILL.md"), "utf8")).toContain(
      "Alpha v1",
    );
  });

  test("rejects unknown discovery schemas and falls back to legacy v0.1.0 indexes", async () => {
    const sb = await createTestSandbox();

    sandboxes.push(sb);

    const { origin, state } = await startPublisher();

    state.schema = "https://schemas.agentskills.io/discovery/9.0.0/schema.json";

    const unknownSchema = await sb.runCli(["add", origin]);

    expect(unknownSchema.exitCode).not.toBe(0);

    expect(unknownSchema.stderr).toContain("unrecognized discovery $schema");

    state.serveCurrentIndex = false;

    const legacy = await sb.runCli(["add", `${origin}#legacy`]);

    expect(legacy.exitCode).toBe(0);

    expect(legacy.stderr).toContain("legacy v0.1.0 discovery format");

    const proj = await sb.makeProject("legacy-proj", { git: true });

    const repoKey = `${new URL(origin).host}/.well-known/agent-skills`;

    expect((await sb.runCli(["use", `${repoKey}#legacy`], { cwd: proj })).exitCode).toBe(0);

    const clean = await sb.makeProject("legacy-clean", { git: true });

    await mkdir(join(clean, ".agents"), { recursive: true });

    const legacyLock = await readFile(join(proj, ".agents/skills-lock.json"), "utf8");

    expect(JSON.parse(legacyLock).entries[0].source.sourcePath).toBe(
      `${origin}/.well-known/skills/index.json#legacy`,
    );

    await writeFile(join(clean, ".agents/skills-lock.json"), legacyLock);

    state.schema = "https://schemas.agentskills.io/discovery/0.2.0/schema.json";

    state.serveCurrentIndex = true;

    const reproduced = await sb.runCli(["install", "--frozen"], {
      cwd: clean,
      env: { KASK_HOME: join(sb.root, "legacy-empty-home") },
    });

    expect(reproduced.exitCode).toBe(0);

    expect(await readFile(join(clean, ".agents/skills/legacy/references/notes.md"), "utf8")).toBe(
      "Notes",
    );
  });

  test("strict trust refuses lockfile artifacts hosted on untrusted origins", async () => {
    const sb = await createTestSandbox();

    sandboxes.push(sb);

    const trusted = await startPublisher();

    const untrusted = await startPublisher();

    const trustedHost = new URL(trusted.origin).host;

    expect((await sb.runCli(["add", `${trusted.origin}#alpha`])).exitCode).toBe(0);

    const proj = await sb.makeProject("strict-proj", { git: true });

    expect(
      (await sb.runCli(["use", `${trustedHost}/.well-known/agent-skills#alpha`], { cwd: proj }))
        .exitCode,
    ).toBe(0);

    const lock = JSON.parse(await readFile(join(proj, ".agents/skills-lock.json"), "utf8"));

    async function installWith(sourcePath: string, home: string) {
      const dir = await sb.makeProject(home, { git: true });

      const kaskHome = join(sb.root, `${home}-kask`);

      lock.entries[0].source.sourcePath = sourcePath;

      await mkdir(join(dir, ".agents"), { recursive: true });

      await mkdir(kaskHome, { recursive: true });

      await writeFile(join(dir, ".agents/skills-lock.json"), JSON.stringify(lock));

      await writeFile(
        join(kaskHome, "config.json"),
        JSON.stringify({ version: 1, trust: { mode: "strict", hosts: [trustedHost] } }),
      );

      return sb.runCli(["install", "--frozen"], { cwd: dir, env: { KASK_HOME: kaskHome } });
    }

    const forged = await installWith(
      `${untrusted.origin}/.well-known/agent-skills/alpha/SKILL.md`,
      "forged",
    );

    expect(forged.exitCode).not.toBe(0);

    expect(forged.stderr).toContain("not in trust allowlist (mode: strict)");

    trusted.state.redirectTo = untrusted.origin;

    const redirected = await installWith(
      `${trusted.origin}/r/.well-known/agent-skills/alpha/SKILL.md`,
      "redirected",
    );

    expect(redirected.exitCode).not.toBe(0);

    expect(redirected.stderr).toContain("not in trust allowlist (mode: strict)");

    const genuine = await installWith(
      `${trusted.origin}/.well-known/agent-skills/alpha/SKILL.md`,
      "genuine",
    );

    expect(genuine.exitCode).toBe(0);
  });
});
