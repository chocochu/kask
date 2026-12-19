"use client";

import { Tabs } from "@base-ui/react/tabs";
import { motion } from "motion/react";
import { Fragment, type ReactNode, useState } from "react";

import { AGENT_MAP, AgentIcon, type AgentId } from "../agent-icons";
import { CopyButton } from "../copy-button";
import { InlineCode } from "../inline-code";
import { AutoHeight } from "./auto-height";
import { agentSetupParagraphs, agentSetupPrompt, quickstart } from "./content";

type StartTab = "terminal" | "agent";

const tabs: { value: StartTab; label: string }[] = [
  { value: "terminal", label: "Quickstart" },
  { value: "agent", label: "Ask your agent" },
];

const promptAgents: AgentId[] = ["claude-code", "codex", "cursor", "opencode", "gemini-cli"];

const promptAgentNames = new Intl.ListFormat("en", { type: "disjunction" }).format(
  promptAgents.map((id) => AGENT_MAP[id].name),
);

const indicatorTransition = { type: "spring", bounce: 0, duration: 0.45 } as const;

export function StartPanel() {
  const [tab, setTab] = useState<StartTab>("terminal");
  const [interacted, setInteracted] = useState(false);

  const commands = quickstart.map((line) => line.command).join("\n");
  const enter = interacted ? { opacity: 0, y: 8 } : false;

  return (
    <Tabs.Root
      value={tab}
      onValueChange={(value: StartTab) => {
        setTab(value);
        setInteracted(true);
      }}
      className="overflow-hidden rounded-2xl border border-fd-border bg-fd-popover shadow-(--kask-shadow-raised)"
    >
      <div className="flex items-center justify-between gap-3 border-b border-fd-border pe-2 ps-1.5">
        <Tabs.List className="flex" aria-label="Ways to set up kask">
          {tabs.map((item) => (
            <Tabs.Tab
              key={item.value}
              value={item.value}
              className="relative h-11 cursor-pointer px-3 text-sm font-medium text-fd-muted-foreground transition-colors duration-200 hover:text-fd-foreground focus-visible:-outline-offset-2 data-active:text-fd-foreground"
            >
              {item.label}
              {tab === item.value ? (
                <motion.span
                  layoutId="start-tab-indicator"
                  transition={indicatorTransition}
                  className="absolute inset-x-3 -bottom-px h-0.5 rounded-full bg-fd-primary"
                />
              ) : null}
            </Tabs.Tab>
          ))}
        </Tabs.List>
        <CopyButton
          key={tab}
          text={tab === "terminal" ? commands : agentSetupPrompt}
          label={tab === "terminal" ? "Copy quickstart commands" : "Copy agent setup prompt"}
        />
      </div>

      <AutoHeight>
        <Tabs.Panel value="terminal" className="focus-visible:-outline-offset-2">
          <motion.div
            initial={enter}
            animate={{ opacity: 1, y: 0 }}
            className="px-4 pb-5 pt-4 sm:px-5"
          >
            <pre className="whitespace-pre-wrap font-mono text-[12.5px] leading-6 sm:text-[13px]">
              <code className="block">
                {quickstart.map((line) => (
                  <Fragment key={line.command}>
                    <Comment>{line.comment}</Comment>
                    <Command>{line.command}</Command>
                  </Fragment>
                ))}
              </code>
            </pre>
          </motion.div>
        </Tabs.Panel>

        <Tabs.Panel value="agent" className="focus-visible:-outline-offset-2">
          <motion.div
            initial={enter}
            animate={{ opacity: 1, y: 0 }}
            className="px-4 pb-5 pt-4 sm:px-5"
          >
            <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
              <span className="flex items-center gap-1.5">
                {promptAgents.map((id) => (
                  <AgentIcon key={id} id={id} size={16} />
                ))}
              </span>
              <p className="text-xs text-fd-muted-foreground">Paste into {promptAgentNames}</p>
            </div>
            <div className="mt-4 space-y-3 text-[13.5px] leading-6 text-fd-foreground">
              {agentSetupParagraphs.map((paragraph) => (
                <p key={paragraph} className="text-pretty [overflow-wrap:anywhere]">
                  <InlineCode text={paragraph} />
                </p>
              ))}
            </div>
            <p className="mt-5 flex flex-wrap gap-x-4 gap-y-1 border-t border-fd-border pt-3.5 text-xs text-fd-muted-foreground">
              <span>Docs for agents</span>
              <a
                href="/llms.txt"
                className="font-mono text-fd-primary underline-offset-4 hover:underline"
              >
                /llms.txt
              </a>
              <a
                href="/llms-full.txt"
                className="font-mono text-fd-primary underline-offset-4 hover:underline"
              >
                /llms-full.txt
              </a>
            </p>
          </motion.div>
        </Tabs.Panel>
      </AutoHeight>
    </Tabs.Root>
  );
}

function Comment({ children }: { children: ReactNode }) {
  return <span className="block text-fd-muted-foreground"># {children}</span>;
}

function Command({ children }: { children: ReactNode }) {
  return (
    <span className="mb-1.5 flex text-fd-foreground last:mb-0">
      <span className="w-[2ch] shrink-0 select-none text-fd-primary" aria-hidden="true">
        $
      </span>
      <span className="min-w-0 [overflow-wrap:anywhere]">{children}</span>
    </span>
  );
}
