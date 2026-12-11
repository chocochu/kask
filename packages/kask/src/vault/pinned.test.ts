import { describe, expect, test } from "bun:test";
import { isTrustAllowlisted } from "./pinned";

const trust = {
  mode: "strict" as const,
  hosts: ["git.example.com", "skills.example.org:8443"],
  orgs: ["code.example.net/acme"],
  repos: ["repo.example.io/team/skills"],
};

describe("isTrustAllowlisted", () => {
  test.each([
    ["git.example.com", "o/r", true],
    ["git.example.com:8443", "o/r", true],
    ["skills.example.org:8443", "o/r", true],
    ["skills.example.org", "o/r", false],
    ["skills.example.org:9000", "o/r", false],
    ["code.example.net:2222", "acme/x", true],
    ["code.example.net", "other/x", false],
    ["repo.example.io:8080", "team/skills", true],
    ["repo.example.io", "team/other", false],
    ["evil.example.com", "o/r", false],
  ])("%s/%s → %p", (host, path, expected) => {
    const [owner = "", repo = ""] = path.split("/");

    expect(isTrustAllowlisted(trust, { host, owner, repoKey: `${host}/${owner}/${repo}` })).toBe(
      expected,
    );
  });
});
