import { projectRows, type TreeRow } from "./showcase-data";

export interface ResultRow {
  value: string;
  detail?: string;
  score?: number;
  picked?: boolean;
}

export interface ResultField {
  key: string;
  rows: ResultRow[];
}

export interface ToolCall {
  tool: string;
  intro: string;
  args: string;
  result: ResultField[];
  summary: string;
}

export interface DiscoveryStep {
  id: string;
  label: string;
  title: string;
  body: string;
  project: TreeRow[];
  projectNote?: string;
  call?: ToolCall;
}

export const discoveryPrompt = "The checkout page is slow. Find out why and fix it.";

export const discoveryReply =
  "Following `react-best-practices`: checkout waits for the cart, shipping rates, and saved addresses one after another. I'll start all three with `Promise.all` (`async-parallel`) and load the address autocomplete with `next/dynamic` (`bundle-dynamic-imports`).";

const untouched = projectRows(["src", "manifest"]);

const skillRef = "vercel-labs/agent-skills#react-best-practices";

export const discoverySteps: DiscoveryStep[] = [
  {
    id: "ask",
    label: "Ask",
    title: "Describe the task, not the skill",
    body: "Nothing is linked in this project yet. `~/.kask/` holds skills saved from four repositories, and the agent works out which ones apply.",
    project: untouched,
    projectNote:
      "package.json lists next, react, react-dom, and @sentry/nextjs. No skills are linked here yet.",
  },
  {
    id: "suggest",
    label: "Suggest",
    title: "Match the project to saved skills",
    body: "`project_suggest` turns the dependencies in `package.json` (or `Cargo.toml`, `pyproject.toml`, `go.mod`) into keywords, then ranks saved skills whose names, tags, or descriptions match.",
    project: untouched,
    projectNote: "Unchanged. Suggesting only reads files.",
    call: {
      tool: "project_suggest",
      intro: "Checking which saved skills fit this project.",
      args: '{ "projectDir": "~/code/web-app" }',
      summary: "react-best-practices ranked first",
      result: [
        {
          key: "signals",
          rows: [
            {
              value:
                "frontend, next, nextjs, observability, react, sentry, react-dom, javascript, node",
            },
          ],
        },
        {
          key: "suggestions",
          rows: [
            { score: 108, value: skillRef, detail: "next, react", picked: true },
            {
              score: 81,
              value: "gitlab.com/acme/skills#nextjs-conventions",
              detail: "next, nextjs",
            },
            { score: 54, value: "anthropics/skills#frontend-design", detail: "frontend" },
            { score: 27, value: "getsentry/skills#code-review", detail: "sentry" },
          ],
        },
      ],
    },
  },
  {
    id: "inspect",
    label: "Inspect",
    title: "Read the skill before linking it",
    body: "`vault_inspect` returns the skill's description, file list, and whether it ships scripts, so the agent knows what it's adding before anything is written.",
    project: untouched,
    projectNote: "Unchanged. Inspecting only reads ~/.kask/.",
    call: {
      tool: "vault_inspect",
      intro:
        "react-best-practices covers React and Next.js performance. Reading it before I link it.",
      args: `{ "ref": "${skillRef}" }`,
      summary: "Markdown rules, no scripts",
      result: [
        {
          key: "description",
          rows: [
            {
              value:
                "React and Next.js performance optimization guidelines from Vercel Engineering. …",
            },
          ],
        },
        { key: "hasScripts", rows: [{ value: "false" }] },
        {
          key: "files",
          rows: [
            {
              value: "AGENTS.md, README.md, SKILL.md, metadata.json, rules/async-api-routes.md, …",
            },
          ],
        },
      ],
    },
  },
  {
    id: "activate",
    label: "Activate",
    title: "Link it and use it in the same reply",
    body: "`project_use` links the skill into `.agents/skills/`, records it in `skills-lock.json`, and adds `.claude/skills/` because Claude Code is installed. With `includeContent`, the response carries `SKILL.md`, so the agent applies it right away.",
    project: projectRows([
      ["agents", "added"],
      ["skills", "added"],
      ["skillReact", "added"],
      ["state", "added"],
      ["lock", "added"],
      ["claude", "added"],
      ["claudeReact", "added"],
      ["exclude", "updated"],
      "src",
      "manifest",
    ]),
    projectNote: "The same files kask use writes when you run it yourself.",
    call: {
      tool: "project_use",
      intro: "Markdown rules, no scripts. Linking it here.",
      args: `{\n  "projectDir": "~/code/web-app",\n  "targets": ["${skillRef}"],\n  "includeContent": true\n}`,
      summary: "linked into .agents/skills/",
      result: [
        {
          key: "filesystem.installed",
          rows: [{ value: "react-best-practices", detail: "flat, symlink" }],
        },
        { key: "filesystem.adaptersLinked", rows: [{ value: "claude-code" }] },
        {
          key: "contents.react-best-practices",
          rows: [
            { value: "# Vercel React Best Practices" },
            {
              value:
                "Comprehensive performance optimization guide for React and Next.js applications, …",
            },
          ],
        },
      ],
    },
  },
];
