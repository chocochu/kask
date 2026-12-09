"use client";

import { useState } from "react";

interface SnippetLine {
  command: string;
  comment: string;
}

interface CopySnippetProps {
  lines: readonly SnippetLine[];
}

export function CopySnippet({ lines }: CopySnippetProps) {
  const [copied, setCopied] = useState(false);

  const plainText = lines.map((line) => line.command).join("\n");

  async function handleCopy() {
    try {
      await navigator.clipboard.writeText(plainText);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      setCopied(false);
    }
  }

  return (
    <div className="overflow-hidden rounded-lg border border-fd-border bg-fd-card">
      <div className="flex items-center justify-between border-b border-fd-border px-4 py-2 text-xs text-fd-muted-foreground">
        <span className="font-mono">terminal</span>
        <button
          type="button"
          onClick={handleCopy}
          aria-label="Copy commands to clipboard"
          className="cursor-pointer rounded px-2 py-0.5 font-medium text-fd-muted-foreground transition-colors hover:bg-fd-accent hover:text-fd-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-fd-ring"
        >
          {copied ? "Copied" : "Copy"}
        </button>
      </div>
      <pre className="overflow-x-auto px-4 py-4 font-mono text-[13px] leading-6 text-fd-foreground">
        <code>
          {lines.map((line) => (
            <span key={line.command} className="block">
              <span className="select-none text-fd-muted-foreground">$ </span>
              <span>{line.command}</span>
              <span className="text-fd-muted-foreground">{"  # " + line.comment}</span>
            </span>
          ))}
        </code>
      </pre>
    </div>
  );
}
