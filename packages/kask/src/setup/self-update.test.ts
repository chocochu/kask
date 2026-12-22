import { describe, expect, test } from "bun:test";

import { classifyInstall, isUpToDate, unsupportedInstallError } from "./self-update";

const NPM_ROOT = "/opt/homebrew/lib/node_modules";
const KASK_BIN = "@chocockc/kask/bin/kask.js";

describe("classifyInstall", () => {
  test.each([
    ["bun global", `/Users/me/.bun/install/global/node_modules/${KASK_BIN}`, "bun"],
    [
      "pnpm global",
      `/Users/me/Library/pnpm/global/5/.pnpm/@chocockc+kask@0.1.0/node_modules/${KASK_BIN}`,
      "pnpm",
    ],
    ["pnpm global v11", `/home/me/.local/share/pnpm/global/v11/node_modules/${KASK_BIN}`, "pnpm"],
    [
      "pnpm 11+ global store link",
      `/Users/me/Library/pnpm/store/v11/links/@chocockc/kask/0.1.0/abc123/node_modules/${KASK_BIN}`,
      "pnpm",
    ],
    ["yarn global", `/home/me/.config/yarn/global/node_modules/${KASK_BIN}`, "yarn"],
    [
      "yarn global (windows)",
      `C:\\Users\\me\\AppData\\Local\\Yarn\\Data\\global\\node_modules\\@chocockc\\kask\\bin\\kask.js`,
      "yarn",
    ],
    ["npm global", `${NPM_ROOT}/${KASK_BIN}`, "npm"],
    [
      "npm global platform binary",
      `${NPM_ROOT}/@chocockc/kask-darwin-arm64/bin/kask-bun-darwin-arm64`,
      "npm",
    ],
    [
      "bun global platform binary",
      "/home/me/.bun/install/global/node_modules/@chocockc/kask-linux-x64/bin/kask-bun-linux-x64",
      "bun",
    ],
    ["npx cache", `/Users/me/.npm/_npx/deadbeef/node_modules/${KASK_BIN}`, "ephemeral"],
    [
      "pnpm dlx cache",
      `/Users/me/Library/Caches/pnpm/dlx/abc/node_modules/${KASK_BIN}`,
      "ephemeral",
    ],
    ["source entry", "/Users/me/code/kask/packages/kask/src/cli.ts", "source"],
    ["local build", "/Users/me/code/kask/packages/kask/.crust/root/bin/kask.js", "source"],
    ["project dependency", `/Users/me/app/node_modules/${KASK_BIN}`, "project"],
    [
      "pnpm project dependency",
      `/Users/me/app/node_modules/.pnpm/@chocockc+kask@0.5.0/node_modules/${KASK_BIN}`,
      "project",
    ],
    [
      "project dependency (windows)",
      `C:\\Users\\me\\app\\node_modules\\@chocockc\\kask\\bin\\kask.js`,
      "project",
    ],
    [
      "yarn pnp cache archive",
      `/Users/me/.yarn/berry/cache/@chocockc-kask-npm-0.5.0-abc.zip/node_modules/${KASK_BIN}`,
      "unknown",
    ],
    [
      "unrecognized global prefix",
      `/Users/me/.volta/tools/image/packages/@chocockc/kask/lib/node_modules/${KASK_BIN}`,
      "unknown",
    ],
  ])("%s", (_label, entryPath, expected) => {
    expect(classifyInstall(entryPath, NPM_ROOT)).toBe(expected);
  });
});

describe("unsupportedInstallError", () => {
  test("points project dependencies at the project's package manager", () => {
    const error = unsupportedInstallError("project", `/Users/me/app/node_modules/${KASK_BIN}`);

    expect(error.code).toBe("SELF_UPDATE_FAILED");
    expect(error.message).toContain("dependency of the project at /Users/me/app");
    expect(error.message).toContain("`npm install @chocockc/kask@latest`");
    expect(error.message).not.toContain("-g");
  });
});

describe("isUpToDate", () => {
  test.each([
    ["0.1.0", "0.1.0", true],
    ["0.2.0", "0.1.0", true],
    ["0.9.0", "0.10.0", false],
    ["0.1.0", "1.0.0", false],
  ])("%s vs latest %s", (current, latest, expected) => {
    expect(isUpToDate(current, latest)).toBe(expected);
  });
});
