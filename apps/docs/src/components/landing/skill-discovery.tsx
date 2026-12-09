"use client";

import { Tabs } from "@base-ui/react/tabs";
import { motion, useInView, useReducedMotion } from "motion/react";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { Bubble, BubbleContent } from "@/components/ui/bubble";
import {
  CodeBlock,
  CodeBlockContent,
  CodeBlockHeader,
  CodeBlockTitle,
} from "@/components/ui/code-block";
import { Message, MessageContent } from "@/components/ui/message";
import {
  Trace,
  TraceCollapsible,
  TraceCollapsibleContent,
  TraceCollapsibleTrigger,
  TraceIcon,
  TraceLine,
  TraceTitle,
} from "@/components/ui/trace";
import { cn } from "@/lib/utils";
import { KaskMark } from "../brand";
import { InlineCode } from "../inline-code";
import {
  discoveryProjects,
  linkedSkills,
  shelfSize,
  skillRepo,
  type Candidate,
  type DiscoveryProject,
  type ToolPart,
  type TranscriptPart,
} from "./discovery-data";

type PartState = "pending" | "running" | "done";

type Segment =
  | { kind: "tools"; start: number; calls: ToolPart[] }
  | { kind: "text"; start: number; text: string };

const indicatorTransition = { type: "spring", bounce: 0, duration: 0.45 } as const;

const pacing = {
  start: 600,
  text: 450,
  tool: { project_suggest: 1100, vault_search: 900, vault_inspect: 700, project_use: 1000 },
} as const;

const fade = "transition-[opacity,visibility] duration-300";

const hidden = "invisible opacity-0";

const icons = {
  tool: [
    "M14.7 6.3a1 1 0 0 0 0 1.4l1.6 1.6a1 1 0 0 0 1.4 0l3.77-3.77a6 6 0 0 1-7.94 7.94l-6.91 6.91a2.12 2.12 0 0 1-3-3l6.91-6.91a6 6 0 0 1 7.94-7.94l-3.76 3.76z",
  ],
  replay: ["M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8", "M3 3v5h5"],
  file: [
    "M15 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7Z",
    "M14 2v4a2 2 0 0 0 2 2h4",
    "M16 13H8",
    "M16 17H8",
  ],
  folder: [
    "M20 20a2 2 0 0 0 2-2V8a2 2 0 0 0-2-2h-7.9a2 2 0 0 1-1.69-.9L9.6 3.9A2 2 0 0 0 7.93 3H4a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2Z",
  ],
  link: ["m15 10 5 5-5 5", "M4 4v7a4 4 0 0 0 4 4h12"],
  check: ["M20 6 9 17l-5-5"],
} as const;

function durationOf(part: TranscriptPart) {
  return part.kind === "tool" ? pacing.tool[part.tool] : pacing.text;
}

function toSegments(parts: TranscriptPart[]) {
  const segments: Segment[] = [];

  parts.forEach((part, index) => {
    const last = segments.at(-1);

    if (part.kind === "text") {
      segments.push({ kind: "text", start: index, text: part.text });
    } else if (last?.kind === "tools") {
      last.calls.push(part);
    } else {
      segments.push({ kind: "tools", start: index, calls: [part] });
    }
  });

  return segments;
}

export function SkillDiscovery() {
  const [projectId, setProjectId] = useState(discoveryProjects[0]?.id);
  const [progress, setProgress] = useState(0);
  const [interacted, setInteracted] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const inView = useInView(rootRef, { once: true, amount: "some" });
  const reduceMotion = useReducedMotion();
  const project = discoveryProjects.find((item) => item.id === projectId) ?? discoveryProjects[0];
  const total = project?.parts.length ?? 0;
  const active = inView || interacted;

  useEffect(() => {
    const part = project?.parts[progress];

    if (!active || !part) {
      return;
    }

    if (reduceMotion) {
      setProgress(total);

      return;
    }

    const delay = durationOf(part) + (progress === 0 ? pacing.start : 0);
    const timer = setTimeout(() => setProgress(progress + 1), delay);

    return () => clearTimeout(timer);
  }, [active, progress, project, reduceMotion, total]);

  if (!project) {
    return null;
  }

  const restart = (id = project.id) => {
    const next = discoveryProjects.find((item) => item.id === id) ?? project;

    setProjectId(next.id);
    setProgress(reduceMotion ? next.parts.length : 0);
    setInteracted(true);
  };

  const stateOf = (index: number): PartState => {
    if (index < progress) {
      return "done";
    }

    return index === progress && active && !reduceMotion && project.parts[index]?.kind === "tool"
      ? "running"
      : "pending";
  };

  return (
    <div ref={rootRef}>
      <Tabs.Root
        value={project.id}
        onValueChange={(value: string) => restart(value)}
        className="overflow-hidden rounded-2xl border border-fd-border bg-fd-popover shadow-(--kask-shadow-raised)"
      >
        <div className="flex items-center justify-between gap-3 border-b border-fd-border pe-2 ps-1.5">
          <Tabs.List aria-label="Project the agent is working in" className="flex min-w-0">
            {discoveryProjects.map((item) => (
              <Tabs.Tab
                key={item.id}
                value={item.id}
                className="relative h-11 cursor-pointer px-3 font-mono text-[13px] font-medium text-fd-muted-foreground transition-colors duration-200 hover:text-fd-foreground focus-visible:-outline-offset-2 data-active:text-fd-foreground"
              >
                {item.name}
                {item.id === project.id ? (
                  <motion.span
                    layoutId="discovery-project-indicator"
                    transition={indicatorTransition}
                    className="absolute inset-x-3 -bottom-px h-0.5 rounded-full bg-fd-primary"
                  />
                ) : null}
              </Tabs.Tab>
            ))}
          </Tabs.List>
          <button
            type="button"
            onClick={() => restart()}
            className="inline-flex h-8 shrink-0 cursor-pointer items-center gap-1.5 rounded-md px-2 text-xs font-medium text-fd-muted-foreground transition-colors duration-200 hover:bg-fd-accent hover:text-fd-foreground"
          >
            <Icon paths={icons.replay} className="size-3.5" />
            <span className="max-sm:sr-only">Replay</span>
          </button>
        </div>

        {discoveryProjects.map((item) => (
          <Tabs.Panel
            key={item.id}
            value={item.id}
            keepMounted
            className="grid focus-visible:-outline-offset-2 data-[hidden]:hidden lg:grid-cols-[minmax(0,7fr)_minmax(0,5fr)]"
          >
            {item.id === project.id ? (
              <>
                <div className="flex min-w-0 flex-col gap-6 p-5 sm:p-6">
                  <Message align="end">
                    <MessageContent>
                      <Bubble
                        align="end"
                        variant="muted"
                        className="max-w-[88%] *:data-[slot=bubble-content]:bg-fd-accent"
                      >
                        <BubbleContent className="rounded-2xl px-3.5 py-2 text-[14.5px] leading-6 text-fd-foreground">
                          {project.task}
                        </BubbleContent>
                      </Bubble>
                    </MessageContent>
                  </Message>

                  <Message>
                    <MessageContent className="gap-4">
                      {toSegments(project.parts).map((segment) =>
                        segment.kind === "tools" ? (
                          <Trace key={`${project.id}:${segment.start}`}>
                            {segment.calls.map((call, offset) => (
                              <ToolCall
                                key={`${project.id}:${segment.start + offset}`}
                                call={call}
                                state={stateOf(segment.start + offset)}
                              />
                            ))}
                          </Trace>
                        ) : (
                          <p
                            key={`${project.id}:${segment.start}`}
                            className={cn(
                              "text-[14.5px] leading-6 text-pretty",
                              segment.start === total - 1
                                ? "text-fd-foreground"
                                : "text-fd-muted-foreground",
                              fade,
                              stateOf(segment.start) !== "done" && hidden,
                            )}
                          >
                            <InlineCode text={segment.text} />
                          </p>
                        ),
                      )}
                    </MessageContent>
                  </Message>
                </div>

                <RepoState project={project} progress={progress} />
              </>
            ) : null}
          </Tabs.Panel>
        ))}
      </Tabs.Root>

      <p className="mt-4 text-xs leading-5 text-pretty text-fd-muted-foreground">
        <InlineCode text="Project tools only work inside folders you pass to `--allow-root`." />
      </p>
    </div>
  );
}

function ToolCall({ call, state }: { call: ToolPart; state: PartState }) {
  const label = (
    <>
      <TraceIcon>
        <Icon paths={icons.tool} />
      </TraceIcon>
      <TraceTitle className="whitespace-normal [overflow-wrap:anywhere]">
        <span className="sr-only">{state === "running" ? "Running " : "Called "}</span>
        <span className="font-mono text-[12.5px] text-fd-foreground">{call.tool}</span>{" "}
        {call.summary}
      </TraceTitle>
    </>
  );

  if (state !== "done") {
    return (
      <TraceLine
        status={state === "running" ? "running" : undefined}
        className={cn(fade, state === "pending" && hidden)}
      >
        {label}
      </TraceLine>
    );
  }

  return (
    <TraceCollapsible>
      <TraceCollapsibleTrigger>
        <TraceLine>{label}</TraceLine>
      </TraceCollapsibleTrigger>
      <TraceCollapsibleContent className="space-y-2">
        <Payload title="Input" code={call.input} />
        <Payload title="Output" code={call.output} />
      </TraceCollapsibleContent>
    </TraceCollapsible>
  );
}

function Payload({ title, code }: { title: string; code: string }) {
  return (
    <CodeBlock size="sm">
      <CodeBlockHeader>
        <CodeBlockTitle>{title}</CodeBlockTitle>
      </CodeBlockHeader>
      <CodeBlockContent wrap className="max-h-72 text-[11.5px]">
        {code}
      </CodeBlockContent>
    </CodeBlock>
  );
}

function RepoState({ project, progress }: { project: DiscoveryProject; progress: number }) {
  const finished = (tool: ToolPart["tool"]) => {
    const idx = project.parts.findIndex((part) => part.kind === "tool" && part.tool === tool);

    return idx !== -1 && progress > idx;
  };
  const scanned = finished("project_suggest");
  const linked = finished("project_use");
  const matched = new Set(project.candidates.flatMap((candidate) => candidate.signals ?? []));
  const linkedNames = linkedSkills(project);

  return (
    <div className="min-w-0 border-t border-fd-border bg-fd-card/70 p-5 sm:p-6 lg:border-s lg:border-t-0">
      <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
        <p className="font-mono text-[13px] font-medium text-fd-foreground">{project.dir}</p>
        <p className="text-xs text-fd-muted-foreground">{project.stack}</p>
      </div>

      <ol className="mt-6 space-y-7">
        <Stage
          icon={<Icon paths={icons.file} />}
          title={project.manifest}
          meta={`${project.signals.length} signals`}
        >
          <ul
            aria-label={`Signals in ${project.manifest}`}
            className={cn(
              "flex flex-wrap gap-x-2.5 gap-y-1 font-mono text-xs leading-5 text-fd-muted-foreground transition-opacity duration-500",
              !scanned && "opacity-40",
            )}
          >
            {project.signals.map((signal) =>
              matched.has(signal) && scanned ? (
                <li key={signal}>
                  <Matched>{signal}</Matched>
                  <span className="sr-only"> (matched a saved skill)</span>
                </li>
              ) : (
                <li key={signal}>{signal}</li>
              ),
            )}
          </ul>
        </Stage>

        <Stage
          icon={<KaskMark className="size-4" />}
          title="~/.kask/"
          meta={`${shelfSize} saved skills, ${project.candidates.length} matched`}
        >
          <ul className="space-y-2">
            {project.candidates.map((candidate) => (
              <CandidateRow
                key={`${project.id}:${candidate.skill}`}
                candidate={candidate}
                found={finished(candidate.query ? "vault_search" : "project_suggest")}
              />
            ))}
          </ul>
        </Stage>

        <Stage
          icon={<Icon paths={icons.folder} />}
          title=".agents/skills/"
          meta="in this repo"
          accent
        >
          <div className="grid">
            <p
              className={cn(
                "flex items-center rounded-lg border border-dashed border-fd-border px-3 text-xs text-fd-muted-foreground [grid-area:1/1]",
                fade,
                linked && hidden,
              )}
            >
              Nothing linked yet
            </p>
            <ul
              aria-label="Linked into this project"
              className={cn(
                "divide-y divide-fd-primary/15 rounded-lg bg-fd-primary/8 ring-1 ring-fd-primary/30 ring-inset [grid-area:1/1]",
                fade,
                !linked && hidden,
              )}
            >
              {linkedNames.map((name) => (
                <li
                  key={`${project.id}:${name}`}
                  className="flex flex-wrap items-center gap-x-2 gap-y-0.5 px-3 py-2.5"
                >
                  <Icon paths={icons.link} className="size-3.5 text-fd-primary" />
                  <span className="font-mono text-[13px] font-medium text-fd-foreground">
                    {name}
                  </span>
                  <span className="ms-auto text-xs text-fd-muted-foreground">
                    {skillRepo(name)}
                  </span>
                </li>
              ))}
            </ul>
          </div>
          <p className="mt-3 text-xs leading-5 text-fd-muted-foreground">
            <InlineCode
              text={`The other ${shelfSize - linkedNames.length} saved skills stay in \`~/.kask/\`, unlinked.`}
            />
          </p>
        </Stage>
      </ol>
    </div>
  );
}

function Stage({
  icon,
  title,
  meta,
  accent = false,
  children,
}: {
  icon: ReactNode;
  title: string;
  meta: string;
  accent?: boolean;
  children: ReactNode;
}) {
  return (
    <li className="relative ps-8 before:absolute before:start-2.5 before:top-6 before:-bottom-6 before:w-px before:bg-fd-border last:before:hidden">
      <span
        className={cn(
          "absolute start-0 top-0 flex size-5 items-center justify-center",
          accent ? "text-fd-primary" : "text-fd-muted-foreground",
        )}
      >
        {icon}
      </span>
      <h3 className="flex flex-wrap items-baseline gap-x-2 leading-5">
        <span className="font-mono text-[13px] font-medium text-fd-foreground">{title}</span>
        <span className="text-xs text-fd-muted-foreground">{meta}</span>
      </h3>
      <div className="mt-3">{children}</div>
    </li>
  );
}

function CandidateRow({ candidate, found }: { candidate: Candidate; found: boolean }) {
  const picked = !candidate.skipped;

  return (
    <li
      className={cn(
        "flex flex-wrap items-baseline justify-between gap-x-4 gap-y-0.5",
        fade,
        !found && hidden,
      )}
    >
      <span
        className={cn(
          "flex items-center gap-2 font-mono text-[13px]",
          picked ? "font-medium text-fd-foreground" : "text-fd-muted-foreground",
        )}
      >
        <span className="flex size-3.5 shrink-0 items-center justify-center">
          {picked ? <Icon paths={icons.check} className="size-3.5 text-fd-primary" /> : null}
        </span>
        {candidate.skill}
      </span>
      <span className="ps-5.5 text-xs text-fd-muted-foreground sm:ps-0">
        {candidate.skipped ? (
          <>
            <span className="sr-only">Skipped: </span>
            {candidate.skipped}
          </>
        ) : candidate.query ? (
          <>
            Found by <span className="font-mono">vault_search</span> &ldquo;{candidate.query}&rdquo;
          </>
        ) : (
          <>
            Matched{" "}
            {candidate.signals?.map((signal, index) => (
              <span key={signal}>
                {index > 0 ? ", " : ""}
                <Matched>{signal}</Matched>
              </span>
            ))}
          </>
        )}
      </span>
    </li>
  );
}

function Matched({ children }: { children: ReactNode }) {
  return (
    <span className="font-mono text-fd-foreground underline decoration-fd-primary/60 decoration-[1.5px] underline-offset-[3px]">
      {children}
    </span>
  );
}

function Icon({ paths, className }: { paths: readonly string[]; className?: string }) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      className={cn("size-4 shrink-0", className)}
    >
      {paths.map((d) => (
        <path key={d} d={d} />
      ))}
    </svg>
  );
}
