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

  test.each([
    ["cloudflare.com", "https://cloudflare.com", "cloudflare.com", {}],
    [
      "cloudflare.com#agents-sdk",
      "https://cloudflare.com",
      "cloudflare.com",
      { skillName: "agents-sdk" },
    ],
    ["https://Example.com/", "https://example.com", "example.com", {}],
    [
      "http://127.0.0.1:8787#demo",
      "http://127.0.0.1:8787",
      "127.0.0.1:8787",
      { skillName: "demo" },
    ],
    [
      "https://example.com/.well-known/agent-skills/index.json",
      "https://example.com",
      "example.com",
      {},
    ],
    [
      "example.com/.well-known/skills#demo",
      "https://example.com",
      "example.com",
      { skillName: "demo" },
    ],
  ])("parses %s as a well-known source", (input, locator, host, fragment) => {
    expect(parseAddress(input)).toEqual({
      kind: "well-known",
      repoKey: `${host}/.well-known/agent-skills`,
      host,
      owner: ".well-known",
      repo: "agent-skills",
      locator,
      ...fragment,
    });
  });

  test("keeps repository URLs as git and rejects refs on well-known sources", () => {
    expect(parseAddress("https://gitlab.com/org/repo").kind).toBe("git");

    expect(parseAddress("example.com/org/repo").kind).toBe("git");

    expect(() => parseAddress("https://example.com/.well-known/agent-skills@v1")).toThrow(
      /Cannot pin ref/,
    );
  });
});
