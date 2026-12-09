import { describe, expect, test } from "bun:test";
import { parseAddress, resolveVaultRef } from "./addressing";

describe("Canonical addressing", () => {
  test("enforces # for skills and rejects ambiguous shorthands", () => {
    const ghRepo = parseAddress("emilkowalski/skills");

    expect(ghRepo).toMatchObject({
      kind: "git",
      repoKey: "github.com/emilkowalski/skills",
    });

    expect(ghRepo).not.toHaveProperty("skillName");

    const ghSkill = parseAddress("emilkowalski/skills@v1.0#animate");

    expect(ghSkill).toMatchObject({
      kind: "git",
      ref: "v1.0",
      skillName: "animate",
    });

    const gitlab = parseAddress("gitlab.com/org/repo#deploy");

    expect(gitlab).toMatchObject({
      kind: "git",
      repoKey: "gitlab.com/org/repo",
      skillName: "deploy",
    });

    const fakeVault = {
      version: 1 as const,
      repos: {
        "github.com/alice/skills": {
          source: "https://github.com/alice/skills.git",
          host: "github.com",
          owner: "alice",
          repo: "skills",
          ref: "main",
          selection: "all" as const,
          availableSkills: ["animate"],
          skills: {
            animate: {
              name: "animate",
              sourcePath: "skills/animate",
              commitSha: "aaa",
              treeDigest: "sha256:111",
              description: "Alice animate",
              hasScripts: false,
              hasNativeInvocationFeatures: false,
              installedAt: "2026-01-01T00:00:00Z",
              updatedAt: "2026-01-01T00:00:00Z",
            },
          },
        },
        "github.com/bob/skills": {
          source: "https://github.com/bob/skills.git",
          host: "github.com",
          owner: "bob",
          repo: "skills",
          ref: "main",
          selection: "all" as const,
          availableSkills: ["animate"],
          skills: {
            animate: {
              name: "animate",
              sourcePath: "skills/animate",
              commitSha: "bbb",
              treeDigest: "sha256:222",
              description: "Bob animate",
              hasScripts: false,
              hasNativeInvocationFeatures: false,
              installedAt: "2026-01-01T00:00:00Z",
              updatedAt: "2026-01-01T00:00:00Z",
            },
          },
        },
      },
    };

    expect(() => resolveVaultRef("animate", fakeVault)).toThrow(/Ambiguous/);

    expect(resolveVaultRef("alice#animate", fakeVault)).toEqual({
      kind: "skill",
      repoKey: "github.com/alice/skills",
      skillName: "animate",
    });

    expect(() => resolveVaultRef("alice/animate", fakeVault)).toThrow(
      /github\.com\/alice\/animate/,
    );

    const slashRef = parseAddress("acme/skills@release/next#deploy");

    expect(slashRef).toMatchObject({
      kind: "git",
      repoKey: "github.com/acme/skills",
      ref: "release/next",
      skillName: "deploy",
    });

    const sshUrl = parseAddress("ssh://git@github.com/acme/skills@release/next");

    expect(sshUrl).toMatchObject({
      kind: "git",
      locator: "ssh://git@github.com/acme/skills.git",
      ref: "release/next",
    });

    const fileUrl = parseAddress("file:///tmp/my%20skills#demo");

    expect(fileUrl).toMatchObject({
      kind: "local",
      localPath: "/tmp/my skills",
      skillName: "demo",
    });

    const winLocal = parseAddress("C:\\skills\\demo");

    expect(winLocal.kind).toBe("local");
  });
});
