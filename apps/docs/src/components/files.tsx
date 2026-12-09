"use client";

import { Collapsible } from "@base-ui/react/collapsible";
import type { ReactNode } from "react";

const icons = {
  dir: [
    "M20 20a2 2 0 0 0 2-2V8a2 2 0 0 0-2-2h-7.9a2 2 0 0 1-1.69-.9L9.6 3.9A2 2 0 0 0 7.93 3H4a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2Z",
  ],
  open: [
    "m6 14 1.5-2.9A2 2 0 0 1 9.24 10H20a2 2 0 0 1 1.94 2.5l-1.54 6a2 2 0 0 1-1.95 1.5H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h3.9a2 2 0 0 1 1.69.9l.81 1.2a2 2 0 0 0 1.67.9H18a2 2 0 0 1 2 2v2",
  ],
  file: ["M15 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7Z", "M14 2v4a2 2 0 0 0 2 2h4"],
  link: ["m15 10 5 5-5 5", "M4 4v7a4 4 0 0 0 4 4h12"],
} as const;

const row = "flex w-full items-center gap-2 rounded-md px-2 py-1 text-start";

interface EntryProps {
  name: string;
  target?: string;
  note?: string;
}

interface FolderProps extends Omit<EntryProps, "target"> {
  defaultOpen?: boolean;
  children: ReactNode;
}

export function Files({ children }: { children: ReactNode }) {
  return (
    <div className="not-prose my-6 overflow-x-auto rounded-xl border border-fd-border bg-fd-card p-1.5 font-mono text-[12.5px] leading-5">
      {children}
    </div>
  );
}

export function File({ name, target, note }: EntryProps) {
  const kind = target ? "link" : name.endsWith("/") ? "dir" : "file";

  return (
    <div className={row}>
      <TreeIcon kind={kind} className={target ? "text-fd-primary" : "text-fd-muted-foreground"} />
      <EntryLabel name={name} target={target} note={note} />
    </div>
  );
}

export function Folder({ name, note, defaultOpen = false, children }: FolderProps) {
  return (
    <Collapsible.Root defaultOpen={defaultOpen}>
      <Collapsible.Trigger
        className={`group ${row} cursor-pointer transition-colors duration-150 hover:bg-fd-accent`}
      >
        <TreeIcon kind="dir" className="text-fd-muted-foreground group-data-panel-open:hidden" />
        <TreeIcon
          kind="open"
          className="hidden text-fd-muted-foreground group-data-panel-open:block"
        />
        <EntryLabel name={name} note={note} />
      </Collapsible.Trigger>
      <Collapsible.Panel className="h-(--collapsible-panel-height) overflow-hidden transition-[height] duration-200 ease-out-quint data-ending-style:h-0 data-starting-style:h-0 motion-reduce:transition-none">
        <div className="ms-[0.9rem] flex flex-col border-s border-fd-border ps-1.5">{children}</div>
      </Collapsible.Panel>
    </Collapsible.Root>
  );
}

function EntryLabel({ name, target, note }: EntryProps) {
  return (
    <>
      <span className="shrink-0 text-fd-foreground">{name}</span>
      {target ? (
        <span className="min-w-0 truncate text-fd-muted-foreground">
          <span className="sr-only">links to </span>
          <span aria-hidden="true">→ </span>
          {target}
        </span>
      ) : null}
      {note ? (
        <span className="ms-auto min-w-0 ps-3 text-end font-sans text-[11.5px] text-fd-muted-foreground">
          {note}
        </span>
      ) : null}
    </>
  );
}

export function TreeIcon({ kind, className }: { kind: keyof typeof icons; className: string }) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      className={`size-3.5 shrink-0 ${className}`}
    >
      {icons[kind].map((d) => (
        <path key={d} d={d} />
      ))}
    </svg>
  );
}
