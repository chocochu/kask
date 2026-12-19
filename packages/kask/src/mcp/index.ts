import { mcp, type McpTool, toolResultFromOutcome, toolsFromSnapshot } from "@crustjs/mcp";
import {
  McpServer,
  ProtocolError,
  ProtocolErrorCode,
  type Tool,
} from "@modelcontextprotocol/server";
import { serveStdio, StdioServerTransport } from "@modelcontextprotocol/server/stdio";
import {
  type AnyCrust,
  type CommandSnapshot,
  Crust,
  type InvocationOptions,
  run,
  type RunOutcome,
  snapshot as snapshotApp,
} from "crustjs";
import { parseCommandInput, type RunInputPayload } from "crustjs/tooling";

import type { RuntimeEnv } from "../types";
import { resolveAllowedRoots } from "./boundary";
import { createProjectMcpTools } from "./project-tools";
import { createKaskSkillsSource, type KaskSkillsService } from "./skills/source";
import { type McpSkillsMode, resolveMcpSkillsMode } from "./skills/uri";
import { createVaultMcpTools } from "./vault-tools";

const OUTPUT_SCHEMA_UNMET =
  "The command finished without a JSON result for this tool's outputSchema; its stdout follows";

const KASK_MCP_INSTRUCTIONS = [
  "kask manages local Agent Skills in ~/.kask/ and activates pinned skills per project.",
  "Read skill://kask/SKILL.md (and skill://kask-migrate-and-reroute/SKILL.md when migrating legacy skills) for workflow guidance.",
  "Use vault_search, vault_list, and vault_inspect to discover vault skills; every conforming skill carries a skillUri (skill://...) you can load lazily via skills/get, resources/read, and resources/directory/read.",
].join(" ");

function logMcpWarning(context: string, err: unknown) {
  const message = err instanceof Error ? err.message : String(err);

  process.stderr.write(`[kask mcp] ${context}: ${message}\n`);
}

interface CreateMcpAppOptions {
  version: string;
  allowedRoots: ReadonlyArray<string>;
  skillsService: KaskSkillsService;
  env?: RuntimeEnv | undefined;
}

function createMcpApp(options: CreateMcpAppOptions) {
  const env = options.env ?? process.env;
  const allowedRoots = [...options.allowedRoots];
  const vaultTools = createVaultMcpTools(allowedRoots, options.skillsService, env);
  const projectTools = createProjectMcpTools(allowedRoots, options.skillsService, env);

  return new Crust("kask", {
    version: options.version,
    description: "Local-first skill package manager MCP server",
  })
    .extend(mcp())
    .add(...vaultTools, ...projectTools);
}

function toListedTool(tool: McpTool) {
  const listed: Tool = {
    name: tool.name,
    inputSchema: tool.inputSchema as Tool["inputSchema"],
    ...(tool.description !== undefined ? { description: tool.description } : {}),
    ...(tool.outputSchema !== undefined ? { outputSchema: tool.outputSchema } : {}),
    ...(tool.annotations !== undefined ? { annotations: tool.annotations } : {}),
  };

  return listed;
}

function resolveCommandSnapshot(root: CommandSnapshot, path: ReadonlyArray<string>) {
  let current = root;

  for (const segment of path) {
    const next = current.subCommands[segment];

    if (!next) return undefined;

    current = next;
  }

  return current;
}

async function createKaskMcpServerFactory(options: {
  version: string;
  allowedRoots: ReadonlyArray<string>;
  skillsMode?: McpSkillsMode | undefined;
  env?: RuntimeEnv | undefined;
}) {
  const env = options.env ?? process.env;
  const skillsMode = options.skillsMode ?? "bundled";

  const skillsService = createKaskSkillsSource({
    allowedRoots: options.allowedRoots,
    mode: skillsMode,
    env,
  });

  const mcpApp = createMcpApp({
    version: options.version,
    allowedRoots: options.allowedRoots,
    skillsService,
    env,
  });

  const snapshot = await snapshotApp(mcpApp);

  const tools = toolsFromSnapshot(snapshot);
  const listedTools = tools.map(toListedTool);

  const byName = new Map<string, { tool: McpTool; command: CommandSnapshot }>();

  for (const tool of tools) {
    const command = resolveCommandSnapshot(snapshot, tool.path);

    if (command) byName.set(tool.name, { tool, command });
  }

  const notifyOnActiveChange = skillsMode === "active" || skillsMode === "all";

  return () => {
    const mcpServer = new McpServer(
      { name: snapshot.meta.name, version: snapshot.meta.version ?? options.version },
      { instructions: KASK_MCP_INSTRUCTIONS, extensions: [skillsService.extension] },
    );

    mcpServer.server.registerCapabilities({ tools: {} });

    mcpServer.server.setRequestHandler("tools/list", () => ({ tools: listedTools }));

    mcpServer.server.setRequestHandler("tools/call", async ({ params }, ctx) => {
      const entry = byName.get(params.name);

      if (!entry) {
        throw new ProtocolError(ProtocolErrorCode.InvalidParams, `Tool ${params.name} not found`);
      }

      const rawValues = params.arguments ?? {};
      let input: ReturnType<typeof parseCommandInput>;

      try {
        input = parseCommandInput(entry.command, rawValues);
      } catch (error) {
        return toolResultFromOutcome({
          status: "failed",
          error,
          exitCode: 2,
          stdout: "",
          stderr: "",
        });
      }

      const { signal, notify, _meta: meta } = ctx.mcpReq;
      const progressToken = meta?.progressToken;
      let progress = 0;

      const onEvent =
        progressToken === undefined
          ? undefined
          : (event: unknown) => {
              progress += 1;

              void notify({
                method: "notifications/progress",
                params: {
                  progressToken,
                  progress,
                  ...(typeof event === "string" ? { message: event } : {}),
                },
              }).catch((err: unknown) => logMcpWarning("progress notification failed", err));
            };

      const runCommand = run as (
        app: AnyCrust,
        path: ReadonlyArray<string>,
        inputPayload: RunInputPayload,
        runOptions?: InvocationOptions,
      ) => Promise<RunOutcome<unknown>>;

      const outcome = await runCommand(
        mcpApp,
        entry.tool.path,
        input,
        onEvent === undefined ? { signal } : { signal, onEvent },
      );

      const rawResult = toolResultFromOutcome(outcome);

      const checkedResult =
        entry.tool.outputSchema === undefined || rawResult.structuredContent || rawResult.isError
          ? rawResult
          : {
              content: [{ type: "text" as const, text: OUTPUT_SCHEMA_UNMET }, ...rawResult.content],
              isError: true,
            };

      const result = mcpServer.server.projectCallToolResult(checkedResult, entry.tool.outputSchema);

      if (
        notifyOnActiveChange &&
        !result.isError &&
        (params.name === "project_use" || params.name === "project_unuse") &&
        mcpServer.isConnected()
      ) {
        await mcpServer.server
          .sendResourceListChanged()
          .catch((err: unknown) => logMcpWarning("resources/list_changed failed", err));
      }

      return result;
    });

    return mcpServer;
  };
}

export async function serveKaskMcpStdio(options: {
  version: string;
  allowRoots?: ReadonlyArray<string> | undefined;
  skillsMode?: string | undefined;
  cwd?: string | undefined;
  env?: RuntimeEnv | undefined;
  signal?: AbortSignal | undefined;
}) {
  const env = options.env ?? process.env;

  const allowedRoots = await resolveAllowedRoots({
    cliRoots: options.allowRoots,
    cwd: options.cwd,
    env,
  });

  const skillsMode = resolveMcpSkillsMode(options.skillsMode, env);

  const factory = await createKaskMcpServerFactory({
    version: options.version,
    allowedRoots,
    skillsMode,
    env,
  });

  const transport = new StdioServerTransport();

  const handle = serveStdio(factory, { transport });

  await new Promise<void>((resolveClose) => {
    const teardown = transport.onclose;
    let settled = false;

    const onAbort = () => {
      void handle
        .close()
        .catch((err: unknown) => logMcpWarning("stdio shutdown failed", err))
        .finally(finish);
    };

    const finish = () => {
      if (settled) return;

      settled = true;

      options.signal?.removeEventListener("abort", onAbort);

      resolveClose();
    };

    transport.onclose = () => {
      teardown?.();

      finish();
    };

    if (options.signal?.aborted) {
      onAbort();

      return;
    }

    options.signal?.addEventListener("abort", onAbort, { once: true });
  });
}
