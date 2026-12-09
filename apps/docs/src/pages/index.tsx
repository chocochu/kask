import type { WakuRouteConfig } from "fumapress";
import { asMarkdown, md } from "fumapress/markdown";
import { SUPPORTED_AGENTS } from "../components/agent-icons";
import { OgCard } from "../components/brand";
import {
  agentSetupPrompt,
  installCommands,
  invariants,
  quickstart,
} from "../components/landing/content";
import { LandingMotion } from "../components/landing/motion";
import {
  Agents,
  Closing,
  Footer,
  Hero,
  Invariants,
  Workflow,
} from "../components/landing/sections";

export function getConfig() {
  return {
    data: {
      title: "kask — Local-first skill package manager for coding agents",
      description:
        "Store Agent Skills in a passive, content-addressed vault, activate only what each project needs, and expose progressive vault search over MCP.",
      ogImage: {
        node: (
          <OgCard
            title="Local-first skill package manager for coding agents."
            description="A sealed, content-addressed vault for Agent Skills. Pin per project, link only the agents you run, serve over MCP."
          />
        ),
      },
    },
  } satisfies WakuRouteConfig;
}

const quickstartScript = [
  `${installCommands.npm}  # or: ${installCommands.pnpm} / ${installCommands.bun}`,
  ...quickstart.flatMap((line) => [`# ${line.comment}`, line.command]),
].join("\n");

const invariantList = invariants
  .map((item) => `- **${item.title}**: ${item.body} See [${item.linkLabel}](${item.href}).`)
  .join("\n");

const universalAgentNames = SUPPORTED_AGENTS.filter((agent) => agent.kind === "universal")
  .map((agent) => agent.name)
  .join(", ");

const adapterAgentNames = SUPPORTED_AGENTS.filter((agent) => agent.kind === "adapter")
  .map((agent) => `${agent.name} (\`${agent.projectDir}\`)`)
  .join(", ");

export default function HomePage() {
  if (asMarkdown()) {
    return md`
# kask

Install skills once. Activate them per project.

kask is a local-first package manager and MCP server for [Agent Skills](https://agentskills.io/specification). Downloads wait in a passive vault at \`~/.kask/\`, each repository pins exactly the skills it uses in \`.agents/skills-lock.json\`, and only the coding agents installed on your machine get linked.

## Quick Start

~~~sh
${quickstartScript}
~~~

## Let Your Coding Agent Set It Up

Every core \`kask\` command is non-interactive by default and supports \`--json\`. Paste this prompt into Claude Code, Codex, Cursor, OpenCode, or Gemini CLI:

~~~text
${agentSetupPrompt}
~~~

Agent-readable docs live at [\`/llms.txt\`](https://kask.chocology.dev/llms.txt) and [\`/llms-full.txt\`](https://kask.chocology.dev/llms-full.txt). Append \`.md\` to any docs URL for clean Markdown (or send \`Accept: text/markdown\`).

## Four Invariants

${invariantList}

## Supported Agents

- Universal agents read \`.agents/skills/\` directly: ${universalAgentNames}.
- Adapter-linked agents get relative symlinks only when detected or pinned: ${adapterAgentNames}.

See [Supported Agents](/docs/guides/supported-agents) for the full capability matrix.

## Documentation

- [Getting Started](/docs)
- [Installation](/docs/installation)
- [kask vs npx skills](/docs/comparison)
- [Vault & Immutable Store](/docs/concepts/vault-and-store)
- [Addressing & Presets](/docs/concepts/addressing)
- [Projections & Router Packs](/docs/concepts/projections)
- [Lockfiles & Ownership](/docs/concepts/lockfile-and-ownership)
- [Supported Agents](/docs/guides/supported-agents)
- [MCP Server](/docs/guides/mcp-server)
- [Migration](/docs/guides/migration)
- [Setup & Reroute](/docs/guides/setup-and-reroute)
- [Command Reference](/docs/reference/commands)
- [File Schemas](/docs/reference/schemas)
    `;
  }

  return (
    <LandingMotion>
      <div className="flex flex-1 flex-col">
        <Hero />
        <Workflow />
        <Invariants />
        <Agents />
        <Closing />
        <Footer />
      </div>
    </LandingMotion>
  );
}
