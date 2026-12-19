"use client";

import { MotionConfig } from "motion/react";

import { CopyButton } from "./copy-button";
import { InlineCode } from "./inline-code";

interface CopyPromptProps {
  title?: string;
  prompt: string;
}

export function CopyPrompt({ title = "Prompt for your coding agent", prompt }: CopyPromptProps) {
  const text = prompt.trim();
  const paragraphs = text.split(/\n\s*\n/);

  return (
    <MotionConfig reducedMotion="user">
      <figure className="not-prose my-6 overflow-hidden rounded-2xl border border-fd-border bg-fd-popover shadow-(--kask-shadow-raised)">
        <figcaption className="flex h-11 items-center justify-between gap-3 border-b border-fd-border pe-1.5 ps-4 sm:ps-5">
          <span className="truncate text-sm font-medium text-fd-foreground">{title}</span>
          <CopyButton text={text} label={`Copy prompt: ${title}`} />
        </figcaption>
        <div className="space-y-3 px-4 pb-5 pt-4 text-[13.5px] leading-6 text-fd-foreground sm:px-5">
          {paragraphs.map((paragraph) => (
            <p key={paragraph} className="text-pretty [overflow-wrap:anywhere]">
              <InlineCode text={paragraph} />
            </p>
          ))}
        </div>
      </figure>
    </MotionConfig>
  );
}
