"use client";

import { Tabs } from "@base-ui/react/tabs";
import { AnimatePresence, motion } from "motion/react";
import { useState, type ReactNode } from "react";
import { AutoHeight } from "./auto-height";
import {
  discoveryPrompt,
  discoveryReply,
  discoverySteps,
  type DiscoveryStep,
  type ResultField,
  type ToolCall,
} from "./discovery-data";
import { InlineCode } from "../inline-code";
import { TreePane } from "./vault-showcase";

const expand = {
  initial: { height: 0, opacity: 0 },
  animate: { height: "auto", opacity: 1 },
  exit: { height: 0, opacity: 0 },
  transition: { duration: 0.35 },
} as const;

export function SkillDiscovery() {
  const [index, setIndex] = useState(0);
  const step = discoverySteps[index] ?? discoverySteps[0];
  const next = discoverySteps[(index + 1) % discoverySteps.length];

  if (!step || !next) {
    return null;
  }

  const isLast = index === discoverySteps.length - 1;
  const visibleSteps = discoverySteps.slice(0, index + 1);
  const firstCallId = discoverySteps.find((item) => item.call)?.id;

  return (
    <Tabs.Root
      value={step.id}
      onValueChange={(value: string) =>
        setIndex(discoverySteps.findIndex((item) => item.id === value))
      }
      className="overflow-hidden rounded-2xl border border-fd-border bg-fd-popover shadow-(--kask-shadow-raised)"
    >
      <Tabs.List
        aria-label="How an agent activates a skill"
        className="grid grid-cols-4 divide-x divide-fd-border border-b border-fd-border"
      >
        {discoverySteps.map((item, itemIndex) => (
          <Tabs.Tab
            key={item.id}
            value={item.id}
            className="group relative flex cursor-pointer flex-col items-start gap-0.5 px-3 py-3 text-left transition-colors duration-200 hover:bg-fd-accent focus-visible:-outline-offset-2 sm:px-5 sm:py-4"
          >
            <span className="font-mono text-[11px] tabular-nums text-fd-muted-foreground transition-colors group-data-active:text-fd-primary">
              {itemIndex + 1}
            </span>
            <span className="text-[13px] font-medium text-fd-muted-foreground transition-colors group-hover:text-fd-foreground group-data-active:text-fd-foreground sm:text-sm">
              {item.label}
            </span>
            {item.id === step.id ? (
              <motion.span
                layoutId="discovery-step-indicator"
                transition={{ type: "spring", bounce: 0, duration: 0.5 }}
                className="absolute inset-x-0 -bottom-px h-0.5 bg-fd-primary"
              />
            ) : null}
          </Tabs.Tab>
        ))}
      </Tabs.List>

      <Tabs.Panel value={step.id} className="focus-visible:-outline-offset-2">
        <div className="flex flex-col gap-4 p-5 sm:flex-row sm:items-start sm:justify-between sm:gap-8 sm:p-6">
          <AutoHeight>
            <AnimatePresence mode="wait" initial={false}>
              <StepSummary key={step.id} step={step} />
            </AnimatePresence>
          </AutoHeight>
          <motion.button
            type="button"
            whileTap={{ scale: 0.97 }}
            onClick={() => setIndex((index + 1) % discoverySteps.length)}
            className="group inline-flex h-9 shrink-0 cursor-pointer items-center gap-1.5 self-start rounded-lg border border-fd-border bg-fd-background px-3.5 text-sm font-medium text-fd-foreground transition-colors duration-200 hover:bg-fd-accent"
          >
            {isLast ? "Start over" : `Next: ${next.label}`}
            <svg
              viewBox="0 0 16 16"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.6"
              strokeLinecap="round"
              strokeLinejoin="round"
              aria-hidden="true"
              className="size-3.5 text-fd-muted-foreground transition-transform duration-300 ease-out-quint group-hover:translate-x-0.5"
            >
              <path d="M3 8h10M9 4l4 4-4 4" />
            </svg>
          </motion.button>
        </div>

        <div className="grid divide-y divide-fd-border border-t border-fd-border lg:grid-cols-[minmax(0,7fr)_minmax(0,5fr)] lg:divide-x lg:divide-y-0">
          <section aria-label="Agent transcript" className="min-w-0 px-5 py-5 sm:px-6">
            <Turn speaker="You">
              <p className="text-[13.5px] leading-6 text-fd-foreground">{discoveryPrompt}</p>
              <p className="font-mono text-xs leading-5 text-fd-muted-foreground">
                in ~/code/web-app
              </p>
            </Turn>
            <ol>
              <AnimatePresence initial={false}>
                {visibleSteps.map((item) =>
                  item.call ? (
                    <CallEntry
                      key={item.id}
                      call={item.call}
                      speaker={item.id === firstCallId ? "Agent" : ""}
                      expanded={item.id === step.id}
                    />
                  ) : null,
                )}
                {isLast ? (
                  <motion.li key="reply" {...expand} className="overflow-hidden">
                    <Turn speaker="" className="pt-4">
                      <p className="text-[13.5px] leading-6 text-pretty text-fd-foreground">
                        <InlineCode text={discoveryReply} />
                      </p>
                    </Turn>
                  </motion.li>
                ) : null}
              </AnimatePresence>
            </ol>
          </section>
          <TreePane
            path="~/code/web-app/"
            caption="What the agent writes"
            rows={step.project}
            note={step.projectNote}
          />
        </div>

        <p className="border-t border-fd-border px-5 py-3 text-pretty text-xs leading-5 text-fd-muted-foreground sm:px-6">
          <InlineCode text="Agents can only change projects inside folders you allow with `--allow-root`. When no dependency matches the task, they search by keyword with `vault_search`." />
        </p>
      </Tabs.Panel>
    </Tabs.Root>
  );
}

function StepSummary({ step }: { step: DiscoveryStep }) {
  return (
    <motion.div
      initial={{ opacity: 0, y: 6 }}
      animate={{ opacity: 1, y: 0 }}
      exit={{ opacity: 0, y: -6 }}
      transition={{ duration: 0.18 }}
      className="min-w-0 max-w-2xl"
    >
      <h3 className="text-base font-semibold tracking-tight text-fd-foreground">{step.title}</h3>
      <p className="mt-2 text-pretty text-sm leading-6 text-fd-muted-foreground">
        <InlineCode text={step.body} />
      </p>
    </motion.div>
  );
}

function Turn({
  speaker,
  children,
  className = "",
}: {
  speaker: string;
  children: ReactNode;
  className?: string;
}) {
  return (
    <div className={`grid grid-cols-[3.25rem_minmax(0,1fr)] gap-x-2 ${className}`.trim()}>
      <span className="text-xs font-medium leading-6 text-fd-muted-foreground">{speaker}</span>
      <div className="min-w-0">{children}</div>
    </div>
  );
}

function CallEntry({
  call,
  speaker,
  expanded,
}: {
  call: ToolCall;
  speaker: string;
  expanded: boolean;
}) {
  return (
    <motion.li {...expand} className="overflow-hidden">
      <Turn speaker={speaker} className="pt-4">
        <p className="text-[13.5px] leading-6 text-pretty text-fd-foreground">{call.intro}</p>
        <div
          className={`mt-2 border-s-2 ps-3.5 font-mono text-[12px] leading-5 transition-colors duration-300 ${expanded ? "border-fd-primary" : "border-fd-border"}`}
        >
          <p className="flex flex-wrap items-baseline gap-x-3">
            <span className="font-medium text-fd-foreground">{call.tool}</span>
            <AnimatePresence initial={false}>
              {expanded ? null : (
                <motion.span
                  key="summary"
                  initial={{ opacity: 0 }}
                  animate={{ opacity: 1 }}
                  exit={{ opacity: 0 }}
                  transition={{ duration: 0.2 }}
                  className="font-sans text-xs text-fd-muted-foreground"
                >
                  {call.summary}
                </motion.span>
              )}
            </AnimatePresence>
          </p>
          <AnimatePresence initial={false}>
            {expanded ? (
              <motion.div key="detail" {...expand} className="overflow-hidden">
                <pre className="whitespace-pre-wrap text-fd-muted-foreground [overflow-wrap:anywhere]">
                  {call.args}
                </pre>
                <p className="mt-3 font-sans text-xs text-fd-muted-foreground">Response</p>
                <dl className="mt-1.5 space-y-2 pb-0.5">
                  {call.result.map((field) => (
                    <Field key={field.key} field={field} />
                  ))}
                </dl>
              </motion.div>
            ) : null}
          </AnimatePresence>
        </div>
      </Turn>
    </motion.li>
  );
}

function Field({ field }: { field: ResultField }) {
  return (
    <div>
      <dt className="text-fd-muted-foreground [overflow-wrap:anywhere]">{field.key}</dt>
      <dd>
        <ul className="mt-0.5">
          {field.rows.map((row) => (
            <li
              key={row.value}
              className={`-mx-2 flex flex-wrap items-baseline gap-x-3 rounded-md px-2 py-0.5 ${row.picked ? "bg-fd-primary/8" : ""}`}
            >
              {row.score === undefined ? null : (
                <span className="w-[3ch] shrink-0 text-end tabular-nums text-fd-muted-foreground">
                  {row.score}
                </span>
              )}
              <span className="min-w-0 text-fd-foreground [overflow-wrap:anywhere]">
                {row.value}
              </span>
              {row.detail ? <span className="text-fd-muted-foreground">{row.detail}</span> : null}
              {row.picked ? <span className="sr-only">(chosen by the agent)</span> : null}
            </li>
          ))}
        </ul>
      </dd>
    </div>
  );
}
