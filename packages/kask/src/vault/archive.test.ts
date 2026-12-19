import { afterEach, describe, expect, test } from "bun:test";
import { lstat, mkdtemp, readFile, readlink, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { gzipSync } from "node:zlib";

import { zipSync } from "fflate";
import { packTar, type TarHeader } from "modern-tar";

import { extractSkillArchive, MAX_UNPACKED_BYTES } from "./archive";

const SKILL_MD = "---\nname: demo\ndescription: Demo skill.\n---\n\n# Demo\n";
const dirs: string[] = [];

async function makeDest() {
  const dir = await mkdtemp(join(tmpdir(), "kask-archive-test-"));

  dirs.push(dir);

  return join(dir, "skill");
}

async function tarGz(entries: Array<{ header: TarHeader; body?: string | Uint8Array }>) {
  return new Uint8Array(gzipSync(await packTar(entries)));
}

function file(name: string, body: string | Uint8Array = "x", mode = 0o644) {
  const size = typeof body === "string" ? Buffer.byteLength(body) : body.byteLength;

  return { header: { name, size, mode, type: "file" as const }, body };
}

function link(name: string, target: string, type: "symlink" | "link" = "symlink") {
  return { header: { name, size: 0, type, linkname: target } };
}

afterEach(async () => {
  await Promise.all(dirs.splice(0).map((d) => rm(d, { recursive: true, force: true })));
});

describe("extractSkillArchive", () => {
  test("unpacks a tar.gz skill with its exec bits and contained symlinks", async () => {
    const dest = await makeDest();

    await extractSkillArchive(
      await tarGz([
        file("./SKILL.md", SKILL_MD),
        file("scripts/run.sh", "#!/bin/sh\n", 0o755),
        file("references/a.md", "A"),
        link("references/b.md", "a.md"),
      ]),
      dest,
    );

    expect(await readFile(join(dest, "SKILL.md"), "utf8")).toBe(SKILL_MD);

    expect((await lstat(join(dest, "scripts/run.sh"))).mode & 0o100).toBe(0o100);

    expect(await readlink(join(dest, "references/b.md"))).toBe("a.md");
  });

  test("unpacks a Bun.Archive tar.gz skill", async () => {
    const dest = await makeDest();

    const archiveBytes = await new Bun.Archive(
      {
        "SKILL.md": SKILL_MD,
        "references/guide.md": "Guide content\n",
      },
      { compress: "gzip" },
    ).bytes();

    await extractSkillArchive(archiveBytes, dest);

    expect(await readFile(join(dest, "SKILL.md"), "utf8")).toBe(SKILL_MD);

    expect(await readFile(join(dest, "references/guide.md"), "utf8")).toBe("Guide content\n");
  });

  test("unpacks a zip skill", async () => {
    const dest = await makeDest();

    await extractSkillArchive(
      zipSync({ "SKILL.md": new TextEncoder().encode(SKILL_MD), "assets/": new Uint8Array() }),
      dest,
    );

    expect(await readFile(join(dest, "SKILL.md"), "utf8")).toBe(SKILL_MD);

    expect((await lstat(join(dest, "assets"))).isDirectory()).toBe(true);
  });

  test.each([
    ["path traversal", [file("SKILL.md", SKILL_MD), file("../evil.md")], /path traversal/],
    ["an absolute path", [file("SKILL.md", SKILL_MD), file("/etc/evil")], /absolute path/],
    ["an escaping symlink", [file("SKILL.md", SKILL_MD), link("ref", "../../x")], /escapes/],
    [
      "an entry nested under a symlink",
      [file("SKILL.md", SKILL_MD), link("ref", "."), link("ref/out", "../x")],
      /nested under symlink/,
    ],
    [
      "a symlink chain that escapes",
      [file("SKILL.md", SKILL_MD), link("a/b/c/d", "../../.."), link("a/x", "b/c/d/../../out")],
      /escapes/,
    ],
    [
      "an entry nested under a file",
      [file("SKILL.md", SKILL_MD), file("notes"), file("notes/inner.md")],
      /nested under file/,
    ],
    [
      "a hard link",
      [file("SKILL.md", SKILL_MD), link("copy.md", "SKILL.md", "link")],
      /unsupported type "link"/,
    ],
    ["no root SKILL.md", [file("demo/SKILL.md", SKILL_MD)], /SKILL\.md at its root/],
  ])("rejects an archive with %s", async (_label, entries, message) => {
    const dest = await makeDest();

    const error = await extractSkillArchive(await tarGz(entries), dest).then(
      () => null,
      (err: unknown) => err,
    );

    expect(String(error)).toMatch(message);
  });

  test("stops decompression past the unpacked size limit", async () => {
    const dest = await makeDest();

    const bomb = await tarGz([
      file("SKILL.md", SKILL_MD),
      file("big.bin", new Uint8Array(MAX_UNPACKED_BYTES + 1)),
    ]);

    const error = await extractSkillArchive(bomb, dest).then(
      () => null,
      (err: unknown) => err,
    );

    expect(String(error)).toMatch(/unpacked size exceeds/);
  });
});
