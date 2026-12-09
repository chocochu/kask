"use client";

import { AnimatePresence, motion } from "motion/react";
import { useEffect, useRef, useState } from "react";

type CopyState = "idle" | "copied" | "failed";

const labels: Record<CopyState, string> = {
  idle: "Copy",
  copied: "Copied",
  failed: "Copy failed",
};

const announcements: Record<CopyState, string> = {
  idle: "",
  copied: "Copied to clipboard",
  failed: "Copy failed. Select the text and copy it manually.",
};

const iconPaths: Record<CopyState, readonly string[]> = {
  idle: [
    "M8 10a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H10a2 2 0 0 1-2-2z",
    "M4 16a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2",
  ],
  copied: ["M20 6 9 17l-5-5"],
  failed: ["M18 6 6 18", "M6 6l12 12"],
};

interface CopyButtonProps {
  text: string;
  label: string;
}

export function CopyButton({ text, label }: CopyButtonProps) {
  const [state, setState] = useState<CopyState>("idle");
  const timer = useRef<number | undefined>(undefined);

  useEffect(() => () => window.clearTimeout(timer.current), []);

  async function handleCopy() {
    window.clearTimeout(timer.current);

    try {
      await navigator.clipboard.writeText(text);
      setState("copied");
    } catch {
      setState("failed");
    }

    timer.current = window.setTimeout(() => setState("idle"), 1800);
  }

  return (
    <>
      <motion.button
        type="button"
        onClick={handleCopy}
        whileTap={{ scale: 0.96 }}
        aria-label={label}
        className={`inline-flex h-8 shrink-0 cursor-pointer items-center gap-1.5 rounded-md px-2.5 text-xs font-medium transition-colors duration-200 hover:bg-fd-accent hover:text-fd-foreground ${state === "copied" ? "text-fd-primary" : "text-fd-muted-foreground"}`}
      >
        <span className="relative size-3.5" aria-hidden="true">
          <AnimatePresence initial={false}>
            <motion.svg
              key={state}
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinecap="round"
              strokeLinejoin="round"
              className="absolute inset-0 size-3.5"
              initial={{ opacity: 0, scale: 0.4, rotate: -20 }}
              animate={{ opacity: 1, scale: 1, rotate: 0 }}
              exit={{ opacity: 0, scale: 0.4, rotate: 20 }}
              transition={{ duration: 0.2 }}
            >
              {iconPaths[state].map((d) => (
                <path key={d} d={d} />
              ))}
            </motion.svg>
          </AnimatePresence>
        </span>
        <span>{labels[state]}</span>
      </motion.button>
      <span role="status" className="sr-only">
        {announcements[state]}
      </span>
    </>
  );
}
