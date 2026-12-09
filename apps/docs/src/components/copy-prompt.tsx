"use client";

import { useState } from "react";

interface CopyPromptProps {
  title?: string;
  prompt: string;
}

export function CopyPrompt({ title = "Prompt for your coding agent", prompt }: CopyPromptProps) {
  const [copied, setCopied] = useState(false);

  const normalized = prompt.trim();

  async function handleCopy() {
    try {
      await navigator.clipboard.writeText(normalized);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      setCopied(false);
    }
  }

  return (
    <div className="not-prose my-5 overflow-hidden rounded-xl border border-fd-border bg-fd-card">
      <div className="flex items-center justify-between gap-3 border-b border-fd-border px-4 py-2.5 text-xs text-fd-muted-foreground">
        <span className="inline-flex min-w-0 items-center gap-2 font-medium text-fd-foreground">
          <svg
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.8"
            strokeLinecap="round"
            strokeLinejoin="round"
            aria-hidden="true"
            className="size-3.5 shrink-0 text-fd-primary"
          >
            <path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z" />
          </svg>
          <span className="truncate">{title}</span>
        </span>
        <button
          type="button"
          onClick={handleCopy}
          aria-label={`Copy prompt: ${title}`}
          className="shrink-0 cursor-pointer rounded-md border border-fd-border bg-fd-background px-2.5 py-1 text-xs font-medium text-fd-foreground transition-colors hover:bg-fd-accent focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-fd-ring"
        >
          {copied ? "Copied" : "Copy prompt"}
        </button>
      </div>
      <div className="px-4 py-3.5 text-[13.5px] leading-6 text-fd-foreground whitespace-pre-wrap">
        {normalized}
      </div>
    </div>
  );
}
