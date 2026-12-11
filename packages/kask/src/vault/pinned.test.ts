import { describe, expect, test } from "bun:test";
import { parseAddress } from "../core/addressing";
import { isTrustAllowlisted } from "./pinned";

const trust = {
  mode: "strict" as const,
  hosts: ["git.example.com", "skills.example.org:8443"],
  orgs: ["code.example.net/acme"],
  repos: ["repo.example.io/team/skills"],
};

describe("isTrustAllowlisted", () => {
  test.each([
    ["https://git.example.com/o/r", true],
    ["https://git.example.com:8443/o/r", true],
    ["https://skills.example.org:8443/o/r", true],
    ["ssh://git@skills.example.org:8443/o/r.git", true],
    ["https://skills.example.org:8443", true],
    ["https://skills.example.org/o/r", false],
    ["https://skills.example.org:9000/o/r", false],
    ["https://skills.example.org", false],
    ["https://code.example.net:2222/acme/x", true],
    ["https://code.example.net/other/x", false],
    ["https://repo.example.io:8080/team/skills", true],
    ["https://repo.example.io/team/other", false],
    ["https://evil.example.com/o/r", false],
  ])("%s → %p", (address, expected) => {
    const source = parseAddress(address) as Parameters<typeof isTrustAllowlisted>[1];

    expect(isTrustAllowlisted(trust, source)).toBe(expected);
  });
});
