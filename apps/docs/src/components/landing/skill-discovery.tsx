"use client";

import { Tabs } from "@base-ui/react/tabs";
import { AnimatePresence, motion } from "motion/react";
import { useState, type ReactNode } from "react";
import { AutoHeight } from "./auto-height";
import {
  discoveryProjects,
  shelf,
  shelfSize,
  type DiscoveryProject,
  type TraceCall,
} from "./discovery-data";
import { InlineCode } from "../inline-code";

const indicatorTransition = { type: "spring", bounce: 0, duration: 0.45 } as const;

const tileStagger = 0.03;

const shelfOrder = new Map(
  shelf.flatMap((group) => group.skills).map((name, index) => [name, index]),
);

const tileStyles = {
  idle: "border-transparent bg-fd-accent",
  candidate: "border-fd-border bg-elevated shadow-(--kask-shadow-soft)",
  linked:
    "border-fd-primary/45 bg-[color-mix(in_oklab,var(--color-fd-primary)_9%,var(--color-elevated))] shadow-(--kask-shadow-soft)",
} as const;

export function SkillDiscovery() {
  const [projectId, setProjectId] = useState(discoveryProjects[0]?.id);
  const project = discoveryProjects.find((item) => item.id === projectId) ?? discoveryProjects[0];

  if (!project) {
    return null;
  }

  return (
    <Tabs.Root value={project.id} onValueChange={(value: string) => setProjectId(value)}>
      <Tabs.List
        aria-label="Project the agent is working in"
        className="grid grid-cols-3 gap-1 rounded-xl bg-fd-accent p-1 sm:inline-grid"
      >
        {discoveryProjects.map((item) => (
          <Tabs.Tab
            key={item.id}
            value={item.id}
            className="group relative min-w-0 cursor-pointer rounded-lg px-2.5 py-2 text-start sm:min-w-36 sm:px-4"
          >
            {item.id === project.id ? (
              <motion.span
                layoutId="discovery-project-indicator"
                transition={indicatorTransition}
                className="absolute inset-0 rounded-lg bg-elevated shadow-(--kask-shadow-soft)"
              />
            ) : null}
            <span className="relative block truncate font-mono text-[13px] font-medium text-fd-muted-foreground transition-colors duration-200 group-hover:text-fd-foreground group-data-active:text-fd-foreground">
              {item.name}
            </span>
            <span className="relative mt-0.5 block text-xs leading-4 text-fd-muted-foreground">
              {item.stack}
            </span>
          </Tabs.Tab>
        ))}
      </Tabs.List>

      <Tabs.Panel
        value={project.id}
        className="mt-8 grid gap-10 focus-visible:outline-offset-8 sm:mt-10 lg:grid-cols-[minmax(0,5fr)_minmax(0,7fr)] lg:grid-rows-[auto_1fr] lg:gap-x-14 lg:gap-y-8"
      >
        <div className="min-w-0 lg:col-start-1 lg:row-start-1">
          <p className="text-xs font-medium text-fd-muted-foreground">
            You, in{" "}
            <Swap id={project.dir} className="inline-block font-mono">
              {project.dir}
            </Swap>
          </p>
          <AutoHeight>
            <Swap id={project.task} className="block pt-2">
              <span className="block text-lg/7 font-medium tracking-[-0.012em] text-pretty text-fd-foreground">
                {project.task}
              </span>
            </Swap>
          </AutoHeight>
        </div>

        <Shelf project={project} />

        <div className="min-w-0 lg:col-start-1 lg:row-start-2">
          <p className="text-xs font-medium text-fd-muted-foreground">Agent</p>
          <AutoHeight>
            <AnimatePresence mode="wait" initial={false}>
              <motion.div
                key={project.id}
                initial={{ opacity: 0, y: 6 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -6 }}
                transition={{ duration: 0.18 }}
              >
                <ol
                  aria-label="MCP tool calls"
                  className="mt-3 space-y-4 border-s border-fd-border"
                >
                  {project.calls.map((call) => (
                    <Call key={call.args} call={call} project={project} />
                  ))}
                </ol>
                <p className="mt-5 text-[14.5px] leading-6 text-pretty text-fd-foreground">
                  <InlineCode text={project.reply} />
                </p>
              </motion.div>
            </AnimatePresence>
          </AutoHeight>
          <p className="mt-8 border-t border-fd-border pt-4 text-xs leading-5 text-pretty text-fd-muted-foreground">
            <InlineCode text="Project tools only work inside folders you pass to `--allow-root`." />
          </p>
        </div>
      </Tabs.Panel>
    </Tabs.Root>
  );
}

function Call({ call, project }: { call: TraceCall; project: DiscoveryProject }) {
  const matched = new Set(Object.values(project.matches).flatMap((match) => match.signals));

  return (
    <li className="ps-4">
      <p className="font-mono text-[12.5px] leading-5 [overflow-wrap:anywhere]">
        <span className="font-medium text-fd-foreground">{call.tool}</span>{" "}
        <span className="text-fd-muted-foreground">{call.args}</span>
      </p>
      {call.signals ? (
        <div className="mt-2">
          <p className="text-xs text-fd-muted-foreground">
            Signals from <InlineCode text={`\`${project.manifest}\``} />
          </p>
          <ul className="mt-1 flex flex-wrap gap-x-2.5 gap-y-0.5 font-mono text-xs leading-5">
            {call.signals.map((signal) =>
              matched.has(signal) ? (
                <li key={signal} className="text-fd-foreground">
                  <Matched>{signal}</Matched>
                  <span className="sr-only"> (matched a saved skill)</span>
                </li>
              ) : (
                <li key={signal} className="text-fd-muted-foreground">
                  {signal}
                </li>
              ),
            )}
          </ul>
        </div>
      ) : null}
      <p className="mt-1 text-[13.5px] leading-6 text-pretty text-fd-muted-foreground">
        <InlineCode text={call.result} />
      </p>
    </li>
  );
}

function Shelf({ project }: { project: DiscoveryProject }) {
  return (
    <section
      aria-labelledby="discovery-shelf-heading"
      className="min-w-0 self-start overflow-hidden rounded-2xl border border-fd-border bg-fd-popover shadow-(--kask-shadow-raised) lg:col-start-2 lg:row-span-2 lg:row-start-1"
    >
      <header className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 px-5 pt-5 sm:px-6">
        <h3
          id="discovery-shelf-heading"
          className="font-mono text-[13px] font-medium text-fd-foreground"
        >
          ~/.kask/
        </h3>
        <p className="text-xs text-fd-muted-foreground">
          {shelfSize} saved skills, shared by every project
        </p>
      </header>

      <div className="space-y-5 px-5 pb-6 pt-4 sm:px-6">
        {shelf.map((group) => (
          <div key={group.repo}>
            <h4 className="font-mono text-xs text-fd-muted-foreground">{group.repo}</h4>
            <ul className="mt-2 grid gap-2 sm:grid-cols-2">
              {group.skills.map((name) => (
                <SkillTile key={name} name={name} project={project} />
              ))}
            </ul>
          </div>
        ))}
      </div>

      <footer className="border-t border-fd-border px-5 py-4 sm:px-6">
        <p className="font-mono text-[12.5px] text-fd-foreground [overflow-wrap:anywhere]">
          <Swap id={project.dir}>{project.dir}</Swap>/.agents/skills/
        </p>
        <ul
          aria-label="Linked skills"
          className="relative mt-2 flex min-h-5 flex-wrap gap-x-5 gap-y-1"
        >
          <AnimatePresence mode="popLayout" initial={false}>
            {project.linked.map((name, index) => (
              <motion.li
                key={`${project.id}:${name}`}
                layout
                initial={{ opacity: 0, y: 4 }}
                animate={{
                  opacity: 1,
                  y: 0,
                  transition: { duration: 0.25, delay: 0.2 + index * 0.06 },
                }}
                exit={{ opacity: 0, transition: { duration: 0.12 } }}
                className="flex items-center gap-1.5 font-mono text-[12.5px] leading-5 text-fd-foreground"
              >
                <LinkIcon />
                {name}
              </motion.li>
            ))}
          </AnimatePresence>
        </ul>
      </footer>
    </section>
  );
}

function SkillTile({ name, project }: { name: string; project: DiscoveryProject }) {
  const match = project.matches[name];
  const found = project.search?.skill === name ? project.search : undefined;
  const linked = project.linked.includes(name);
  const delay = (shelfOrder.get(name) ?? 0) * tileStagger;
  const state = linked ? "linked" : match || found ? "candidate" : "idle";

  return (
    <li
      style={{ transitionDelay: `${Math.round(delay * 1000)}ms` }}
      className={`rounded-lg border px-3 py-2.5 transition-[background-color,border-color,box-shadow] duration-300 ${tileStyles[state]}`}
    >
      <div className="flex items-center gap-2">
        <span className="flex w-3 shrink-0 justify-center">
          <AnimatePresence initial={false}>
            {linked ? (
              <motion.span
                key="linked"
                initial={{ opacity: 0, scale: 0.6 }}
                animate={{ opacity: 1, scale: 1, transition: { duration: 0.25, delay } }}
                exit={{ opacity: 0, scale: 0.6, transition: { duration: 0.12 } }}
                className="flex"
              >
                <LinkIcon />
              </motion.span>
            ) : null}
          </AnimatePresence>
        </span>
        <span
          style={{ transitionDelay: `${Math.round(delay * 1000)}ms` }}
          className={`min-w-0 truncate font-mono text-[12.5px] leading-5 transition-colors duration-300 ${state === "idle" ? "text-fd-muted-foreground" : "text-fd-foreground"}`}
        >
          {name}
        </span>
        <span className="ms-auto shrink-0 font-mono text-xs tabular-nums text-fd-muted-foreground">
          <Swap id={match ? String(match.score) : ""} delay={delay}>
            {match ? (
              <>
                <span className="sr-only">score </span>
                {match.score}
              </>
            ) : null}
          </Swap>
        </span>
      </div>
      <p className="mt-0.5 h-4 ps-5 font-mono text-[11.5px] leading-4 text-fd-muted-foreground">
        <Swap id={match ? match.signals.join() : (found?.query ?? "")} delay={delay}>
          {match ? (
            <>
              <span className="sr-only">matched </span>
              {match.signals.map((signal, index) => (
                <span key={signal}>
                  {index > 0 ? ", " : ""}
                  <Matched>{signal}</Matched>
                </span>
              ))}
            </>
          ) : found ? (
            <>
              <span className="sr-only">found with </span>
              vault_search &quot;{found.query}&quot;
            </>
          ) : null}
        </Swap>
      </p>
      <span className="sr-only">
        {linked ? "Linked into this project." : match || found ? "Not linked." : "No match."}
      </span>
    </li>
  );
}

function Swap({
  id,
  delay = 0,
  className = "inline-block",
  children,
}: {
  id: string;
  delay?: number;
  className?: string;
  children: ReactNode;
}) {
  return (
    <AnimatePresence mode="wait" initial={false}>
      <motion.span
        key={id}
        initial={{ opacity: 0, y: 3 }}
        animate={{ opacity: 1, y: 0, transition: { duration: 0.2, delay } }}
        exit={{ opacity: 0, y: -3, transition: { duration: 0.12 } }}
        className={className}
      >
        {children}
      </motion.span>
    </AnimatePresence>
  );
}

function Matched({ children }: { children: ReactNode }) {
  return (
    <span className="underline decoration-fd-primary/60 decoration-[1.5px] underline-offset-[3px]">
      {children}
    </span>
  );
}

function LinkIcon() {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      className="size-3 shrink-0 text-fd-primary"
    >
      <path d="m15 10 5 5-5 5" />
      <path d="M4 4v7a4 4 0 0 0 4 4h12" />
    </svg>
  );
}
