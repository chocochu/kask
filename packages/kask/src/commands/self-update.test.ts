import { describe, expect, test } from "bun:test";
import { stripVTControlCharacters } from "node:util";

import { formatSelfUpdateResult } from "./self-update";

describe("formatSelfUpdateResult", () => {
  const base = {
    method: "bun",
    entryPath: "/home/.bun/install/global/node_modules/@chocockc/kask/bin/kask.js",
    command: ["bun", "add", "-g", "@chocockc/kask@latest"],
    currentVersion: "0.4.2",
  };

  test("reports already up to date even when --dry-run is passed", () => {
    const text = stripVTControlCharacters(
      formatSelfUpdateResult({
        ...base,
        latestVersion: "0.4.2",
        dryRun: true,
        updated: false,
      }),
    );

    expect(text).toBe("kask 0.4.2 is already up to date.");
  });

  test("reports dry-run command when a newer version is available", () => {
    const text = stripVTControlCharacters(
      formatSelfUpdateResult({
        ...base,
        latestVersion: "0.5.0",
        dryRun: true,
        updated: false,
      }),
    );

    expect(text).toBe(
      "[dry-run] Would update kask 0.4.2 -> 0.5.0 via bun: bun add -g @chocockc/kask@latest",
    );
  });

  test("reports updated when installation succeeded", () => {
    const text = stripVTControlCharacters(
      formatSelfUpdateResult({
        ...base,
        latestVersion: "0.5.0",
        dryRun: false,
        updated: true,
      }),
    );

    expect(text).toBe("Updated kask to 0.5.0.");
  });
});
