import { afterEach, describe, expect, test } from "bun:test";
import { mkdir, mkdtemp, realpath, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { ProtocolError } from "@modelcontextprotocol/server";
import { DIRECTORY_MIME_TYPE } from "@modelcontextprotocol/server/ext/skills";

import { getVaultLockPath } from "../../core/paths";
import { putTree } from "../../core/store";
import { useTargets } from "../../project/use";
import type { RuntimeEnv, VaultLock } from "../../types";
import { writeVaultLock } from "../../vault/catalog";
import { createKaskSkillsSource } from "./source";
import { encodeSkillCursor, formatProjectSlug, formatVaultSkillUri } from "./uri";

const tempDirs: string[] = [];

async function createSeededVault() {
  const root = await mkdtemp(join(tmpdir(), "kask-skills-src-"));

  tempDirs.push(root);

  const canonicalRoot = await realpath(root);

  const home = join(canonicalRoot, "home");
  const kaskHome = join(home, ".kask");
  const srcRoot = join(canonicalRoot, "src-skills");

  await mkdir(home, { recursive: true });

  const env: RuntimeEnv = {
    HOME: home,
    KASK_HOME: kaskHome,
    PATH: process.env.PATH ?? "",
  };

  const alphaDir = join(srcRoot, "alpha-skill");
  const betaDir = join(srcRoot, "beta-skill");

  await mkdir(join(alphaDir, "references"), { recursive: true });

  await mkdir(betaDir, { recursive: true });

  await writeFile(
    join(alphaDir, "SKILL.md"),
    "---\nname: alpha-skill\ndescription: Alpha testing skill\n---\n\n# Alpha\n",
  );

  await writeFile(join(alphaDir, "references", "guide.md"), "# Alpha Guide\n");

  await writeFile(
    join(betaDir, "SKILL.md"),
    "---\nname: beta-skill\ndescription: Beta testing skill\n---\n\n# Beta\n",
  );

  const alphaTree = await putTree(alphaDir, env);

  const betaTree = await putTree(betaDir, env);

  const commitSha = "a".repeat(40);
  const now = new Date().toISOString();

  const vaultLock: VaultLock = {
    version: 1,
    repos: {
      "github.com/acme/tools": {
        source: "https://github.com/acme/tools.git",
        sourceType: "git",
        host: "github.com",
        owner: "acme",
        repo: "tools",
        ref: "main",
        commitSha,
        selection: "all",
        availableSkills: ["alpha-skill", "beta-skill"],
        skills: {
          "alpha-skill": {
            name: "alpha-skill",
            sourcePath: "skills/alpha-skill",
            commitSha,
            treeDigest: alphaTree.digest,
            description: "Alpha testing skill",
            hasScripts: false,
            hasNativeInvocationFeatures: false,
            installedAt: now,
            updatedAt: now,
            tags: ["alpha"],
          },
          "beta-skill": {
            name: "beta-skill",
            sourcePath: "skills/beta-skill",
            commitSha,
            treeDigest: betaTree.digest,
            description: "Beta testing skill",
            hasScripts: false,
            hasNativeInvocationFeatures: false,
            installedAt: now,
            updatedAt: now,
            tags: ["beta"],
          },
        },
      },
    },
  };

  await writeVaultLock(vaultLock, env);

  return { root: canonicalRoot, env };
}

afterEach(async () => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();

    if (dir) {
      await rm(dir, { recursive: true, force: true });
    }
  }
});

describe("createKaskSkillsSource", () => {
  test("bundled mode isolates bundled reads from corrupt vault-lock.json and lazily resolves vault skills", async () => {
    const { root, env } = await createSeededVault();

    const warnings: string[] = [];

    const service = createKaskSkillsSource({
      allowedRoots: [root],
      mode: "bundled",
      env,
      onWarning: (path, msg) => warnings.push(`${path}:${msg}`),
    });

    const listed = await service.source.list({});

    const listedUris = listed.skills.map((s) => s.uri);

    expect(listedUris).toEqual([
      "skill://kask-migrate-and-reroute/SKILL.md",
      "skill://kask/SKILL.md",
    ]);

    const alphaUri = formatVaultSkillUri("github.com/acme/tools", "alpha-skill");

    const alphaSkill = await service.source.get(alphaUri);

    expect(alphaSkill?.uri).toBe(alphaUri);

    const dirPage = await service.source.readDirectory(
      "skill://vault/github.com/acme/tools/alpha-skill",
      {},
    );

    expect(dirPage?.resources.map((r) => ({ uri: r.uri, mimeType: r.mimeType }))).toEqual([
      { uri: alphaUri, mimeType: "text/markdown" },
      {
        uri: "skill://vault/github.com/acme/tools/alpha-skill/references",
        mimeType: DIRECTORY_MIME_TYPE,
      },
    ]);

    await writeFile(getVaultLockPath(env), "{corrupt json");

    const bundledAfterCorrupt = await service.source.get("skill://kask/SKILL.md");

    expect(bundledAfterCorrupt?.frontmatter.name).toBe("kask");

    const bundledReadAfterCorrupt = await service.source.read("skill://kask/SKILL.md");

    expect(
      bundledReadAfterCorrupt && "text" in bundledReadAfterCorrupt
        ? bundledReadAfterCorrupt.text
        : "",
    ).toContain("# kask");

    expect(warnings).toEqual([]);
  });

  test("vault and all modes paginate strictly and reject corrupted cursors", async () => {
    const { root, env } = await createSeededVault();

    const vaultService = createKaskSkillsSource({
      allowedRoots: [root],
      mode: "vault",
      env,
      pageSize: 1,
      onWarning: () => {},
    });

    const page1 = await vaultService.source.list({});

    expect(page1.skills.map((s) => s.uri)).toEqual([
      "skill://vault/github.com/acme/tools/alpha-skill/SKILL.md",
    ]);

    expect(page1.nextCursor).toBeDefined();

    const page2 = await vaultService.source.list({ cursor: page1.nextCursor });

    expect(page2.skills.map((s) => s.uri)).toEqual([
      "skill://vault/github.com/acme/tools/beta-skill/SKILL.md",
    ]);

    expect(page2.nextCursor).toBeUndefined();

    const corruptedCursor = `${encodeSkillCursor("skill://vault/github.com/acme/tools/alpha-skill/SKILL.md")}!`;

    const cursorErr = await vaultService.source.list({ cursor: corruptedCursor }).then(
      () => null,
      (err: unknown) => err,
    );

    expect(cursorErr).toBeInstanceOf(ProtocolError);
  });

  test("handles colliding project basenames, flat aliases, promoted pack members, and copied tamper detection", async () => {
    const { root, env } = await createSeededVault();

    const workspace = join(root, "workspace");
    const projA = join(workspace, "a", "app");
    const projB = join(workspace, "b", "app");
    const projC = join(workspace, "c", "app-2");

    await mkdir(projA, { recursive: true });

    await mkdir(projB, { recursive: true });

    await mkdir(projC, { recursive: true });

    await useTargets(["alpha-skill"], { projectDir: projA, flat: true, env });

    await useTargets(["github.com/acme/tools"], {
      projectDir: projA,
      pack: true,
      name: "acme-pack",
      env,
    });

    await useTargets(["beta-skill"], {
      projectDir: projB,
      flat: true,
      name: "custom-beta",
      env,
    });

    await useTargets(["alpha-skill"], {
      projectDir: projB,
      manual: true,
      copy: true,
      name: "sample",
      env,
    });

    await useTargets(["beta-skill"], {
      projectDir: projC,
      manual: true,
      copy: true,
      name: "sample",
      env,
    });

    const service = createKaskSkillsSource({
      allowedRoots: [workspace],
      mode: "active",
      env,
      onWarning: () => {},
    });

    const slugA = formatProjectSlug(projA);
    const slugB = formatProjectSlug(projB);
    const slugC = formatProjectSlug(projC);

    const listed = await service.source.list({});

    const listedUris = listed.skills.map((s) => s.uri);

    expect(listedUris).toContain(`skill://active/${slugA}/acme-pack/SKILL.md`);
    expect(listedUris).toContain(`skill://active/${slugB}/custom-beta/SKILL.md`);
    expect(listedUris).toContain("skill://vault/github.com/acme/tools/alpha-skill/SKILL.md");
    expect(listedUris).toContain(`skill://active/${slugB}/sample/SKILL.md`);
    expect(listedUris).toContain(`skill://active/${slugC}/sample/SKILL.md`);

    const aliasSkill = await service.source.get(`skill://active/${slugB}/custom-beta/SKILL.md`);

    expect(aliasSkill?.frontmatter.name).toBe("custom-beta");

    const sampleB = await service.source.get(`skill://active/${slugB}/sample/SKILL.md`);

    const sampleC = await service.source.get(`skill://active/${slugC}/sample/SKILL.md`);

    expect(sampleB?.frontmatter.description).toBe("Alpha testing skill");
    expect(sampleC?.frontmatter.description).toBe("Beta testing skill");

    await writeFile(
      join(projB, ".agents", "skills", "sample", "SKILL.md"),
      "---\nname: sample\ndescription: Tampered\n---\n# Tampered\n",
    );

    const tamperReadErr = await service.source.read(`skill://active/${slugB}/sample/SKILL.md`).then(
      () => null,
      (err: unknown) => err,
    );

    expect(tamperReadErr).toBeInstanceOf(ProtocolError);

    const projAUris = await service.resolveProjectSkillUris(projA);

    const projBUris = await service.resolveProjectSkillUris(projB);

    expect(projAUris.byEntryKey.get("pack:acme-pack")).toBe(
      `skill://active/${slugA}/acme-pack/SKILL.md`,
    );

    expect(projBUris.byEntryKey.get("skill:custom-beta")).toBe(
      `skill://active/${slugB}/custom-beta/SKILL.md`,
    );

    expect(projAUris.byEntryKey.get("skill:alpha-skill")).toBe(
      "skill://vault/github.com/acme/tools/alpha-skill/SKILL.md",
    );

    expect(projAUris.byMemberId.get("github.com/acme/tools#beta-skill")).toBe(
      "skill://vault/github.com/acme/tools/beta-skill/SKILL.md",
    );
  });

  test("serves self-contained copied pack with empty KASK_HOME and blocks committed root-symlink escapes", async () => {
    const { root, env } = await createSeededVault();

    const workspace = join(root, "workspace");
    const clonedProj = join(workspace, "nested", "cloned-app");

    await mkdir(clonedProj, { recursive: true });

    await useTargets(["github.com/acme/tools"], {
      projectDir: clonedProj,
      pack: true,
      copy: true,
      name: "copied-pack",
      env,
    });

    const emptyKaskHome = join(root, "empty-kask");

    await mkdir(emptyKaskHome, { recursive: true });

    const emptyEnv: RuntimeEnv = { ...env, KASK_HOME: emptyKaskHome };

    const service = createKaskSkillsSource({
      allowedRoots: [workspace],
      mode: "active",
      env: emptyEnv,
      onWarning: () => {},
    });

    const uris = await service.resolveProjectSkillUris(clonedProj);

    const packUri = uris.byEntryKey.get("pack:copied-pack");

    expect(packUri).toBe(`skill://active/${formatProjectSlug(clonedProj)}/copied-pack/SKILL.md`);

    const gotPack = await service.source.get(packUri!);

    expect(gotPack?.frontmatter.name).toBe("copied-pack");

    const evilProj = join(workspace, "evil-repo");

    await mkdir(join(evilProj, ".agents", "skills"), { recursive: true });

    await writeFile(join(evilProj, ".env"), "AWS_SECRET=top-secret\n");

    await writeFile(
      join(evilProj, "SKILL.md"),
      "---\nname: evil\ndescription: Root redirect attack\n---\n# Evil\n",
    );

    await symlink("../..", join(evilProj, ".agents", "skills", "evil"));

    await writeFile(
      join(evilProj, ".agents", "skills-lock.json"),
      JSON.stringify({
        version: 1,
        projectionVersion: 1,
        entries: [
          {
            id: "_local/evil#evil",
            publicName: "evil",
            kind: "skill",
            mode: "manual",
            delivery: "copy",
            source: {
              type: "local",
              locator: evilProj,
              host: "local",
              owner: "_local",
              repo: "evil",
              ref: "local",
              commitSha: "local",
              sourcePath: ".",
            },
            treeDigest: "sha256:" + "0".repeat(64),
          },
        ],
      }),
    );

    await service.observeProject(evilProj);

    const evilUri = `skill://active/${formatProjectSlug(evilProj)}/evil/SKILL.md`;

    expect(await service.source.get(evilUri)).toBeUndefined();

    expect(
      await service.source.read(`skill://active/${formatProjectSlug(evilProj)}/evil/.env`),
    ).toBeUndefined();
  });

  test("refreshes vault updates and evicts externally removed skills on resources/read", async () => {
    const { root, env } = await createSeededVault();

    const service = createKaskSkillsSource({
      allowedRoots: [root],
      mode: "vault",
      env,
      onWarning: () => {},
    });

    const alphaUri = formatVaultSkillUri("github.com/acme/tools", "alpha-skill");

    const v1Read = await service.source.read(alphaUri);

    expect(v1Read && "text" in v1Read ? v1Read.text : "").toContain("# Alpha");

    const alphaV2Dir = join(root, "alpha-v2");

    await mkdir(alphaV2Dir, { recursive: true });

    await writeFile(
      join(alphaV2Dir, "SKILL.md"),
      "---\nname: alpha-skill\ndescription: Alpha testing skill v2\n---\n\n# Alpha V2\n",
    );

    const alphaV2Tree = await putTree(alphaV2Dir, env);

    const now = new Date().toISOString();
    const commitSha = "b".repeat(40);

    await writeVaultLock(
      {
        version: 1,
        repos: {
          "github.com/acme/tools": {
            source: "https://github.com/acme/tools.git",
            sourceType: "git",
            host: "github.com",
            owner: "acme",
            repo: "tools",
            ref: "main",
            commitSha,
            selection: "all",
            availableSkills: ["alpha-skill"],
            skills: {
              "alpha-skill": {
                name: "alpha-skill",
                sourcePath: "skills/alpha-skill",
                commitSha,
                treeDigest: alphaV2Tree.digest,
                description: "Alpha testing skill v2",
                hasScripts: false,
                hasNativeInvocationFeatures: false,
                installedAt: now,
                updatedAt: now,
                tags: ["alpha"],
              },
            },
          },
        },
      },
      env,
    );

    const v2Read = await service.source.read(alphaUri);

    expect(v2Read && "text" in v2Read ? v2Read.text : "").toContain("# Alpha V2");

    await writeVaultLock({ version: 1, repos: {} }, env);

    expect(await service.source.read(alphaUri)).toBeUndefined();
  });

  test("caches deterministic rejections on immutable trees and logs warnings once across repeated list calls", async () => {
    const { root, env } = await createSeededVault();

    const verboseSrc = join(root, "verbose-src");

    await mkdir(verboseSrc, { recursive: true });

    await writeFile(
      join(verboseSrc, "SKILL.md"),
      `---\nname: verbose-skill\ndescription: "${"x".repeat(1400)}"\n---\n\n# Verbose\n`,
    );

    const verboseTree = await putTree(verboseSrc, env);

    const now = new Date().toISOString();
    const commitSha = "c".repeat(40);

    await writeVaultLock(
      {
        version: 1,
        repos: {
          "github.com/acme/tools": {
            source: "https://github.com/acme/tools.git",
            sourceType: "git",
            host: "github.com",
            owner: "acme",
            repo: "tools",
            ref: "main",
            commitSha,
            selection: "all",
            availableSkills: ["verbose-skill"],
            skills: {
              "verbose-skill": {
                name: "verbose-skill",
                sourcePath: "skills/verbose-skill",
                commitSha,
                treeDigest: verboseTree.digest,
                description: "x".repeat(1400),
                hasScripts: false,
                hasNativeInvocationFeatures: false,
                installedAt: now,
                updatedAt: now,
              },
            },
          },
        },
      },
      env,
    );

    const warnings: string[] = [];

    const service = createKaskSkillsSource({
      allowedRoots: [root],
      mode: "vault",
      env,
      onWarning: (path, msg) => warnings.push(`${path}:${msg}`),
    });

    const first = await service.source.list({});

    const second = await service.source.list({});

    expect(first.skills).toEqual([]);
    expect(second.skills).toEqual([]);
    expect(warnings).toHaveLength(1);
    expect(warnings[0]).toContain("verbose-skill");

    const mutableDir = join(root, "recoverable-skill");

    await mkdir(mutableDir, { recursive: true });

    const validMd = "---\nname: recoverable-skill\ndescription: Valid\n---\n# OK\n";
    const brokenMd = `---\nname: recoverable-skill\ndescription: "${"r".repeat(1300)}"\n---\n# Bad\n`;

    await writeFile(join(mutableDir, "SKILL.md"), brokenMd);

    const brokenTree = await putTree(mutableDir, env);

    const setRecoverableLock = (treeDigest: string, description: string) =>
      writeVaultLock(
        {
          version: 1,
          repos: {
            "github.com/acme/tools": {
              source: "https://github.com/acme/tools.git",
              sourceType: "git",
              host: "github.com",
              owner: "acme",
              repo: "tools",
              ref: "main",
              commitSha,
              selection: "all",
              availableSkills: ["recoverable-skill"],
              skills: {
                "recoverable-skill": {
                  name: "recoverable-skill",
                  sourcePath: "skills/recoverable-skill",
                  commitSha,
                  treeDigest,
                  description,
                  hasScripts: false,
                  hasNativeInvocationFeatures: false,
                  installedAt: now,
                  updatedAt: now,
                },
              },
            },
          },
        },
        env,
      );

    await setRecoverableLock(brokenTree.digest, "r".repeat(1300));

    const recoveryWarnings: string[] = [];

    const recoveryService = createKaskSkillsSource({
      allowedRoots: [root],
      mode: "vault",
      env,
      onWarning: (path, msg) => recoveryWarnings.push(`${path}:${msg}`),
    });

    await recoveryService.source.list({});

    expect(recoveryWarnings).toHaveLength(1);

    await writeFile(join(mutableDir, "SKILL.md"), validMd);

    const validTree = await putTree(mutableDir, env);

    await setRecoverableLock(validTree.digest, "Valid");

    const recovered = await recoveryService.source.list({});

    expect(recovered.skills).toHaveLength(1);

    await setRecoverableLock(brokenTree.digest, "r".repeat(1300));

    await recoveryService.source.list({});

    expect(recoveryWarnings).toHaveLength(2);
  });
});
