import { afterEach, describe, expect, test } from "bun:test";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { makeSkillMd } from "../../test/sandbox.test-utils";
import { parseSkillMarkdown, validateSkillDirectory } from "./spec";

const tempDirs: string[] = [];

async function makeTempDir() {
  const dir = await mkdtemp(join(tmpdir(), "kask-spec-test-"));

  tempDirs.push(dir);

  return dir;
}

afterEach(async () => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!;

    await rm(dir, { recursive: true, force: true }).catch(() => {});
  }
});

describe("Spec parser and validator", () => {
  test("validates Agent Skills spec rules and detects native invocation features & scripts", async () => {
    const root = await makeTempDir();

    const goodDir = join(root, "skills", "my-skill");

    await mkdir(join(goodDir, "scripts"), { recursive: true });

    await writeFile(
      join(goodDir, "SKILL.md"),
      makeSkillMd(
        "my-skill",
        "Helps with CSS animations",
        "Run with $ARGUMENTS and !`git status`.\n",
        "context: fork",
      ),
    );

    await writeFile(join(goodDir, "scripts", "run.sh"), "#!/bin/sh\necho hi\n");

    const res = await validateSkillDirectory(goodDir);

    expect(res.valid).toBe(true);
    expect(res.hasScripts).toBe(true);
    expect(res.parsed?.hasNativeInvocationFeatures).toBe(true);
    expect(res.parsed?.nativeInvocationReasons.length).toBe(3);

    const wrongDir = join(root, "skills", "wrong-folder");

    await mkdir(wrongDir, { recursive: true });

    await writeFile(join(wrongDir, "SKILL.md"), makeSkillMd("other-name", "Desc"));

    const badRes = await validateSkillDirectory(wrongDir);

    expect(badRes.valid).toBe(false);
    expect(badRes.errors.some((e) => e.includes("must match directory name"))).toBe(true);

    const badParse = parseSkillMarkdown(
      `---\nname: Bad_Name\ndescription: "${"x".repeat(1025)}"\n---\nbody`,
    );

    expect(badParse.errors.length).toBe(2);

    const recoveredParse = parseSkillMarkdown(
      "---\nname: supercomputer\ndescription: Speak as the supercomputer: brief, no narration.\n---\nbody",
    );

    expect(recoveredParse.errors).toEqual([]);
    expect(recoveredParse.warnings.length).toBe(1);

    expect(recoveredParse.parsed?.frontmatter.description).toBe(
      "Speak as the supercomputer: brief, no narration.",
    );
  });

  test("bundled kask-migrate-and-reroute skill conforms strictly to Agent Skills spec", async () => {
    const skillDir = resolve(import.meta.dir, "../../skills/kask-migrate-and-reroute");

    const validation = await validateSkillDirectory(skillDir, { checkDirNameMatch: true });

    expect(validation.valid).toBe(true);
    expect(validation.parsed?.frontmatter.name).toBe("kask-migrate-and-reroute");
    expect(validation.parsed?.frontmatter.description).toContain("npx skills");
    expect(validation.parsed?.frontmatter.description).toContain("~/.agents/skills");

    const refPath = join(skillDir, "references", "command-mapping.md");

    const refText = await readFile(refPath, "utf8");

    expect(refText).toContain("kask add");
    expect(refText).toContain("kask install --frozen");
    expect(refText).toContain("KASK_BYPASS=1");
  });
});
