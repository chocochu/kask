"use client";

import { Tabs } from "@base-ui/react/tabs";
import { AnimatePresence, motion } from "motion/react";
import { useState } from "react";
import { AutoHeight } from "./auto-height";
import { showcaseSteps, type ShowcaseStep, type TreeRow } from "./showcase-data";

const kindIcons: Record<TreeRow["kind"], readonly string[]> = {
  dir: [
    "M20 20a2 2 0 0 0 2-2V8a2 2 0 0 0-2-2h-7.9a2 2 0 0 1-1.69-.9L9.6 3.9A2 2 0 0 0 7.93 3H4a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2Z",
  ],
  file: ["M15 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7Z", "M14 2v4a2 2 0 0 0 2 2h4"],
  link: ["m15 10 5 5-5 5", "M4 4v7a4 4 0 0 0 4 4h12"],
};

const changeMarks = { added: "+", updated: "~" } as const;

const changeLabels = { added: "added", updated: "changed" } as const;

export function VaultShowcase() {
  const [index, setIndex] = useState(0);
  const step = showcaseSteps[index] ?? showcaseSteps[0];
  const next = showcaseSteps[(index + 1) % showcaseSteps.length];

  if (!step || !next) {
    return null;
  }

  return (
    <Tabs.Root
      value={step.id}
      onValueChange={(value: string) =>
        setIndex(showcaseSteps.findIndex((item) => item.id === value))
      }
      className="overflow-hidden rounded-2xl border border-fd-border bg-fd-popover shadow-(--kask-shadow-raised)"
    >
      <Tabs.List
        aria-label="kask workflow"
        className="grid grid-cols-4 divide-x divide-fd-border border-b border-fd-border"
      >
        {showcaseSteps.map((item, itemIndex) => (
          <Tabs.Tab
            key={item.id}
            value={item.id}
            className="group relative flex cursor-pointer flex-col items-start gap-0.5 px-3 py-3 text-left transition-colors duration-200 hover:bg-fd-accent focus-visible:-outline-offset-2 sm:px-5 sm:py-4"
          >
            <span className="font-mono text-[11px] tabular-nums text-fd-muted-foreground transition-colors group-data-active:text-fd-primary">
              {String(itemIndex + 1).padStart(2, "0")}
            </span>
            <span className="text-[13px] font-medium text-fd-muted-foreground transition-colors group-hover:text-fd-foreground group-data-active:text-fd-foreground sm:text-sm">
              {item.label}
            </span>
            {item.id === step.id ? (
              <motion.span
                layoutId="showcase-step-indicator"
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
            onClick={() => setIndex((index + 1) % showcaseSteps.length)}
            className="group inline-flex h-9 shrink-0 cursor-pointer items-center gap-1.5 self-start rounded-lg border border-fd-border bg-fd-background px-3.5 text-sm font-medium text-fd-foreground transition-colors duration-200 hover:bg-fd-accent"
          >
            {index === showcaseSteps.length - 1 ? "Start over" : `Next: ${next.label}`}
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

        <div className="grid divide-y divide-fd-border border-t border-fd-border md:grid-cols-2 md:divide-x md:divide-y-0">
          <TreePane
            path="~/.kask/"
            caption="Vault, once per machine"
            rows={step.vault}
            note={step.vaultNote}
          />
          <TreePane
            path="~/code/web-app/"
            caption="Project, per repository"
            rows={step.project}
            note={step.projectNote}
          />
        </div>

        <div className="flex flex-wrap items-center gap-x-5 gap-y-1 border-t border-fd-border px-5 py-3 text-xs text-fd-muted-foreground sm:px-6">
          <span className="inline-flex items-center gap-1.5">
            <span className="font-mono text-fd-primary">+</span> added
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="font-mono text-fd-primary">~</span> changed
          </span>
          <span className="inline-flex items-center gap-1.5">
            <KindIcon kind="link" /> symlink
          </span>
        </div>
      </Tabs.Panel>
    </Tabs.Root>
  );
}

function StepSummary({ step }: { step: ShowcaseStep }) {
  return (
    <motion.div
      initial={{ opacity: 0, y: 6 }}
      animate={{ opacity: 1, y: 0 }}
      exit={{ opacity: 0, y: -6 }}
      transition={{ duration: 0.18 }}
      className="min-w-0 max-w-2xl"
    >
      <h3 className="text-base font-semibold tracking-tight text-fd-foreground">{step.title}</h3>
      <p className="mt-2 flex font-mono text-[12.5px] leading-6 text-fd-foreground sm:text-[13px]">
        <span className="w-[2ch] shrink-0 select-none text-fd-primary" aria-hidden="true">
          $
        </span>
        <code className="min-w-0 [overflow-wrap:anywhere]">{step.command}</code>
      </p>
      <p className="mt-2 text-pretty text-sm leading-6 text-fd-muted-foreground">{step.body}</p>
    </motion.div>
  );
}

function TreePane({
  path,
  caption,
  rows,
  note,
}: {
  path: string;
  caption: string;
  rows: TreeRow[];
  note?: string;
}) {
  return (
    <section aria-label={`${path} ${caption}`} className="min-w-0 px-2 pb-4 pt-4 sm:px-3">
      <header className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5 px-3 pb-2.5">
        <h4 className="font-mono text-[13px] font-medium text-fd-foreground">{path}</h4>
        <p className="text-xs text-fd-muted-foreground">{caption}</p>
      </header>
      <ul className="font-mono text-[12px] leading-5 sm:text-[12.5px]">
        <AnimatePresence initial={false}>
          {rows.map((row) => (
            <TreeItem key={row.id} row={row} />
          ))}
        </AnimatePresence>
      </ul>
      <AnimatePresence initial={false} mode="wait">
        {note ? (
          <motion.p
            key={note}
            initial={{ opacity: 0, height: 0 }}
            animate={{ opacity: 1, height: "auto" }}
            exit={{ opacity: 0, height: 0 }}
            transition={{ duration: 0.3 }}
            className="overflow-hidden px-3 text-pretty text-xs leading-5 text-fd-muted-foreground"
          >
            <span className="block pt-3">{note}</span>
          </motion.p>
        ) : null}
      </AnimatePresence>
    </section>
  );
}

function TreeItem({ row }: { row: TreeRow }) {
  return (
    <motion.li
      initial={{ height: 0, opacity: 0 }}
      animate={{ height: "auto", opacity: 1 }}
      exit={{ height: 0, opacity: 0 }}
      transition={{ duration: 0.35 }}
      className="overflow-hidden"
    >
      <div
        title={row.target ? `${row.name} → ${row.target}` : undefined}
        className={`flex items-center gap-2 rounded-md py-[3px] pe-3 ps-1.5 transition-colors duration-500 ${row.change ? "bg-fd-primary/8" : ""}`}
      >
        <span className="w-2.5 shrink-0 text-center text-fd-primary" aria-hidden="true">
          {row.change ? changeMarks[row.change] : ""}
        </span>
        <span className="shrink-0" style={{ width: `${row.depth * 1.125}rem` }} />
        <KindIcon kind={row.kind} />
        <span className="shrink-0 text-fd-foreground">{row.name}</span>
        {row.target ? (
          <span className="min-w-0 truncate text-fd-muted-foreground">→ {row.target}</span>
        ) : null}
        {row.note ? (
          <span className="ms-auto shrink-0 ps-3 font-sans text-[11.5px] text-fd-muted-foreground max-sm:hidden">
            {row.note}
          </span>
        ) : null}
        {row.change ? <span className="sr-only">({changeLabels[row.change]})</span> : null}
      </div>
    </motion.li>
  );
}

function KindIcon({ kind }: { kind: TreeRow["kind"] }) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      className={`size-3 shrink-0 ${kind === "link" ? "text-fd-primary" : "text-fd-muted-foreground"}`}
    >
      {kindIcons[kind].map((d) => (
        <path key={d} d={d} />
      ))}
    </svg>
  );
}
