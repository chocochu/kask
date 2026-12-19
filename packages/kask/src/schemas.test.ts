import { afterEach, describe, expect, test } from "bun:test";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { readConfig } from "./core/config";
import { KaskError } from "./core/errors";
import { readProjectLock, readProjectState } from "./project/io";
import { readVaultLock } from "./vault/catalog";

const tempDirs: string[] = [];

async function makeTempDir() {
  const dir = await mkdtemp(join(tmpdir(), "kask-schema-"));

  tempDirs.push(dir);

  return dir;
}

afterEach(async () => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!;

    await rm(dir, { recursive: true, force: true });
  }
});

describe("Persistence boundary schema validation", () => {
  test("merges valid partial config.json with defaults and rejects invalid enum values", async () => {
    const kaskHome = await makeTempDir();

    const env = { KASK_HOME: kaskHome };

    await writeFile(
      join(kaskHome, "config.json"),
      JSON.stringify({ agents: { mode: "pinned", pinned: ["claude-code"] } }),
    );

    const cfg = await readConfig(env);

    expect(cfg.agents.mode).toBe("pinned");
    expect(cfg.agents.pinned).toEqual(["claude-code"]);
    expect(cfg.trust.mode).toBe("warn");

    await writeFile(join(kaskHome, "config.json"), JSON.stringify({ agents: { mode: "bogus" } }));

    let err: unknown;

    try {
      await readConfig(env);
    } catch (caught) {
      err = caught;
    }

    expect(err).toBeInstanceOf(KaskError);
    expect((err as KaskError).code).toBe("INVALID_SCHEMA");
    expect((err as KaskError).message).toContain("agents.mode");
  });

  test("rejects malformed vault-lock.json, skills-lock.json, and .kask-state.json with INVALID_SCHEMA", async () => {
    const root = await makeTempDir();

    const kaskHome = join(root, "kask-home");
    const projectDir = join(root, "proj");

    await mkdir(kaskHome, { recursive: true });

    await mkdir(join(projectDir, ".agents"), { recursive: true });

    await writeFile(join(kaskHome, "vault-lock.json"), JSON.stringify({ version: 2, repos: {} }));

    let vaultErr: unknown;

    try {
      await readVaultLock({ KASK_HOME: kaskHome });
    } catch (caught) {
      vaultErr = caught;
    }

    expect(vaultErr).toBeInstanceOf(KaskError);
    expect((vaultErr as KaskError).code).toBe("INVALID_SCHEMA");
    expect((vaultErr as KaskError).message).toContain("vault-lock.json");

    await writeFile(
      join(projectDir, ".agents", "skills-lock.json"),
      JSON.stringify({
        version: 1,
        projectionVersion: 1,
        entries: [{ id: "bad", kind: "skill", mode: "bogus" }],
      }),
    );

    let lockErr: unknown;

    try {
      await readProjectLock(projectDir);
    } catch (caught) {
      lockErr = caught;
    }

    expect(lockErr).toBeInstanceOf(KaskError);
    expect((lockErr as KaskError).code).toBe("INVALID_SCHEMA");
    expect((lockErr as KaskError).message).toContain("skills-lock.json");

    await writeFile(join(projectDir, ".agents", ".kask-state.json"), "{ invalid json");

    let stateErr: unknown;

    try {
      await readProjectState(projectDir);
    } catch (caught) {
      stateErr = caught;
    }

    expect(stateErr).toBeInstanceOf(KaskError);
    expect((stateErr as KaskError).code).toBe("INVALID_SCHEMA");
    expect((stateErr as KaskError).message).toContain(".kask-state.json");

    await writeFile(
      join(projectDir, ".agents", ".kask-state.json"),
      JSON.stringify({
        version: 1,
        managed: {
          ".agents/skills/demo": { entryId: "_local/demo#demo", kind: "copy" },
        },
      }),
    );

    let copyDigestErr: unknown;

    try {
      await readProjectState(projectDir);
    } catch (caught) {
      copyDigestErr = caught;
    }

    expect(copyDigestErr).toBeInstanceOf(KaskError);
    expect((copyDigestErr as KaskError).code).toBe("INVALID_SCHEMA");

    await writeFile(
      join(projectDir, ".agents", ".kask-state.json"),
      JSON.stringify({
        version: 1,
        managed: {
          "../../outside": {
            entryId: "_local/demo#demo",
            kind: "copy",
            treeDigest: `sha256:${"a".repeat(64)}`,
          },
        },
      }),
    );

    let traversalErr: unknown;

    try {
      await readProjectState(projectDir);
    } catch (caught) {
      traversalErr = caught;
    }

    expect(traversalErr).toBeInstanceOf(KaskError);
    expect((traversalErr as KaskError).code).toBe("INVALID_SCHEMA");
  });

  test("ignores and drops unknown keys in config.json and skills-lock.json", async () => {
    const root = await makeTempDir();

    const kaskHome = join(root, "kask-home");
    const projectDir = join(root, "proj");

    await mkdir(kaskHome, { recursive: true });

    await mkdir(join(projectDir, ".agents"), { recursive: true });

    await writeFile(
      join(kaskHome, "config.json"),
      JSON.stringify({ futureSetting: true, trust: { mode: "strict", futureTrust: 1 } }),
    );

    const cfg = await readConfig({ KASK_HOME: kaskHome });

    expect(cfg.trust.mode).toBe("strict");
    expect(cfg).not.toHaveProperty("futureSetting");
    expect(cfg.trust).not.toHaveProperty("futureTrust");

    await writeFile(
      join(projectDir, ".agents", "skills-lock.json"),
      JSON.stringify({ version: 1, projectionVersion: 1, entries: [], futureField: "x" }),
    );

    const lock = await readProjectLock(projectDir);

    expect(lock).toEqual({ version: 1, projectionVersion: 1, entries: [] });
  });
});
