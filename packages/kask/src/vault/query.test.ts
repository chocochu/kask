import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { makeSkillMd } from "../../test/sandbox.test-utils";
import { getTreeDir } from "../core/paths";
import type { VaultLock } from "../types";
import { searchVaultSkills } from "./query";

const sampleVault: VaultLock = {
  version: 1,
  repos: {
    "github.com/emilkowalski/skills": {
      source: "https://github.com/emilkowalski/skills.git",
      host: "github.com",
      owner: "emilkowalski",
      repo: "skills",
      ref: "main",
      selection: "all",
      availableSkills: ["animate"],
      skills: {
        animate: {
          name: "animate",
          sourcePath: "skills/animate",
          commitSha: "aaa",
          treeDigest: "sha256:111",
          description: "Spring physics and CSS motion transitions for React UIs",
          hasScripts: false,
          hasNativeInvocationFeatures: false,
          installedAt: "2026-01-01T00:00:00Z",
          updatedAt: "2026-01-01T00:00:00Z",
          tags: ["motion", "springs"],
        },
      },
    },
    "github.com/tokio-rs/skills": {
      source: "https://github.com/tokio-rs/skills.git",
      host: "github.com",
      owner: "tokio-rs",
      repo: "skills",
      ref: "main",
      selection: "all",
      availableSkills: ["rust-async"],
      skills: {
        "rust-async": {
          name: "rust-async",
          sourcePath: "skills/rust-async",
          commitSha: "bbb",
          treeDigest: "sha256:222",
          description: "Asynchronous Rust services with Tokio runtime patterns",
          hasScripts: false,
          hasNativeInvocationFeatures: false,
          installedAt: "2026-01-01T00:00:00Z",
          updatedAt: "2026-01-01T00:00:00Z",
          tags: ["rust", "concurrency"],
        },
      },
    },
  },
};

let kaskHome = "";

beforeAll(async () => {
  kaskHome = await mkdtemp(join(tmpdir(), "kask-query-test-"));

  const treeDir = getTreeDir("sha256:222", { KASK_HOME: kaskHome });

  await mkdir(treeDir, { recursive: true });

  await writeFile(
    join(treeDir, "SKILL.md"),
    makeSkillMd(
      "rust-async",
      "Asynchronous Rust services with Tokio runtime patterns",
      "# Rust Async\n\n## Shutdown\n\n- Drain tasks with a `CancellationToken` before exit.\n",
    ),
  );
});

afterAll(async () => {
  await rm(kaskHome, { recursive: true, force: true });
});

describe("Vault MiniSearch ranking", () => {
  test("matches prefix, fuzzy typos, tags, field boosts, and exact SKILL.md body terms", async () => {
    const search = (query: string) =>
      searchVaultSkills(sampleVault, query, { env: { KASK_HOME: kaskHome } });

    const prefix = await search("anim");

    expect(prefix[0]?.name).toBe("animate");
    expect(prefix[0]?.matchedFields).toContain("name");

    const typo = await search("tokoo");

    expect(typo[0]?.name).toBe("rust-async");

    const animTypo = await search("animaton");

    expect(animTypo[0]?.name).toBe("animate");

    expect(await search("zxywv")).toEqual([]);

    const tagHit = await search("concurrency");

    expect(tagHit[0]?.name).toBe("rust-async");
    expect(tagHit[0]?.matchedFields).toContain("tags");

    expect(await search("cancellationtoken")).toEqual([
      expect.objectContaining({
        name: "rust-async",
        matchedFields: ["body"],
        matchedTerms: ["cancellationtoken"],
        snippet: "Drain tasks with a `CancellationToken` before exit.",
      }),
    ]);

    expect(await search("cancellationtokn")).toEqual([]);

    expect((await search("")).length).toBe(2);
  });
});
