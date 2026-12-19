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
import {
  discoveryProjects,
  linkedSkills,
  shelf,
  shelfSize,
  skillRef,
} from "../components/landing/discovery-data";
import { LandingMotion } from "../components/landing/motion";
import {
  Agents,
  Closing,
  Discovery,
  Footer,
  Hero,
  Invariants,
  Workflow,
} from "../components/landing/sections";

const SITE_TITLE = "kask — Local-first skill package manager for coding agents";
const SITE_DESCRIPTION =
  "Download Agent Skills once into ~/.kask/, activate only what each project needs, and let coding agents search them over MCP.";

export function getConfig() {
  return {
    data: {
      title: SITE_TITLE,
      description: SITE_DESCRIPTION,
      ogImage: {
        node: (
          <OgCard
            title="Install skills once. Activate them per project."
            description="Download Agent Skills into ~/.kask/, pin per project, link only installed coding agents, and search over MCP."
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

const listFormat = new Intl.ListFormat("en", { type: "conjunction" });

const code = (text: string) => `\`${text}\``;

const shelfRepos = listFormat.format(shelf.map((group) => code(group.repo)));

const discoveryRows = discoveryProjects
  .map((project) => {
    const tools = [
      ...new Set(
        project.parts.flatMap((part) =>
          part.kind === "tool" && part.tool !== "Read" ? [code(part.tool)] : [],
        ),
      ),
    ].join(", ");
    const linked = linkedSkills(project)
      .map((name) => code(skillRef(name)))
      .join(", ");

    return `| ${code(project.dir)} (${code(project.manifest)}) | ${project.task} | ${tools} | ${linked} |`;
  })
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

kask downloads [Agent Skills](https://agentskills.io/specification) into \`~/.kask/\`, links only what each repository uses in \`.agents/skills-lock.json\`, skips folders for coding agents you don't have installed, and lets agents search your library over MCP.

## Quick Start

~~~sh
${quickstartScript}
~~~

## Let Your Coding Agent Set It Up

Every \`kask\` command supports \`--json\` and stays non-interactive in scripts, CI, and agent shells (with guided pickers and confirmations in a human terminal). Paste this prompt into Claude Code, Codex, Cursor, OpenCode, or Gemini CLI:

~~~text
${agentSetupPrompt}
~~~

Agent-readable docs live at [\`/llms.txt\`](https://kask.chocology.dev/llms.txt) and [\`/llms-full.txt\`](https://kask.chocology.dev/llms-full.txt). Append \`.md\` to any docs URL for clean Markdown (or send \`Accept: text/markdown\`).

## How agents find and activate skills

Every project draws from the same \`~/.kask/\`. With the kask MCP server registered (\`kask setup --mcp --allow-root ~/code\`), a coding agent picks skills for whichever project it's working in, without you naming them:

1. The agent reads the project itself (\`package.json\`, \`pyproject.toml\`, the task at hand), then calls \`vault_search\` with several terms at once—synonyms and technologies. Terms are OR-combined across names, tags, descriptions, repositories, and \`SKILL.md\` bodies, and each match reports its matched terms, a body snippet, and a \`skillUri\` (\`skill://...\`) the agent can read over MCP before linking anything.
2. \`vault_inspect\` returns a skill's description, file list, and whether it ships scripts, before anything is linked.
3. \`project_use\` with \`includeContent: true\` links the skill into \`.agents/skills/\`, records it in \`.agents/skills-lock.json\`, links adapter folders for agents that are installed or pinned, such as \`.claude/skills/\`, and returns \`SKILL.md\` so the agent applies it in the same turn.

For example, with ${shelfSize} skills saved from ${shelfRepos}:

| Project | Task | Agent calls | Linked |
| --- | --- | --- | --- |
${discoveryRows}

Project tools only work inside directories passed to \`--allow-root\` (or \`KASK_MCP_ALLOWED_ROOTS\`; without either, the directory \`kask mcp\` starts in). See [MCP Server](/docs/guides/mcp-server).

## How kask keeps repos clean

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
    <>
      <meta property="og:title" content={SITE_TITLE} />
      <meta property="og:description" content={SITE_DESCRIPTION} />
      <meta property="og:type" content="website" />
      <meta property="og:site_name" content="kask" />
      <LandingMotion>
        <div className="flex flex-1 flex-col">
          <Hero />
          <Discovery />
          <Workflow />
          <Invariants />
          <Agents />
          <Closing />
          <Footer />
        </div>
      </LandingMotion>
    </>
  );
}
