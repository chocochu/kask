import type { WakuRouteConfig } from "fumapress";
import { Link } from "fumapress/client";
import { asMarkdown, md } from "fumapress/markdown";
import { KaskMark, OgCard } from "../components/brand";
import { CopySnippet } from "../components/copy-snippet";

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

const quickstartLines = [
  { command: "kask add emilkowalski/skills", comment: "fetch into passive ~/.kask/ vault" },
  { command: "kask use emilkowalski/skills#animate", comment: "activate in this project" },
  { command: "kask use emilkowalski/skills --pack", comment: "or bundle behind a router pack" },
  { command: "kask install --frozen", comment: "reproduce cleanly on CI" },
] as const;

const principles = [
  {
    title: "Passive vault, immutable pins",
    body: "kask add fetches skills into ~/.kask/ without touching ~/.agents/skills/. Every snapshot lives in content-addressed store/trees/<sha256>/ so updating the vault never mutates another project's pinned revision.",
    href: "/docs/concepts/vault-and-store",
    linkLabel: "Vault & store",
  },
  {
    title: "Zero phantom tool folders",
    body: "Fifteen universal coding agents read .agents/skills/ directly. Adapter symlinks (.claude/skills, .cline/skills, .trae/skills, .continue/skills) are created only when detected on your machine or pinned in config.",
    href: "/docs/guides/supported-agents",
    linkLabel: "Supported agents",
  },
  {
    title: "Reproducible lockfiles & strict ownership",
    body: ".agents/skills-lock.json restores a project on a clean machine with an empty vault. Managed paths live in git-excluded .agents/.kask-state.json and .git/info/exclude without editing .gitignore.",
    href: "/docs/concepts/lockfile-and-ownership",
    linkLabel: "Lockfiles & ownership",
  },
  {
    title: "Direct 7-tool MCP server",
    body: "kask mcp lets coding agents list, search, inspect, suggest, activate (with includeContent for same-turn use), and deactivate skills inside explicit --allow-root boundaries.",
    href: "/docs/guides/mcp-server",
    linkLabel: "MCP server",
  },
] as const;

const universalAgents = [
  "Codex",
  "OpenCode",
  "Gemini CLI",
  "Cursor",
  "GitHub Copilot",
  "Antigravity",
  "Amp",
  "Windsurf",
  "Kiro CLI",
  "Zed",
  "Goose",
  "OpenHands",
  "Qwen Code",
  "Junie",
  "Augment",
] as const;

const adapterAgents = [
  { name: "Claude Code", dir: ".claude/skills" },
  { name: "Cline", dir: ".cline/skills" },
  { name: "Trae", dir: ".trae/skills" },
  { name: "Continue", dir: ".continue/skills" },
] as const;

export default function HomePage() {
  if (asMarkdown()) {
    return md`
# kask

Local-first skill package manager and MCP server for AI coding agents.

Store [Agent Skills](https://agentskills.io/specification) in a passive, repo-grouped vault (\`~/.kask/\`), activate only the skills each project needs, symlink only to coding agents actually installed on your machine, and expose vault traversal over MCP.

## Quick Start

~~~sh
kask add emilkowalski/skills
kask use emilkowalski/skills#animate
kask use emilkowalski/skills --pack
kask install --frozen
~~~

## Documentation

- [Getting Started](/docs)
- [Installation](/docs/installation)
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
    <main className="mx-auto w-full max-w-4xl px-6 pb-24 pt-16 sm:pt-24">
      <section className="space-y-8">
        <div className="max-w-2xl space-y-5">
          <KaskMark className="size-10 text-brand" />
          <h1 className="text-balance text-3xl font-semibold tracking-[-0.03em] text-fd-foreground sm:text-5xl sm:leading-[1.08]">
            Local-first skill package manager for coding agents.
          </h1>
          <p className="text-base leading-7 text-fd-muted-foreground sm:text-lg">
            Keep Agent Skills in a passive, content-addressed vault (
            <code className="font-mono text-[0.9em] text-fd-foreground">~/.kask/</code>), activate
            only what each project needs, and link only the coding agents installed on your machine.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-5">
          <Link
            href="/docs"
            className="inline-flex h-10 items-center justify-center rounded-md bg-fd-primary px-5 text-sm font-medium text-fd-primary-foreground transition-opacity hover:opacity-90 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-fd-ring"
          >
            Get started
          </Link>
          <Link
            href="/docs/reference/commands"
            className="text-sm font-medium text-fd-muted-foreground transition-colors hover:text-fd-foreground"
          >
            Command reference &rarr;
          </Link>
          <Link
            href="/docs/guides/migration"
            className="text-sm font-medium text-fd-muted-foreground transition-colors hover:text-fd-foreground"
          >
            Migrate from npx skills &rarr;
          </Link>
        </div>

        <CopySnippet lines={quickstartLines} />
      </section>

      <section className="mt-20 border-t border-fd-border pt-14">
        <h2 className="text-xl font-semibold tracking-tight text-fd-foreground">
          Built around four invariants
        </h2>
        <div className="mt-8 grid gap-x-12 gap-y-10 sm:grid-cols-2">
          {principles.map((item, index) => (
            <div key={item.title} className="space-y-2.5">
              <h3 className="flex items-baseline gap-3 text-base font-medium text-fd-foreground">
                <span className="font-mono text-xs text-fd-primary">0{index + 1}</span>
                {item.title}
              </h3>
              <p className="text-sm leading-6 text-fd-muted-foreground">{item.body}</p>
              <Link
                href={item.href}
                className="inline-block text-sm font-medium text-fd-primary hover:underline"
              >
                {item.linkLabel} &rarr;
              </Link>
            </div>
          ))}
        </div>
      </section>

      <section className="mt-20 border-t border-fd-border pt-14">
        <div className="max-w-2xl space-y-2">
          <h2 className="text-xl font-semibold tracking-tight text-fd-foreground">
            Clear separation between vault and project
          </h2>
          <p className="text-sm leading-6 text-fd-muted-foreground">
            Fetched skills live once in immutable storage. Projects pin exact tree digests and link
            only what they activate.
          </p>
        </div>

        <div className="mt-6 grid gap-6 md:grid-cols-2">
          <div className="overflow-hidden rounded-lg border border-fd-border bg-fd-card">
            <div className="border-b border-fd-border px-4 py-2 font-mono text-xs text-fd-muted-foreground">
              ~/.kask/ (passive vault)
            </div>
            <pre className="overflow-x-auto p-4 font-mono text-xs leading-6 text-fd-foreground">
              <code>{`~/.kask/
├── config.json
├── vault-lock.json
├── store/
│   ├── trees/sha256-.../
│   └── projections/sha256-.../
└── vault/
    └── emilkowalski/skills/
        └── animate -> store/trees/...`}</code>
            </pre>
          </div>

          <div className="overflow-hidden rounded-lg border border-fd-border bg-fd-card">
            <div className="border-b border-fd-border px-4 py-2 font-mono text-xs text-fd-muted-foreground">
              &lt;project&gt;/ (active scope)
            </div>
            <pre className="overflow-x-auto p-4 font-mono text-xs leading-6 text-fd-foreground">
              <code>{`<project>/
├── .agents/
│   ├── skills-lock.json       # committed
│   ├── .kask-state.json       # git-excluded
│   └── skills/
│       ├── animate -> ~/.kask/store/trees/...
│       └── emilkowalski -> store/projections/...
└── .claude/skills/animate     # only if detected`}</code>
            </pre>
          </div>
        </div>
      </section>

      <section className="mt-20 border-t border-fd-border pt-14">
        <div className="flex flex-col justify-between gap-2 sm:flex-row sm:items-baseline">
          <h2 className="text-xl font-semibold tracking-tight text-fd-foreground">
            19 coding agents supported out of the box
          </h2>
          <Link
            href="/docs/guides/supported-agents"
            className="text-sm font-medium text-fd-primary hover:underline"
          >
            Full capability matrix &rarr;
          </Link>
        </div>

        <div className="mt-6 space-y-6 text-sm">
          <div className="space-y-1.5">
            <h3 className="font-medium text-fd-foreground">
              Universal agents (read <code className="font-mono text-xs">.agents/skills/</code>{" "}
              directly)
            </h3>
            <p className="leading-6 text-fd-muted-foreground">{universalAgents.join(" · ")}</p>
          </div>

          <div className="space-y-1.5">
            <h3 className="font-medium text-fd-foreground">
              Adapter-linked agents (symlinked only when detected or pinned)
            </h3>
            <p className="leading-6 text-fd-muted-foreground">
              {adapterAgents.map((agent, index) => (
                <span key={agent.name}>
                  {index > 0 ? " · " : ""}
                  <span className="text-fd-foreground">{agent.name}</span>{" "}
                  <code className="font-mono text-xs">({agent.dir})</code>
                </span>
              ))}
            </p>
          </div>
        </div>
      </section>

      <footer className="mt-20 flex flex-col justify-between gap-4 border-t border-fd-border pt-8 text-sm text-fd-muted-foreground sm:flex-row sm:items-center">
        <p className="flex items-center gap-2">
          <KaskMark className="size-4 text-brand" />
          MIT License · Built with Bun and CrustJS
        </p>
        <div className="flex flex-wrap items-center gap-5">
          <Link href="/docs" className="hover:text-fd-foreground">
            Docs
          </Link>
          <Link href="/docs/guides/mcp-server" className="hover:text-fd-foreground">
            MCP
          </Link>
          <Link href="/docs/guides/setup-and-reroute" className="hover:text-fd-foreground">
            Setup
          </Link>
          <a href="/llms.txt" className="font-mono text-xs hover:text-fd-foreground">
            llms.txt
          </a>
          <a
            href="https://github.com/chocochu/kask"
            target="_blank"
            rel="noreferrer"
            className="hover:text-fd-foreground"
          >
            GitHub
          </a>
        </div>
      </footer>
    </main>
  );
}
