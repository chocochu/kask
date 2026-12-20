import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { lstat, mkdir, realpath, symlink, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";

import { DIRECTORY_MIME_TYPE, SKILLS_EXTENSION_ID } from "@modelcontextprotocol/server/ext/skills";

import {
  createBareGitSkillRepo,
  createTestSandbox,
  makeSkillMd,
  type TestSandbox,
} from "./sandbox.test-utils";
import { StdioJsonRpcClient } from "./stdio-rpc.test-utils";

const BINARY_PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0xff, 0xfe]);
const SPRINGS_GUIDE = "# Spring Physics\n\nPrefer critically damped springs.\n";
const VERBOSE_DESCRIPTION = `Detailed accessibility workflow ${"w".repeat(1400)} xylophone-trigger`;

const MODERN_META = {
  "io.modelcontextprotocol/protocolVersion": "2026-07-28",
  "io.modelcontextprotocol/clientCapabilities": {},
};

function sha256(bytes: Uint8Array) {
  return `sha256:${createHash("sha256").update(bytes).digest("hex")}`;
}

describe("Phase 2: Live stdio MCP server", () => {
  let sb: TestSandbox;
  let client: StdioJsonRpcClient;
  let allowedWorkspace: string;
  let allowedProj: string;
  let allowedProjSlug: string;
  let outsideProj: string;
  let escapeSymlink: string;
  let cliEntry: string;

  beforeAll(async () => {
    sb = await createTestSandbox();

    const fixture = await createBareGitSkillRepo(sb.root, "mcp-skills", [
      {
        path: "skills/react-motion/SKILL.md",
        content: makeSkillMd(
          "react-motion",
          "React spring animation patterns with framer-motion",
          "# React Motion\n\nUse springs for interactive transitions.\n",
        ),
      },
      {
        path: "skills/react-motion/references/springs.md",
        content: SPRINGS_GUIDE,
      },
      {
        path: "skills/react-motion/assets/curve.png",
        content: BINARY_PNG,
      },
      {
        path: "skills/rust-async/SKILL.md",
        content: makeSkillMd(
          "rust-async",
          "Tokio async Rust service best practices",
          "# Rust Async\n\nAvoid blocking the Tokio executor.\n",
        ),
      },
      {
        path: "skills/legacy-meta/SKILL.md",
        content: [
          "---",
          "name: legacy-meta",
          "description: Non-string metadata skill",
          "metadata:",
          "  version: 2",
          "---",
          "",
          "# Legacy Meta",
          "",
        ].join("\n"),
      },
      {
        path: "skills/verbose-guide/SKILL.md",
        content: makeSkillMd(
          "verbose-guide",
          VERBOSE_DESCRIPTION,
          "# Verbose Guide\n\nFull instructions live in the body.\n",
        ),
      },
    ]);

    const addRes = await sb.runCli(["add", fixture.bareDir]);

    if (addRes.exitCode !== 0) {
      throw new Error(`Failed to seed MCP test vault: ${addRes.stderr}`);
    }

    allowedWorkspace = join(sb.root, "allowed-workspace");

    allowedProj = join(allowedWorkspace, "web-app");

    outsideProj = join(sb.root, "outside-secret-proj");

    await mkdir(allowedProj, { recursive: true });

    await mkdir(outsideProj, { recursive: true });

    const canonicalAllowedProj = await realpath(allowedProj);

    const projHash = createHash("sha256").update(canonicalAllowedProj).digest("hex").slice(0, 8);

    allowedProjSlug = `web-app-${projHash}`;

    await writeFile(
      join(allowedProj, "package.json"),
      JSON.stringify({
        name: "web-app",
        dependencies: { react: "^19.0.0", "framer-motion": "^12.0.0" },
      }),
    );

    escapeSymlink = join(allowedWorkspace, "sneaky-link");

    await symlink(outsideProj, escapeSymlink);

    cliEntry = resolve(import.meta.dir, "../src/cli.ts");

    client = new StdioJsonRpcClient(
      [process.execPath, "run", cliEntry, "mcp", "--allow-root", allowedWorkspace],
      { cwd: allowedWorkspace, env: sb.env },
    );
  });

  afterAll(async () => {
    if (client) {
      await client.close();
    }

    if (sb) {
      await sb.cleanup();
    }
  });

  test("exposes 6 direct tools, SEP-2640 skills in bundled mode, lazy vault loading, --allow-root boundary, and zero stdout pollution", async () => {
    const initRes = await client.request("initialize", {
      protocolVersion: "2025-11-25",
      capabilities: {},
      clientInfo: { name: "kask-test-client", version: "1.0.0" },
    });

    expect(initRes.error).toBeUndefined();

    const initResult = initRes.result as {
      serverInfo: { name: string };
      instructions?: string;
      capabilities: {
        tools?: unknown;
        resources?: unknown;
        extensions?: Record<string, unknown>;
      };
    };

    expect(initResult.serverInfo.name).toBe("kask");
    expect(initResult.instructions).toContain("skill://kask/SKILL.md");
    expect(initResult.capabilities.tools).toBeDefined();
    expect(initResult.capabilities.resources).toBeDefined();

    expect(initResult.capabilities.extensions?.[SKILLS_EXTENSION_ID]).toEqual({
      directoryRead: true,
    });

    await client.notify("notifications/initialized");

    const skillsListRes = await client.request("skills/list");

    expect(skillsListRes.error).toBeUndefined();

    const bundledSkills = (
      skillsListRes.result as {
        skills: Array<{
          uri: string;
          frontmatter: { name: string; description: string };
          resources: Array<{ uri: string; digest: string; size: number }>;
        }>;
      }
    ).skills;

    expect(bundledSkills.map((s) => s.uri)).toEqual([
      "skill://kask-migrate-and-reroute/SKILL.md",
      "skill://kask/SKILL.md",
    ]);

    const kaskSkill = bundledSkills.find((s) => s.uri === "skill://kask/SKILL.md");

    expect(kaskSkill?.frontmatter.name).toBe("kask");

    expect(
      kaskSkill?.resources.some((r) => r.uri === "skill://kask/references/modes-and-mcp.md"),
    ).toBe(true);

    const resourcesListRes = await client.request("resources/list");

    const listedResources = (resourcesListRes.result as { resources: Array<{ uri: string }> })
      .resources;

    expect(listedResources.map((r) => r.uri)).toEqual([
      "skill://kask-migrate-and-reroute/SKILL.md",
      "skill://kask/SKILL.md",
    ]);

    const listRes = await client.request("tools/list");

    expect(listRes.error).toBeUndefined();

    const tools = (listRes.result as { tools: Array<Record<string, unknown>> }).tools;
    const names = tools.map((t) => String(t.name)).sort();

    expect(names).toEqual([
      "project_status",
      "project_unuse",
      "project_use",
      "vault_inspect",
      "vault_list",
      "vault_search",
    ]);

    const byName = new Map(tools.map((t) => [String(t.name), t]));

    for (const ro of ["vault_list", "vault_search", "vault_inspect", "project_status"]) {
      const ann = byName.get(ro)?.annotations as Record<string, unknown> | undefined;

      expect(ann?.readOnlyHint).toBe(true);
    }

    for (const idem of ["project_use", "project_unuse"]) {
      const ann = byName.get(idem)?.annotations as Record<string, unknown> | undefined;

      expect(ann?.idempotentHint).toBe(true);
    }

    const vList = await client.request("tools/call", { name: "vault_list", arguments: {} });

    const vListRes = vList.result as {
      isError?: boolean;
      structuredContent: {
        count: number;
        skills: Array<{ name: string; repoKey: string; description: string; skillUri?: string }>;
      };
    };

    expect(vListRes.isError).toBeUndefined();
    expect(vListRes.structuredContent.count).toBe(4);

    const legacyEntry = vListRes.structuredContent.skills.find((s) => s.name === "legacy-meta")!;

    expect(legacyEntry.skillUri).toBeUndefined();

    const verboseEntry = vListRes.structuredContent.skills.find((s) => s.name === "verbose-guide")!;

    expect(verboseEntry.skillUri).toBeUndefined();
    expect(verboseEntry.description.length).toBeLessThanOrEqual(1024);
    expect(verboseEntry.description.endsWith("...")).toBe(true);
    expect(verboseEntry.description).not.toContain("xylophone-trigger");

    const motionEntry = vListRes.structuredContent.skills.find((s) => s.name === "react-motion")!;

    expect(motionEntry.skillUri).toMatch(/^skill:\/\/vault\/.*\/react-motion\/SKILL\.md$/);

    const motionRootUri = motionEntry.skillUri!.slice(0, -"/SKILL.md".length);

    const lazyGetRes = await client.request("skills/get", { uri: motionEntry.skillUri });

    expect(lazyGetRes.error).toBeUndefined();

    const lazySkill = (
      lazyGetRes.result as {
        skill: {
          uri: string;
          frontmatter: { name: string };
          resources: Array<{ uri: string; digest: string; size: number }>;
        };
      }
    ).skill;

    expect(lazySkill.uri).toBe(motionEntry.skillUri!);
    expect(lazySkill.frontmatter.name).toBe("react-motion");

    const springsMeta = lazySkill.resources.find(
      (r) => r.uri === `${motionRootUri}/references/springs.md`,
    );

    const pngMeta = lazySkill.resources.find((r) => r.uri === `${motionRootUri}/assets/curve.png`);

    expect(springsMeta?.digest).toBe(sha256(Buffer.from(SPRINGS_GUIDE, "utf8")));
    expect(pngMeta?.digest).toBe(sha256(BINARY_PNG));

    const readTextRes = await client.request("resources/read", {
      uri: `${motionRootUri}/references/springs.md`,
    });

    const textContents = (
      readTextRes.result as { contents: Array<{ uri: string; mimeType: string; text: string }> }
    ).contents;

    expect(textContents[0]).toEqual({
      uri: `${motionRootUri}/references/springs.md`,
      mimeType: "text/markdown",
      text: SPRINGS_GUIDE,
    });

    const readBinRes = await client.request("resources/read", {
      uri: `${motionRootUri}/assets/curve.png`,
    });

    const binContents = (
      readBinRes.result as { contents: Array<{ uri: string; mimeType: string; blob: string }> }
    ).contents;

    expect(binContents[0]?.mimeType).toBe("image/png");
    expect(new Uint8Array(Buffer.from(binContents[0]!.blob, "base64"))).toEqual(BINARY_PNG);

    const readRootDir = await client.request("resources/directory/read", { uri: motionRootUri });

    const rootChildren = (
      readRootDir.result as { resources: Array<{ uri: string; mimeType: string }> }
    ).resources;

    expect(rootChildren.map((r) => ({ uri: r.uri, mimeType: r.mimeType }))).toEqual([
      { uri: motionEntry.skillUri!, mimeType: "text/markdown" },
      { uri: `${motionRootUri}/assets`, mimeType: DIRECTORY_MIME_TYPE },
      { uri: `${motionRootUri}/references`, mimeType: DIRECTORY_MIME_TYPE },
    ]);

    const missingGet = await client.request("skills/get", {
      uri: "skill://vault/unknown/missing/SKILL.md",
    });

    expect((missingGet.error as { code: number }).code).toBe(-32602);

    const nonDirRead = await client.request("resources/directory/read", {
      uri: motionEntry.skillUri,
    });

    expect((nonDirRead.error as { code: number }).code).toBe(-32602);

    const dirAsFileRead = await client.request("resources/read", { uri: motionRootUri });

    expect(dirAsFileRead.error).toMatchObject({
      code: -32602,
      data: { uri: motionRootUri },
    });

    expect((dirAsFileRead.error as { message: string }).message).toContain(
      "resources/directory/read",
    );

    const vSearch = await client.request("tools/call", {
      name: "vault_search",
      arguments: { query: "tokio" },
    });

    const vSearchRes = vSearch.result as {
      structuredContent: { matches: Array<{ name: string; skillUri?: string }> };
    };

    expect(vSearchRes.structuredContent.matches[0]?.name).toBe("rust-async");
    expect(vSearchRes.structuredContent.matches[0]?.skillUri).toMatch(/\/rust-async\/SKILL\.md$/);

    const verboseSearch = await client.request("tools/call", {
      name: "vault_search",
      arguments: { query: "xylophone-trigger" },
    });

    const verboseSearchRes = verboseSearch.result as {
      structuredContent: {
        matches: Array<{
          name: string;
          description: string;
          matchedTerms: string[];
          skillUri?: string;
        }>;
      };
    };

    expect(verboseSearchRes.structuredContent.matches[0]?.name).toBe("verbose-guide");
    expect(verboseSearchRes.structuredContent.matches[0]?.skillUri).toBeUndefined();

    expect(verboseSearchRes.structuredContent.matches[0]?.description.length).toBeLessThanOrEqual(
      1024,
    );

    expect(verboseSearchRes.structuredContent.matches[0]?.description.endsWith("...")).toBe(true);

    const longTokenSearch = await client.request("tools/call", {
      name: "vault_search",
      arguments: { query: "wwww" },
    });

    const longTokenMatch = (
      longTokenSearch.result as {
        structuredContent: { matches: Array<{ name: string; matchedTerms: string[] }> };
      }
    ).structuredContent.matches.find((m) => m.name === "verbose-guide");

    expect(longTokenMatch?.matchedTerms.length).toBeGreaterThan(0);

    expect(longTokenMatch?.matchedTerms.every((term) => term.length <= 128)).toBe(true);

    const verboseInspect = await client.request("tools/call", {
      name: "vault_inspect",
      arguments: { ref: "verbose-guide" },
    });

    const verboseInspectRes = verboseInspect.result as {
      structuredContent: { name: string; description: string; skillUri?: string };
    };

    expect(verboseInspectRes.structuredContent.name).toBe("verbose-guide");
    expect(verboseInspectRes.structuredContent.skillUri).toBeUndefined();
    expect(verboseInspectRes.structuredContent.description).toBe(VERBOSE_DESCRIPTION);

    const vInspect = await client.request("tools/call", {
      name: "vault_inspect",
      arguments: { ref: "react-motion", includeBody: true },
    });

    const vInspectRes = vInspect.result as {
      structuredContent: { body: string; name: string; skillUri?: string };
    };

    expect(vInspectRes.structuredContent.name).toBe("react-motion");
    expect(vInspectRes.structuredContent.skillUri).toBe(motionEntry.skillUri);
    expect(vInspectRes.structuredContent.body).toContain("Use springs");

    const useCall = await client.request("tools/call", {
      name: "project_use",
      arguments: {
        projectDir: allowedProj,
        targets: ["react-motion"],
        includeContent: true,
      },
    });

    const useRes = useCall.result as {
      isError?: boolean;
      structuredContent: {
        filesystem: { installed: Array<{ publicName: string; skillUri?: string }> };
        contents: Record<string, string>;
      };
    };

    expect(useRes.isError).toBeUndefined();
    expect(useRes.structuredContent.filesystem.installed[0]?.publicName).toBe("react-motion");
    expect(useRes.structuredContent.filesystem.installed[0]?.skillUri).toBe(motionEntry.skillUri);
    expect(useRes.structuredContent.contents["react-motion"]).toContain("Use springs");

    const bodySearch = await client.request("tools/call", {
      name: "vault_search",
      arguments: { query: "interactive", projectDir: allowedProj },
    });

    const bodySearchRes = bodySearch.result as {
      isError?: boolean;
      structuredContent: {
        matches: Array<{ name: string; active: boolean; matchedFields: string[]; snippet: string }>;
      };
    };

    expect(bodySearchRes.isError).toBeUndefined();

    expect(bodySearchRes.structuredContent.matches).toEqual([
      expect.objectContaining({
        name: "react-motion",
        active: true,
        matchedFields: ["body"],
        snippet: "Use springs for interactive transitions.",
      }),
    ]);

    const pList = await client.request("tools/call", {
      name: "project_status",
      arguments: { projectDir: allowedProj },
    });

    const pListRes = pList.result as {
      structuredContent: {
        filesystem: { entries: Array<{ publicName: string; skillUri?: string }> };
      };
    };

    expect(pListRes.structuredContent.filesystem.entries[0]?.publicName).toBe("react-motion");
    expect(pListRes.structuredContent.filesystem.entries[0]?.skillUri).toBe(motionEntry.skillUri);

    const pRemove = await client.request("tools/call", {
      name: "project_unuse",
      arguments: { projectDir: allowedProj, targets: ["react-motion"] },
    });

    expect((pRemove.result as { isError?: boolean }).isError).toBeUndefined();

    for (const [name, args] of [
      ["project_status", { projectDir: outsideProj }],
      ["project_status", { projectDir: escapeSymlink }],
      ["project_status", { projectDir: join(escapeSymlink, "new-sub-proj") }],
      ["vault_search", { query: "tokio", projectDir: outsideProj }],
    ] as const) {
      const denied = await client.request("tools/call", { name, arguments: args });

      const deniedRes = denied.result as {
        isError?: boolean;
        content: Array<{ text: string }>;
      };

      expect(deniedRes.isError).toBe(true);
      expect(deniedRes.content[0]?.text).toContain("BOUNDARY_VIOLATION");
    }

    expect(client.rawStdoutLines.length).toBeGreaterThanOrEqual(14);

    for (const line of client.rawStdoutLines) {
      const parsed = JSON.parse(line) as { jsonrpc?: string };

      expect(parsed.jsonrpc).toBe("2.0");
    }
  });

  test("--skills active serves router packs, promoted members, intoPack URIs, and emits notifications/resources/list_changed", async () => {
    const activeClient = new StdioJsonRpcClient(
      [
        process.execPath,
        "run",
        cliEntry,
        "mcp",
        "--allow-root",
        allowedWorkspace,
        "--skills",
        "active",
      ],
      { cwd: allowedWorkspace, env: sb.env },
    );

    try {
      await activeClient.request("initialize", {
        protocolVersion: "2025-11-25",
        capabilities: {},
        clientInfo: { name: "active-client", version: "1.0.0" },
      });

      await activeClient.notify("notifications/initialized");

      const vList = await activeClient.request("tools/call", { name: "vault_list", arguments: {} });

      const repoKey = (vList.result as { structuredContent: { repos: string[] } }).structuredContent
        .repos[0]!;

      const listChangedAfterUse = activeClient.waitForNotification(
        "notifications/resources/list_changed",
      );

      const usePack = await activeClient.request("tools/call", {
        name: "project_use",
        arguments: {
          projectDir: allowedProj,
          targets: [repoKey],
          mode: "pack",
          name: "mcp-pack",
        },
      });

      expect((usePack.result as { isError?: boolean }).isError).toBeUndefined();

      const expectedPackUri = `skill://active/${allowedProjSlug}/mcp-pack/SKILL.md`;

      const installedPack = (
        usePack.result as {
          structuredContent: {
            filesystem: { installed: Array<{ publicName: string; skillUri?: string }> };
          };
        }
      ).structuredContent.filesystem.installed[0]!;

      expect(installedPack.publicName).toBe("mcp-pack");
      expect(installedPack.skillUri).toBe(expectedPackUri);

      const changedNote = await listChangedAfterUse;

      expect(changedNote.method).toBe("notifications/resources/list_changed");

      const promoteRes = await activeClient.request("tools/call", {
        name: "project_use",
        arguments: {
          projectDir: allowedProj,
          targets: ["react-motion"],
          includeContent: true,
        },
      });

      const promotedInstalled = (
        promoteRes.result as {
          structuredContent: {
            filesystem: { installed: Array<{ publicName: string; skillUri?: string }> };
          };
        }
      ).structuredContent.filesystem.installed[0]!;

      expect(promotedInstalled.publicName).toBe("react-motion");
      expect(promotedInstalled.skillUri).toMatch(/^skill:\/\/vault\/.*\/react-motion\/SKILL\.md$/);

      const intoPackRes = await activeClient.request("tools/call", {
        name: "project_use",
        arguments: {
          projectDir: allowedProj,
          targets: ["rust-async"],
          intoPack: true,
          includeContent: true,
        },
      });

      const intoPackInstalled = (
        intoPackRes.result as {
          structuredContent: {
            filesystem: { installed: Array<{ publicName: string; skillUri?: string }> };
            contents: Record<string, string>;
          };
        }
      ).structuredContent;

      expect(intoPackInstalled.filesystem.installed[0]?.skillUri).toMatch(
        /^skill:\/\/vault\/.*\/rust-async\/SKILL\.md$/,
      );

      expect(intoPackInstalled.contents["mcp-pack"]).toContain("Avoid blocking the Tokio executor");

      const listedAfterUse = await activeClient.request("skills/list");

      const urisAfterUse = (listedAfterUse.result as { skills: Array<{ uri: string }> }).skills.map(
        (s) => s.uri,
      );

      expect(urisAfterUse).toContain(expectedPackUri);
      expect(urisAfterUse).toContain(promotedInstalled.skillUri!);

      const nestedRead = await activeClient.request("resources/read", {
        uri: `skill://active/${allowedProjSlug}/mcp-pack/kask-skills/react-motion/references/springs.md`,
      });

      const nestedText = (nestedRead.result as { contents: Array<{ text: string }> }).contents[0]
        ?.text;

      expect(nestedText).toBe(SPRINGS_GUIDE);

      const listChangedAfterUnuse = activeClient.waitForNotification(
        "notifications/resources/list_changed",
      );

      const unusePack = await activeClient.request("tools/call", {
        name: "project_unuse",
        arguments: { projectDir: allowedProj, targets: ["mcp-pack"] },
      });

      expect((unusePack.result as { isError?: boolean }).isError).toBeUndefined();

      await listChangedAfterUnuse;

      const listedAfterUnuse = await activeClient.request("skills/list");

      const urisAfterUnuse = (
        listedAfterUnuse.result as { skills: Array<{ uri: string }> }
      ).skills.map((s) => s.uri);

      expect(urisAfterUnuse).not.toContain(expectedPackUri);
    } finally {
      await activeClient.close();
    }
  });

  test("serves MCP 2026-07-28 server/discover, subscriptions/listen notifications, KASK_MCP_SKILLS env, and mcp config --skills", async () => {
    const modernClient = new StdioJsonRpcClient(
      [process.execPath, "run", cliEntry, "mcp", "--allow-root", allowedWorkspace],
      { cwd: allowedWorkspace, env: { ...sb.env, KASK_MCP_SKILLS: "all" } },
    );

    try {
      const discoverRes = await modernClient.request("server/discover", {
        _meta: MODERN_META,
      });

      expect(discoverRes.error).toBeUndefined();

      const discover = discoverRes.result as {
        capabilities: { extensions?: Record<string, unknown> };
      };

      expect(discover.capabilities.extensions?.[SKILLS_EXTENSION_ID]).toEqual({
        directoryRead: true,
      });

      const modernList = await modernClient.request("skills/list", { _meta: MODERN_META });

      expect(modernList.error).toBeUndefined();

      const listPayload = modernList.result as {
        skills: Array<{ uri: string }>;
        ttlMs?: number;
        cacheScope?: string;
      };

      expect(listPayload.skills.map((s) => s.uri)).toEqual([
        "skill://kask-migrate-and-reroute/SKILL.md",
        "skill://kask/SKILL.md",
        expect.stringMatching(/^skill:\/\/vault\/.*\/react-motion\/SKILL\.md$/),
        expect.stringMatching(/^skill:\/\/vault\/.*\/rust-async\/SKILL\.md$/),
      ]);

      expect(listPayload.ttlMs).toBe(0);
      expect(listPayload.cacheScope).toBe("private");

      const subAckPromise = modernClient.waitForNotification(
        "notifications/subscriptions/acknowledged",
      );

      const listenId = await modernClient.sendStreamingRequest("subscriptions/listen", {
        _meta: MODERN_META,
        notifications: { resourcesListChanged: true },
      });

      const subAck = await subAckPromise;

      const subscriptionId = (subAck.params as { _meta?: Record<string, unknown> })?._meta?.[
        "io.modelcontextprotocol/subscriptionId"
      ];

      expect(subscriptionId).toBe(listenId);

      const subChangePromise = modernClient.waitForNotification(
        "notifications/resources/list_changed",
      );

      await modernClient.request("tools/call", {
        _meta: MODERN_META,
        name: "project_use",
        arguments: { projectDir: allowedProj, targets: ["react-motion"] },
      });

      const subChange = await subChangePromise;

      expect(
        (subChange.params as { _meta?: Record<string, unknown> })?._meta?.[
          "io.modelcontextprotocol/subscriptionId"
        ],
      ).toBe(listenId);

      await modernClient.notify("notifications/cancelled", { requestId: listenId });

      await modernClient.request("tools/call", {
        _meta: MODERN_META,
        name: "project_unuse",
        arguments: { projectDir: allowedProj, targets: ["react-motion"] },
      });
    } finally {
      await modernClient.close();
    }

    const activeCfg = await sb.runCli(["mcp", "config", "--skills", "active"]);

    expect(activeCfg.exitCode).toBe(0);

    const activeJson = JSON.parse(activeCfg.stdout) as {
      mcpServers: { kask: { args: string[] } };
    };

    expect(activeJson.mcpServers.kask.args).toContain("--skills");
    expect(activeJson.mcpServers.kask.args).toContain("active");

    const explicitBundledCfg = await sb.runCli(["mcp", "config", "--skills", "bundled"]);

    expect(explicitBundledCfg.exitCode).toBe(0);

    const explicitBundledJson = JSON.parse(explicitBundledCfg.stdout) as {
      mcpServers: { kask: { args: string[] } };
    };

    expect(explicitBundledJson.mcpServers.kask.args).toContain("--skills");
    expect(explicitBundledJson.mcpServers.kask.args).toContain("bundled");

    const defaultCfg = await sb.runCli(["mcp", "config"]);

    expect(defaultCfg.exitCode).toBe(0);

    const defaultJson = JSON.parse(defaultCfg.stdout) as {
      mcpServers: { kask: { args: string[] } };
    };

    expect(defaultJson.mcpServers.kask.args).not.toContain("--skills");
  });

  test("project_use falls back to config defaults.copy when copy is omitted", async () => {
    const copyProj = join(allowedWorkspace, "copy-default");

    await mkdir(copyProj, { recursive: true });

    const setCopy = await sb.runCli(["config", "set", "defaults.copy", "true"]);

    expect(setCopy.exitCode).toBe(0);

    const copyClient = new StdioJsonRpcClient(
      [process.execPath, "run", cliEntry, "mcp", "--allow-root", allowedWorkspace],
      { cwd: allowedWorkspace, env: sb.env },
    );

    const useOne = async (args: Record<string, unknown>) => {
      const res = await copyClient.request("tools/call", {
        name: "project_use",
        arguments: { projectDir: copyProj, ...args },
      });

      return (
        res.result as {
          structuredContent: { filesystem: { installed: Array<{ delivery: string }> } };
        }
      ).structuredContent.filesystem.installed[0]?.delivery;
    };

    try {
      expect(await useOne({ targets: ["react-motion"] })).toBe("copy");

      expect(
        (await lstat(join(copyProj, ".agents", "skills", "react-motion"))).isSymbolicLink(),
      ).toBe(false);

      expect(await useOne({ targets: ["rust-async"], copy: false })).toBe("symlink");

      expect(
        (await lstat(join(copyProj, ".agents", "skills", "rust-async"))).isSymbolicLink(),
      ).toBe(true);
    } finally {
      await copyClient.close();

      await sb.runCli(["config", "unset", "defaults.copy"]);
    }
  });

  test("shuts down cleanly on a single SIGTERM even while stdin remains open", async () => {
    const signalClient = new StdioJsonRpcClient(
      [process.execPath, cliEntry, "mcp", "--allow-root", allowedWorkspace],
      { cwd: allowedWorkspace, env: sb.env },
    );

    try {
      const initRes = await signalClient.request("initialize", {
        protocolVersion: "2025-11-25",
        capabilities: {},
        clientInfo: { name: "signal-test", version: "1.0.0" },
      });

      expect(initRes.error).toBeUndefined();

      const exitCode = await signalClient.signalAndWaitForExit("SIGTERM");

      expect(exitCode).toBeGreaterThanOrEqual(0);
    } finally {
      await signalClient.close();
    }
  });
});
