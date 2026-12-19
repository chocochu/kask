import { describe, expect, test } from "bun:test";

import { KaskError } from "../../core/errors";
import {
  canonicalizeSkillUri,
  compareSkillUris,
  decodeSkillCursor,
  encodeSkillCursor,
  encodeSkillPathSegment,
  formatActiveSkillUri,
  formatBundledSkillUri,
  formatProjectSlug,
  formatVaultSkillUri,
  MCP_SKILLS_MODES,
  mimeTypeForSkillFile,
  resolveMcpSkillsMode,
  skillRootFromUri,
} from "./uri";

describe("MCP skills URI helpers", () => {
  test("resolveMcpSkillsMode honors CLI flag, env fallback, empty env as unset, and rejects invalid modes", () => {
    expect(resolveMcpSkillsMode(undefined, {})).toBe("bundled");
    expect(resolveMcpSkillsMode(undefined, { KASK_MCP_SKILLS: "" })).toBe("bundled");
    expect(resolveMcpSkillsMode(undefined, { KASK_MCP_SKILLS: "   " })).toBe("bundled");
    expect(resolveMcpSkillsMode(undefined, { KASK_MCP_SKILLS: "active" })).toBe("active");
    expect(resolveMcpSkillsMode("vault", { KASK_MCP_SKILLS: "active" })).toBe("vault");
    expect(resolveMcpSkillsMode("  all  ", {})).toBe("all");

    for (const mode of MCP_SKILLS_MODES) {
      expect(resolveMcpSkillsMode(mode, {})).toBe(mode);
    }

    expect(() => resolveMcpSkillsMode("bogus", {})).toThrow(KaskError);

    expect(() => resolveMcpSkillsMode(undefined, { KASK_MCP_SKILLS: "invalid" })).toThrow(
      KaskError,
    );
  });

  test("formatProjectSlug produces stable, unique slugs across colliding basenames", () => {
    const slugA = formatProjectSlug("/workspace/a/app");
    const slugB = formatProjectSlug("/workspace/b/app");
    const slugC = formatProjectSlug("/workspace/c/app-2");

    expect(slugA).toMatch(/^app-[0-9a-f]{8}$/);
    expect(slugB).toMatch(/^app-[0-9a-f]{8}$/);
    expect(slugC).toMatch(/^app-2-[0-9a-f]{8}$/);
    expect(new Set([slugA, slugB, slugC]).size).toBe(3);
    expect(formatProjectSlug("/workspace/a/app")).toBe(slugA);
  });

  test("formats and round-trips bundled, vault, and active skill URIs cleanly", () => {
    const slug = formatProjectSlug("/workspace/web-app");

    const cases = [
      formatBundledSkillUri("kask"),
      formatBundledSkillUri("kask-migrate-and-reroute"),
      formatVaultSkillUri("github.com/vercel-labs/agent-skills", "react-motion"),
      formatVaultSkillUri("_local/my-tools", "lint-helper"),
      formatVaultSkillUri("127.0.0.1:8080/.well-known/agent-skills", "remote-skill"),
      formatVaultSkillUri("[::1]:8080/.well-known/agent-skills", "ipv6-skill"),
      formatVaultSkillUri("github.com/org name/repo dir", "space-skill"),
      formatActiveSkillUri(slug, "custom-pack"),
      formatActiveSkillUri(slug, "manual-skill"),
    ];

    for (const uri of cases) {
      expect(canonicalizeSkillUri(uri)).toBe(uri);
      expect(uri.endsWith("/SKILL.md")).toBe(true);
      expect(skillRootFromUri(uri)).toBe(uri.slice(0, -"/SKILL.md".length));
    }

    expect(formatBundledSkillUri("kask")).toBe("skill://kask/SKILL.md");

    expect(formatVaultSkillUri("github.com/owner/repo", "demo")).toBe(
      "skill://vault/github.com/owner/repo/demo/SKILL.md",
    );

    expect(formatActiveSkillUri(slug, "demo")).toBe(`skill://active/${slug}/demo/SKILL.md`);
  });

  test("cursor codec round-trips canonical cursors and strictly rejects malformed input", () => {
    const uri = "skill://vault/github.com/acme/repo/alpha/SKILL.md";
    const encoded = encodeSkillCursor(uri);

    expect(decodeSkillCursor(encoded)).toBe(uri);
    expect(decodeSkillCursor(`${encoded}!`)).toBeUndefined();
    expect(decodeSkillCursor(`${encoded}=`)).toBeUndefined();
    expect(decodeSkillCursor("not-valid")).toBeUndefined();
    expect(decodeSkillCursor("a")).toBeUndefined();
    expect(decodeSkillCursor(Buffer.from("wrong:prefix").toString("base64url"))).toBeUndefined();
  });

  test("encodes dot and reserved path segments safely and compares code-unit order", () => {
    expect(encodeSkillPathSegment(".")).toBe("%2E");
    expect(encodeSkillPathSegment("..")).toBe("%2E%2E");
    expect(encodeSkillPathSegment("guide v1.md")).toBe("guide%20v1.md");
    expect(encodeSkillPathSegment("100%#frag?q")).toBe("100%25%23frag%3Fq");

    expect(compareSkillUris("skill://a/SKILL.md", "skill://b/SKILL.md")).toBe(-1);
    expect(compareSkillUris("skill://b/SKILL.md", "skill://a/SKILL.md")).toBe(1);
    expect(compareSkillUris("skill://a/SKILL.md", "skill://a/SKILL.md")).toBe(0);
  });

  test("infers MIME types by lowercase extension with octet-stream fallback", () => {
    expect(mimeTypeForSkillFile("SKILL.md")).toBe("text/markdown");
    expect(mimeTypeForSkillFile("README.MD")).toBe("text/markdown");
    expect(mimeTypeForSkillFile("script.py")).toBe("text/x-python");
    expect(mimeTypeForSkillFile("run.sh")).toBe("application/x-sh");
    expect(mimeTypeForSkillFile("config.yaml")).toBe("application/yaml");
    expect(mimeTypeForSkillFile("icon.png")).toBe("image/png");
    expect(mimeTypeForSkillFile("Makefile")).toBe("application/octet-stream");
    expect(mimeTypeForSkillFile("archive.bin")).toBe("application/octet-stream");
  });
});
