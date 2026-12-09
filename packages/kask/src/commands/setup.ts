import { declareOutput, defineCommand } from "@crustjs/core";
import { bold, cyan, dim, green } from "@crustjs/style";
import { evaluateHookPayload } from "../hooks";
import { runSetup } from "../setup/index";

const HOOK_AGENTS = ["claude-code", "cursor", "codex", "gemini-cli", "opencode"] as const;
const SHELL_CHOICES = ["auto", "zsh", "bash", "fish"] as const;

export const setupCommand = defineCommand(
  "setup",
  {
    description:
      "Install kask's bundled reroute skill, MCP server config, agent hooks, or shell shim",
    examples: [
      "kask setup --skills",
      "kask setup --mcp --hooks",
      "kask setup --shell zsh",
      "kask setup --shell zsh --write",
    ],
  },
  (cmd) =>
    cmd
      .flags({
        skills: {
          type: "boolean",
          description:
            "Install bundled kask reroute skill into ~/.agents/skills and detected agents",
        },
        mcp: {
          type: "boolean",
          description: "Register kask MCP server in detected coding agents",
        },
        hooks: {
          type: "boolean",
          description:
            "Install kask hook-reroute in detected agents (Claude Code, Cursor, Codex, Gemini CLI, OpenCode)",
        },
        shell: {
          type: "string",
          choices: SHELL_CHOICES,
          description:
            "Generate shell shim for zsh, bash, or fish (intercepts npx|pnpx|bunx skills)",
        },
        write: {
          type: "boolean",
          description:
            "Write the --shell shim block into your shell rc file (~/.zshrc, ~/.bashrc, or fish conf.d)",
        },
        all: {
          type: "boolean",
          description: "Run --skills, --mcp, and --hooks together for detected agents",
        },
        "allow-root": {
          type: "path",
          multiple: true,
          description: "Allowed root directory(ies) to embed in registered --mcp configs",
        },
        "dry-run": {
          type: "boolean",
          description: "Preview setup changes without modifying files",
        },
        force: {
          type: "boolean",
          description: "Replace conflicting skill symlinks during --skills",
        },
      })
      .output(declareOutput<Record<string, unknown>>())
      .action(async ({ flags, stdout }) => {
        if (!flags.skills && !flags.mcp && !flags.hooks && !flags.shell && !flags.all) {
          stdout(
            "Select at least one setup target: --skills, --mcp, --hooks, --shell [zsh|bash|fish], or --all.",
          );

          return { dryRun: Boolean(flags["dry-run"]), detectedAgents: [], actions: [] };
        }

        const report = await runSetup({
          skills: flags.skills,
          mcp: flags.mcp,
          hooks: flags.hooks,
          shell: flags.shell,
          writeShell: flags.write,
          all: flags.all,
          dryRun: flags["dry-run"],
          force: flags.force,
          allowRoots: flags["allow-root"],
        });

        if (
          report.shellSnippet &&
          !flags.write &&
          !flags.skills &&
          !flags.mcp &&
          !flags.hooks &&
          !flags.all
        ) {
          stdout(report.shellSnippet.trimEnd());

          return report;
        }

        stdout(
          `${bold("Detected agents:")} ${report.detectedAgents.length > 0 ? report.detectedAgents.join(", ") : dim("(none)")}`,
        );

        for (const act of report.actions) {
          const statusColor =
            act.status === "installed" || act.status === "updated"
              ? green(act.status)
              : act.status === "up-to-date"
                ? dim(act.status)
                : cyan(act.status);

          stdout(`  [${act.component}] ${act.target} (${statusColor}) -> ${dim(act.path)}`);

          if (act.note) stdout(`      ${dim(act.note)}`);
        }

        if (report.shellSnippet && !flags.write) {
          stdout("");

          stdout(report.shellSnippet.trimEnd());
        }

        return report;
      }),
);

export const hookRerouteCommand = defineCommand(
  "hook-reroute",
  {
    hidden: true,
    description: "Internal hook handler that reroutes legacy skills CLI invocations to kask",
  },
  (cmd) =>
    cmd
      .flags({
        agent: {
          type: "string",
          choices: HOOK_AGENTS,
          description: "Target agent hook payload/response format",
        },
        command: {
          type: "string",
          description: "Optional command string (defaults to reading JSON hook payload from stdin)",
        },
      })
      .output(declareOutput<Record<string, unknown>>())
      .action(async ({ flags, stdin, stdout }) => {
        const rawInput =
          flags.command !== undefined
            ? JSON.stringify({ command: flags.command })
            : await stdin.text();

        const evaluated = evaluateHookPayload(rawInput, {
          agent: flags.agent,
        });

        stdout(JSON.stringify(evaluated.response));

        return evaluated.response;
      }),
);
