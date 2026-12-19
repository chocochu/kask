import { Link } from "fumapress/client";

import { AgentIcon, SUPPORTED_AGENTS } from "../agent-icons";
import { KaskMark } from "../brand";
import { InlineCode } from "../inline-code";
import { invariants } from "./content";
import { InstallBox } from "./install-box";
import { Reveal, RevealList, RevealListItem, Sequence, SequenceItem, SequenceLine } from "./motion";
import { SkillDiscovery } from "./skill-discovery";
import { StartPanel } from "./start-panel";
import { VaultShowcase } from "./vault-showcase";

const container = "mx-auto w-full max-w-(--fd-layout-width) px-4";

const headline = "text-headline font-semibold text-balance text-fd-foreground";

const lede = "mt-4 text-lede text-pretty text-fd-muted-foreground";

const primaryButton =
  "group inline-flex h-11 items-center gap-2 rounded-lg bg-fd-primary px-5 text-sm font-medium text-fd-primary-foreground shadow-(--kask-shadow-soft) transition-[background-color,scale] duration-200 hover:bg-fd-primary/90 active:scale-[0.98]";

const secondaryButton =
  "inline-flex h-11 items-center rounded-lg border border-fd-border bg-fd-popover/70 px-5 text-sm font-medium text-fd-foreground transition-[background-color,scale] duration-200 hover:bg-fd-accent active:scale-[0.98]";

const quietLink =
  "text-fd-muted-foreground underline decoration-fd-border underline-offset-4 transition-colors duration-200 hover:text-fd-foreground hover:decoration-current";

const accentLink = "group inline-flex items-center gap-1.5 text-sm font-medium text-fd-primary";

const universalAgents = SUPPORTED_AGENTS.filter((agent) => agent.kind === "universal");

const adapterAgents = SUPPORTED_AGENTS.filter((agent) => agent.kind === "adapter");

const footerLinks = [
  {
    title: "Documentation",
    links: [
      { href: "/docs", label: "Introduction" },
      { href: "/docs/comparison", label: "kask vs npx skills" },
      { href: "/docs/guides/mcp-server", label: "MCP server" },
      { href: "/docs/guides/setup-and-reroute", label: "Setup & reroute" },
    ],
  },
  {
    title: "For agents",
    links: [
      { href: "/llms.txt", label: "llms.txt" },
      { href: "/llms-full.txt", label: "llms-full.txt" },
      { href: "/rss.xml", label: "rss.xml" },
    ],
  },
] as const;

function Arrow() {
  return (
    <svg
      viewBox="0 0 16 16"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.6"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      className="size-3.5 transition-transform duration-300 ease-out-quint group-hover:translate-x-0.5"
    >
      <path d="M3 8h10M9 4l4 4-4 4" />
    </svg>
  );
}

export function Hero() {
  return (
    <section className={`${container} pb-20 pt-12 sm:pb-28 sm:pt-20 lg:pt-24`}>
      <Sequence>
        <SequenceItem>
          <KaskMark className="size-9 text-brand" />
        </SequenceItem>
        <h1 className="mt-8 text-display font-semibold text-balance text-fd-foreground sm:mt-10">
          <SequenceLine>Install skills once.</SequenceLine>
          <SequenceLine className="text-fd-muted-foreground">
            Activate them per project.
          </SequenceLine>
        </h1>

        <div className="mt-10 grid gap-12 lg:mt-14 lg:grid-cols-[minmax(0,5fr)_minmax(0,7fr)] lg:gap-16">
          <div>
            <SequenceItem>
              <p className="max-w-xl text-lede text-pretty text-fd-muted-foreground">
                <span className="font-medium text-fd-foreground">kask</span> downloads Agent Skills
                into <code className="font-mono text-[0.9em] text-fd-foreground">~/.kask/</code>,
                links only what each repository uses, skips folders for tools you don&apos;t have
                installed, and lets coding agents search your library over MCP.
              </p>
            </SequenceItem>
            <SequenceItem className="mt-8 flex flex-wrap items-center gap-3">
              <Link href="/docs" className={primaryButton}>
                Read docs
                <Arrow />
              </Link>
              <Link href="/docs/comparison" className={secondaryButton}>
                Compare with npx skills
              </Link>
            </SequenceItem>
            <SequenceItem className="mt-8 max-w-xl">
              <InstallBox />
              <p className="mt-2.5 text-xs text-fd-muted-foreground">
                Requires Node.js 24+ or Bun 1.4+
              </p>
            </SequenceItem>
            <SequenceItem className="mt-6">
              <ul className="flex flex-wrap gap-x-5 gap-y-2 text-sm">
                <li>
                  <Link href="/docs/reference/commands" className={quietLink}>
                    Command reference
                  </Link>
                </li>
                <li>
                  <Link href="/docs/guides/migration" className={quietLink}>
                    Migrate an existing setup
                  </Link>
                </li>
              </ul>
            </SequenceItem>
          </div>
          <SequenceItem className="min-w-0">
            <StartPanel />
          </SequenceItem>
        </div>
      </Sequence>
    </section>
  );
}

export function Discovery() {
  return (
    <section aria-labelledby="discovery-heading" className={container}>
      <div className="border-t border-fd-border py-20 sm:py-28">
        <Reveal className="flex flex-col gap-6 md:flex-row md:items-end md:justify-between md:gap-12">
          <div className="max-w-2xl">
            <h2 id="discovery-heading" className={headline}>
              Agents find the skills each repo needs.
            </h2>
            <p className={lede}>
              Every project draws from the same{" "}
              <code className="font-mono text-[0.9em]">~/.kask/</code>. With the kask MCP server
              registered, your coding agent matches saved skills to the repo&apos;s dependencies,
              searches by keyword when none fit the task, and links only what the task needs, then
              uses it in the same reply.
            </p>
          </div>
          <Link href="/docs/guides/mcp-server" className={`${accentLink} shrink-0`}>
            MCP server guide
            <Arrow />
          </Link>
        </Reveal>
        <Reveal className="mt-10 sm:mt-14">
          <SkillDiscovery />
        </Reveal>
      </div>
    </section>
  );
}

export function Workflow() {
  return (
    <section aria-labelledby="workflow-heading" className={container}>
      <div className="border-t border-fd-border py-20 sm:py-28">
        <Reveal className="max-w-2xl">
          <h2 id="workflow-heading" className={headline}>
            What each command writes.
          </h2>
          <p className={lede}>
            Downloaded skills stay in <code className="font-mono text-[0.9em]">~/.kask/</code>.
            Projects link only what they activate, commit a lockfile, and never get folders for
            tools you don&apos;t use.
          </p>
        </Reveal>
        <Reveal className="mt-10 sm:mt-14">
          <VaultShowcase />
        </Reveal>
      </div>
    </section>
  );
}

export function Invariants() {
  return (
    <section aria-labelledby="invariants-heading" className={container}>
      <div className="grid gap-12 border-t border-fd-border py-20 sm:py-28 lg:grid-cols-[minmax(0,4fr)_minmax(0,7fr)] lg:gap-16">
        <Reveal className="lg:sticky lg:top-24 lg:self-start">
          <h2 id="invariants-heading" className={headline}>
            How kask keeps repos clean.
          </h2>
          <p className={lede}>
            Downloading a skill and enabling it in a project are separate steps, so global skills
            don&apos;t spill into every workspace.
          </p>
        </Reveal>

        <RevealList className="divide-y divide-fd-border">
          {invariants.map((item) => (
            <RevealListItem key={item.title} className="py-9 first:pt-0 last:pb-0">
              <h3 className="text-lg font-semibold tracking-[-0.015em] text-fd-foreground sm:text-xl">
                {item.title}
              </h3>
              <p className="mt-2.5 max-w-2xl text-[15px] leading-7 text-pretty text-fd-muted-foreground">
                <InlineCode text={item.body} />
              </p>
              {"tools" in item ? (
                <ul
                  aria-label="MCP tools"
                  className="mt-4 flex max-w-2xl flex-wrap gap-x-4 gap-y-1.5 font-mono text-[12.5px] text-fd-foreground"
                >
                  {item.tools.map((tool) => (
                    <li key={tool}>{tool}</li>
                  ))}
                </ul>
              ) : null}
              <Link href={item.href} className={`${accentLink} mt-5`}>
                {item.linkLabel}
                <Arrow />
              </Link>
            </RevealListItem>
          ))}
        </RevealList>
      </div>
    </section>
  );
}

export function Agents() {
  return (
    <section aria-labelledby="agents-heading" className={container}>
      <div className="border-t border-fd-border py-20 sm:py-28">
        <Reveal className="flex flex-col gap-6 md:flex-row md:items-end md:justify-between md:gap-12">
          <div className="max-w-2xl">
            <h2 id="agents-heading" className={headline}>
              Works with the agents you already use.
            </h2>
            <p className={lede}>
              Twenty-three coding agents read{" "}
              <code className="font-mono text-[0.9em]">.agents/skills/</code> directly. Four others
              use their own directory, which kask links only if that tool is installed or pinned.
            </p>
          </div>
          <Link href="/docs/guides/supported-agents" className={`${accentLink} shrink-0`}>
            Capability matrix
            <Arrow />
          </Link>
        </Reveal>

        <Reveal className="mt-12 grid gap-12 sm:mt-16 lg:grid-cols-[minmax(0,2fr)_minmax(0,1fr)] lg:gap-16">
          <div>
            <h3 className="text-sm text-fd-muted-foreground">
              <span className="font-medium text-fd-foreground">Universal</span>, reading{" "}
              <code className="font-mono text-[0.92em]">.agents/skills/</code> directly
            </h3>
            <ul className="mt-6 grid grid-cols-2 gap-x-6 gap-y-5 sm:grid-cols-3">
              {universalAgents.map((agent) => (
                <li
                  key={agent.id}
                  className="flex min-w-0 items-center gap-3 text-[15px] text-fd-foreground"
                >
                  <AgentIcon id={agent.id} size={20} />
                  <span className="truncate">{agent.shortName ?? agent.name}</span>
                </li>
              ))}
            </ul>
          </div>

          <div>
            <h3 className="text-sm text-fd-muted-foreground">
              <span className="font-medium text-fd-foreground">Adapter-linked</span>, only when
              detected or pinned
            </h3>
            <ul className="mt-6 grid gap-x-6 gap-y-5 sm:grid-cols-2 lg:grid-cols-1">
              {adapterAgents.map((agent) => (
                <li key={agent.id} className="flex min-w-0 items-center gap-3">
                  <AgentIcon id={agent.id} size={20} />
                  <span className="min-w-0">
                    <span className="block text-[15px] leading-5 text-fd-foreground">
                      {agent.name}
                    </span>
                    <code className="block font-mono text-xs leading-5 text-fd-muted-foreground">
                      {agent.projectDir}
                    </code>
                  </span>
                </li>
              ))}
            </ul>
          </div>
        </Reveal>
      </div>
    </section>
  );
}

export function Closing() {
  return (
    <section className={container}>
      <Reveal className="flex flex-col gap-8 border-t border-fd-border py-20 sm:py-28 lg:flex-row lg:items-end lg:justify-between">
        <div className="max-w-xl">
          <h2 className={headline}>Try it in one project.</h2>
          <p className={lede}>
            Save skills to <code className="font-mono text-[0.9em]">~/.kask/</code> and enable them
            in a single repo—your existing global skills stay untouched.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-3">
          <Link href="/docs" className={primaryButton}>
            Read the docs
            <Arrow />
          </Link>
          <Link href="/docs/installation" className={secondaryButton}>
            Installation
          </Link>
        </div>
      </Reveal>
    </section>
  );
}

export function Footer() {
  return (
    <footer className={container}>
      <div className="grid gap-10 border-t border-fd-border py-12 sm:grid-cols-2 lg:grid-cols-[minmax(0,2fr)_repeat(3,minmax(0,1fr))]">
        <div>
          <Link href="/" className="inline-flex items-center gap-2 font-semibold tracking-tight">
            <KaskMark className="size-5 text-brand" />
            kask
          </Link>
          <p className="mt-3 max-w-xs text-sm leading-6 text-fd-muted-foreground">
            Local-first package manager and MCP server for Agent Skills.
          </p>
        </div>

        {footerLinks.map((column) => (
          <nav key={column.title} aria-label={column.title}>
            <h2 className="text-sm font-medium text-fd-foreground">{column.title}</h2>
            <ul className="mt-3 space-y-2 text-sm">
              {column.links.map((link) =>
                link.href.startsWith("/docs") ? (
                  <li key={link.href}>
                    <Link href={link.href} className={quietLink}>
                      {link.label}
                    </Link>
                  </li>
                ) : (
                  <li key={link.href}>
                    <a href={link.href} className={`${quietLink} font-mono text-[13px]`}>
                      {link.label}
                    </a>
                  </li>
                ),
              )}
            </ul>
          </nav>
        ))}

        <nav aria-label="Project">
          <h2 className="text-sm font-medium text-fd-foreground">Project</h2>
          <ul className="mt-3 space-y-2 text-sm">
            <li>
              <a
                href="https://github.com/chocochu/kask"
                target="_blank"
                rel="noreferrer"
                className={quietLink}
              >
                GitHub
              </a>
            </li>
            <li className="text-fd-muted-foreground">MIT License</li>
          </ul>
        </nav>
      </div>
    </footer>
  );
}
