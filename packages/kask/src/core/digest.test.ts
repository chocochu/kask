import { afterEach, describe, expect, test } from "bun:test";
import { chmod, mkdir, mkdtemp, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { makeSkillMd } from "../../test/sandbox.test-utils";
import { computeTreeDigest, hasGitMetadata } from "./digest";
import { KaskError } from "./errors";

const tempDirs: string[] = [];

async function makeTempDir() {
  const dir = await mkdtemp(join(tmpdir(), "kask-digest-test-"));

  tempDirs.push(dir);

  return dir;
}

afterEach(async () => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!;

    await rm(dir, { recursive: true, force: true }).catch(() => {});
  }
});

describe("Deterministic raw-byte tree digest", () => {
  test("preserves binary bytes, exec bit, ignores .git/.DS_Store, and rejects escaping symlinks", async () => {
    const root = await makeTempDir();

    const skillA = join(root, "tree-a");
    const skillB = join(root, "tree-b");

    await mkdir(join(skillA, "assets"), { recursive: true });

    await mkdir(join(skillB, "assets"), { recursive: true });

    const binV1 = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0xff]);
    const binLF = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0a, 0x1a, 0x0a, 0x00, 0xff]);

    await writeFile(join(skillA, "SKILL.md"), makeSkillMd("demo", "Demo"));

    await writeFile(join(skillA, "assets", "icon.png"), binV1);

    await writeFile(join(skillA, ".DS_Store"), "junk");

    await mkdir(join(skillA, ".git"), { recursive: true });

    await writeFile(join(skillA, ".git", "HEAD"), "ref: refs/heads/main\n");

    await writeFile(join(skillB, "SKILL.md"), makeSkillMd("demo", "Demo"));

    await writeFile(join(skillB, "assets", "icon.png"), binV1);

    const dA = await computeTreeDigest(skillA);

    const dB = await computeTreeDigest(skillB);

    expect(dA).toBe(dB);

    await writeFile(join(skillB, "assets", "icon.png"), binLF);

    const dBLf = await computeTreeDigest(skillB);

    expect(dBLf).not.toBe(dA);

    await writeFile(join(skillB, "assets", "icon.png"), binV1);

    await writeFile(join(skillB, "run.sh"), "#!/bin/sh\necho ok\n");

    const dNonExec = await computeTreeDigest(skillB);

    await chmod(join(skillB, "run.sh"), 0o755);

    const dExec = await computeTreeDigest(skillB);

    expect(dExec).not.toBe(dNonExec);

    await symlink("/etc/hosts", join(skillB, "escape-link"));

    let escapeError: unknown;

    try {
      await computeTreeDigest(skillB);
    } catch (err) {
      escapeError = err;
    }

    expect(escapeError).toBeInstanceOf(KaskError);

    await rm(join(skillB, "escape-link"));

    await symlink("missing.md", join(skillB, "dangling-link"));

    const danglingError = await computeTreeDigest(skillB).then(
      () => null,
      (err: unknown) => err,
    );

    expect(String(danglingError)).toContain("does not resolve inside the skill (ENOENT)");

    await rm(join(skillB, "dangling-link"));

    await symlink("loop-b", join(skillB, "loop-a"));

    await symlink("loop-a", join(skillB, "loop-b"));

    const loopError = await computeTreeDigest(skillB).then(
      () => null,
      (err: unknown) => err,
    );

    expect(String(loopError)).toContain("(ELOOP)");

    await rm(join(skillB, "loop-a"));

    await rm(join(skillB, "loop-b"));

    expect(await hasGitMetadata(skillA)).toBe(true);

    expect(await hasGitMetadata(skillB)).toBe(false);

    const backslashDir = join(root, "backslash-skill");

    await mkdir(backslashDir, { recursive: true });

    await writeFile(join(backslashDir, "SKILL.md"), makeSkillMd("demo", "Demo"));

    await writeFile(join(backslashDir, "a\\b.txt"), "alias");

    let backslashErr: unknown;

    try {
      await computeTreeDigest(backslashDir);
    } catch (err) {
      backslashErr = err;
    }

    expect(backslashErr).toBeInstanceOf(KaskError);
    expect((backslashErr as KaskError).code).toBe("SECURITY_VIOLATION");
  });
});
