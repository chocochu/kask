import { describe, expect, test } from "bun:test";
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

describe("Vault MiniSearch ranking", () => {
  test("matches prefix, fuzzy typos, tags, and field boosts", () => {
    const prefix = searchVaultSkills(sampleVault, "anim");

    expect(prefix[0]?.name).toBe("animate");
    expect(prefix[0]?.matchedFields).toContain("name");

    const typo = searchVaultSkills(sampleVault, "tokoo");

    expect(typo[0]?.name).toBe("rust-async");

    const animTypo = searchVaultSkills(sampleVault, "animaton");

    expect(animTypo[0]?.name).toBe("animate");

    expect(searchVaultSkills(sampleVault, "zxywv")).toEqual([]);

    const tagHit = searchVaultSkills(sampleVault, "concurrency");

    expect(tagHit[0]?.name).toBe("rust-async");
    expect(tagHit[0]?.matchedFields).toContain("tags");

    const all = searchVaultSkills(sampleVault, "");

    expect(all.length).toBe(2);
  });
});
