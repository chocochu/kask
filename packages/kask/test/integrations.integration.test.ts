import { afterEach, describe, expect, test } from "bun:test";
import { lstat, mkdir, readFile, symlink, writeFile } from "node:fs/promises";
import { join } from "node:path";
import {
  createBareGitSkillRepo,
  createTestSandbox,
  makeSkillMd,
  type TestSandbox,
} from "./sandbox.test-utils";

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

describe("Phase 2: Stack suggest and inventory-first migrate", () => {
  test("stack suggest scans package.json, Cargo.toml, pyproject.toml, go.mod and ranks local vault skills", async () => {
    const sb = await makeSandbox();

    const fixture = await createBareGitSkillRepo(sb.root, "stack-skills", [
      {
        path: "skills/fastapi-guide/SKILL.md",
        content: makeSkillMd("fastapi-guide", "Python FastAPI and Pydantic API design"),
      },
      {
        path: "skills/axum-rust/SKILL.md",
        content: makeSkillMd("axum-rust", "Rust Axum and Tokio backend services"),
      },
      {
        path: "skills/docker-ops/SKILL.md",
        content: makeSkillMd("docker-ops", "Containerize apps with Docker multi-stage builds"),
      },
    ]);

    expect((await sb.runCli(["add", fixture.bareDir])).exitCode).toBe(0);

    const proj = await sb.makeProject("polyglot-proj");

    await writeFile(
      join(proj, "Cargo.toml"),
      '[package]\nname = "svc"\n# serde = "1"\n[dependencies]\naxum = "0.8"\ntokio = { version = "1", features = ["full"] }\n',
    );

    await writeFile(join(proj, "Dockerfile"), "FROM rust:1.85\n");

    const sugRes = await sb.runCli(["suggest", "--json"], { cwd: proj });

    expect(sugRes.exitCode).toBe(0);

    const data = JSON.parse(sugRes.stdout) as {
      signals: Array<{ signal: string }>;
      suggestions: Array<{ name: string; alreadyActive: boolean; matchedSignals: string[] }>;
    };

    const sigNames = data.signals.map((s) => s.signal);

    expect(sigNames).toContain("rust");
    expect(sigNames).toContain("axum");
    expect(sigNames).toContain("docker");
    expect(sigNames).not.toContain("serde");
    expect(data.suggestions.map((s) => s.name)).toEqual(["axum-rust", "docker-ops"]);
    expect(data.suggestions[0]?.alreadyActive).toBe(false);

    expect((await sb.runCli(["use", "axum-rust"], { cwd: proj })).exitCode).toBe(0);

    const sugAfter = JSON.parse((await sb.runCli(["suggest", "--json"], { cwd: proj })).stdout) as {
      suggestions: Array<{ name: string; alreadyActive: boolean }>;
    };

    const axumEntry = sugAfter.suggestions.find((s) => s.name === "axum-rust");

    expect(axumEntry?.alreadyActive).toBe(true);
  });

  test("inventory-first migrate discovers Vercel & Sentry lockfiles, imports unmanaged bytes as _local without guessing provenance, is idempotent, and cleans dangling links only on --clean-links", async () => {
    const sb = await makeSandbox();

    const fixture = await createBareGitSkillRepo(sb.root, "verified-upstream", [
      {
        path: "skills/known-skill/SKILL.md",
        content: makeSkillMd("known-skill", "Verified upstream skill", "# Known\n"),
      },
    ]);

    expect((await sb.runCli(["add", fixture.bareDir])).exitCode).toBe(0);

    const globalAgents = join(sb.home, ".agents");
    const globalSkills = join(globalAgents, "skills");

    await mkdir(join(globalSkills, "known-skill"), { recursive: true });

    await writeFile(
      join(globalSkills, "known-skill", "SKILL.md"),
      makeSkillMd("known-skill", "Verified upstream skill", "# Known\n"),
    );

    await mkdir(join(globalSkills, "mystery-skill"), { recursive: true });

    await writeFile(
      join(globalSkills, "mystery-skill", "SKILL.md"),
      makeSkillMd("mystery-skill", "Local modified or unverified skill", "# Mystery\n"),
    );

    await writeFile(
      join(globalAgents, ".skill-lock.json"),
      JSON.stringify({
        version: 3,
        skills: {
          "mystery-skill": {
            source: "someone/skills",
            sourceType: "github",
            skillPath: "skills/mystery-skill",
          },
        },
      }),
    );

    const proj = await sb.makeProject("sentry-proj");

    await writeFile(
      join(proj, "agents.toml"),
      '[[skills]]\nname = "sentry-skill"\nsource = "https://github.com/getsentry/skills#main"\n',
    );

    await mkdir(join(sb.home, ".claude", "skills"), { recursive: true });

    const danglingLink = join(sb.home, ".claude", "skills", "old-dangling");

    await symlink(join(globalSkills, "does-not-exist"), danglingLink);

    const dryRes = await sb.runCli(["migrate", "--dry-run", "--project", proj, "--json"]);

    expect(dryRes.exitCode).toBe(0);

    const dryData = JSON.parse(dryRes.stdout) as {
      mode: string;
      discoveredLockfiles: Array<{
        format: string;
        entries: Array<{ name: string; source?: string }>;
      }>;
      items: Array<{ name: string; action: string; destinationRepoKey?: string }>;
      legacyLinks: Array<{ linkPath: string; dangling: boolean }>;
    };

    expect(dryData.mode).toBe("dry-run");

    expect(dryData.discoveredLockfiles.map((l) => l.format).sort()).toEqual([
      "sentry-agents-toml",
      "vercel-global",
    ]);

    const sentryLock = dryData.discoveredLockfiles.find((l) => l.format === "sentry-agents-toml");

    expect(sentryLock?.entries[0]?.source).toBe("https://github.com/getsentry/skills#main");

    const knownPlan = dryData.items.find((i) => i.name === "known-skill");
    const mysteryPlan = dryData.items.find((i) => i.name === "mystery-skill");

    expect(knownPlan?.action).toBe("verified-existing");
    expect(mysteryPlan?.action).toBe("import-local");
    expect(mysteryPlan?.destinationRepoKey).toBe("_local/mystery-skill");
    expect(dryData.legacyLinks.some((l) => l.linkPath === danglingLink && l.dangling)).toBe(true);

    const vaultBefore = JSON.parse(
      await readFile(join(sb.kaskHome, "vault-lock.json"), "utf8"),
    ) as { repos: Record<string, unknown> };

    expect(vaultBefore.repos["_local/mystery-skill"]).toBeUndefined();

    const applyRes = await sb.runCli(["migrate", "--apply", "--project", proj, "--json"]);

    expect(applyRes.exitCode).toBe(0);

    const applyData = JSON.parse(applyRes.stdout) as {
      applied: { imported: string[]; cleanedLinks: string[] };
    };

    expect(applyData.applied.imported).toEqual(["_local/mystery-skill#mystery-skill"]);
    expect(applyData.applied.cleanedLinks).toEqual([]);

    const vaultAfter = JSON.parse(await readFile(join(sb.kaskHome, "vault-lock.json"), "utf8")) as {
      repos: Record<string, unknown>;
    };

    expect(vaultAfter.repos["_local/mystery-skill"]).toBeDefined();

    expect((await lstat(join(globalSkills, "mystery-skill"))).isDirectory()).toBe(true);

    expect((await lstat(danglingLink)).isSymbolicLink()).toBe(true);

    const repeatRes = await sb.runCli(["migrate", "--apply", "--json"]);

    expect(repeatRes.exitCode).toBe(0);
    expect(JSON.parse(repeatRes.stdout).applied.imported).toEqual([]);

    const cleanRes = await sb.runCli(["migrate", "--clean-links", "--json"]);

    expect(cleanRes.exitCode).toBe(0);
    expect(JSON.parse(cleanRes.stdout).applied.cleanedLinks).toEqual([danglingLink]);

    expect(
      await lstat(danglingLink)
        .then(() => true)
        .catch(() => false),
    ).toBe(false);
  });

  test("coexists cleanly with externally managed CLI skills across migrate, status, and doctor", async () => {
    const sb = await makeSandbox();

    const cuaSkillSrc = join(sb.home, ".cua", "skills", "cua-driver");
    const globalSkills = join(sb.home, ".agents", "skills");
    const claudeSkills = join(sb.home, ".claude", "skills");

    await mkdir(cuaSkillSrc, { recursive: true });

    await mkdir(globalSkills, { recursive: true });

    await mkdir(claudeSkills, { recursive: true });

    await writeFile(
      join(cuaSkillSrc, "SKILL.md"),
      makeSkillMd("cua-driver", "External Cua driver skill"),
    );

    const globalCuaLink = join(globalSkills, "cua-driver");
    const claudeCuaLink = join(claudeSkills, "cua-driver");

    await symlink(cuaSkillSrc, globalCuaLink);

    await symlink(globalCuaLink, claudeCuaLink);

    const dryRes = await sb.runCli(["migrate", "--dry-run", "--json"]);

    expect(dryRes.exitCode).toBe(0);

    const dryData = JSON.parse(dryRes.stdout) as {
      items: Array<{ name: string; action: string }>;
      legacyLinks: Array<{ linkPath: string }>;
    };

    expect(dryData.items.find((i) => i.name === "cua-driver")?.action).toBe("skip-external");
    expect(dryData.legacyLinks.some((l) => l.linkPath === claudeCuaLink)).toBe(false);

    const applyDefault = await sb.runCli(["migrate", "--apply", "--json"]);

    expect(applyDefault.exitCode).toBe(0);
    expect(JSON.parse(applyDefault.stdout).applied.imported).toEqual([]);

    const applyIncluded = await sb.runCli(["migrate", "--apply", "--include-external", "--json"]);

    expect(applyIncluded.exitCode).toBe(0);

    expect(JSON.parse(applyIncluded.stdout).applied.imported).toEqual([
      "_local/cua-driver#cua-driver",
    ]);

    const proj = await sb.makeProject("external-coexist-proj");

    const extProjSkill = join(proj, ".agents", "skills", "ExternalTool");

    await mkdir(extProjSkill, { recursive: true });

    await writeFile(
      join(extProjSkill, "SKILL.md"),
      "---\nname: ExternalTool\ndescription: Loose external skill\n---\n# External\n",
    );

    const statusRes = await sb.runCli(["status", "--json"], { cwd: proj });

    expect(statusRes.exitCode).toBe(0);

    const statusData = JSON.parse(statusRes.stdout) as {
      entries: unknown[];
      external: Array<{ name: string; kind: string }>;
    };

    expect(statusData.entries).toEqual([]);

    expect(statusData.external).toEqual([
      expect.objectContaining({ name: "ExternalTool", kind: "directory" }),
    ]);

    const statusHuman = await sb.runCli(["status"], { cwd: proj });

    expect(statusHuman.stdout).toContain("External (unmanaged):");
    expect(statusHuman.stdout).toContain("ExternalTool");

    const docRes = await sb.runCli(["doctor", "--json"], { cwd: proj });

    expect(docRes.exitCode).toBe(0);

    const docData = JSON.parse(docRes.stdout) as {
      ok: boolean;
      issues: Array<{ severity: string; category: string; message: string }>;
    };

    expect(docData.ok).toBe(true);

    expect(
      docData.issues.some(
        (i) =>
          i.severity === "warning" && i.category === "spec" && i.message.includes("[external]"),
      ),
    ).toBe(true);
  });

  test("skips symlinked adapter dirs aliasing .agents/skills and disambiguates migrate --apply collisions without dropping vault repos", async () => {
    const sb = await makeSandbox();

    await mkdir(join(sb.home, ".claude"), { recursive: true });

    await symlink("../.agents/skills", join(sb.home, ".claude", "skills"));

    expect((await sb.runCli(["setup", "--skills", "--json"])).exitCode).toBe(0);

    expect(
      await readFile(join(sb.home, ".agents", "skills", "kask", "SKILL.md"), "utf8"),
    ).toContain("name: kask");

    const localSrc = join(sb.root, "src");

    await mkdir(join(localSrc, "alpha"), { recursive: true });

    await mkdir(join(localSrc, "beta"), { recursive: true });

    await writeFile(join(localSrc, "alpha", "SKILL.md"), makeSkillMd("alpha", "Alpha skill"));

    await writeFile(join(localSrc, "beta", "SKILL.md"), makeSkillMd("beta", "Beta skill"));

    expect((await sb.runCli(["add", localSrc])).exitCode).toBe(0);

    const proj = await sb.makeProject("aliased-adapter-proj", { git: true });

    await mkdir(join(proj, ".claude"), { recursive: true });

    await symlink("../.agents/skills", join(proj, ".claude", "skills"));

    const useRes = await sb.runCli(["use", "_local/src#alpha", "--project", proj, "--json"]);

    expect(useRes.exitCode).toBe(0);
    expect(JSON.parse(useRes.stdout).adapters).toEqual([]);

    expect(await readFile(join(proj, ".agents", "skills", "alpha", "SKILL.md"), "utf8")).toContain(
      "name: alpha",
    );

    const copyUse = await sb.runCli([
      "use",
      "_local/src#beta",
      "--copy",
      "--project",
      proj,
      "--json",
    ]);

    expect(copyUse.exitCode).toBe(0);

    expect(await readFile(join(proj, ".agents", "skills", "beta", "SKILL.md"), "utf8")).toContain(
      "name: beta",
    );

    const unmanagedSrc = join(sb.home, ".agents", "skills", "src");

    await mkdir(unmanagedSrc, { recursive: true });

    await writeFile(join(unmanagedSrc, "SKILL.md"), makeSkillMd("src", "Standalone src skill"));

    const migrateRes = await sb.runCli(["migrate", "--apply", "--json"]);

    expect(migrateRes.exitCode).toBe(0);

    const listRes = await sb.runCli(["list", "--json"]);

    expect(listRes.exitCode).toBe(0);

    const skillIds = (JSON.parse(listRes.stdout).skills as Array<{ id: string }>).map((s) => s.id);

    expect(skillIds).toContain("_local/src#alpha");
    expect(skillIds).toContain("_local/src#beta");
    expect(skillIds.some((id) => /^_local\/src-[0-9a-f]{6}#src$/.test(id))).toBe(true);
  });
});
