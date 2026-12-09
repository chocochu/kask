export interface ShelfRepo {
  repo: string;
  skills: string[];
}

export interface ToolPart {
  kind: "tool";
  tool: "project_suggest" | "vault_search" | "vault_inspect" | "project_use";
  summary: string;
  input: string;
  output: string;
}

export interface TextPart {
  kind: "text";
  text: string;
}

export type TranscriptPart = ToolPart | TextPart;

export interface Candidate {
  skill: string;
  signals?: string[];
  query?: string;
  skipped?: string;
}

export interface DiscoveryProject {
  id: string;
  name: string;
  stack: string;
  dir: string;
  manifest: string;
  task: string;
  signals: string[];
  candidates: Candidate[];
  parts: TranscriptPart[];
}

export const shelf: ShelfRepo[] = [
  { repo: "anthropics/skills", skills: ["frontend-design", "pdf", "webapp-testing", "xlsx"] },
  { repo: "vercel-labs/agent-skills", skills: ["deploy-to-vercel", "web-design-guidelines"] },
  { repo: "getsentry/skills", skills: ["code-review", "security-review"] },
];

export const shelfSize = shelf.reduce((total, group) => total + group.skills.length, 0);

export function skillRepo(name: string) {
  return shelf.find((item) => item.skills.includes(name))?.repo;
}

export function skillRef(name: string) {
  const repo = skillRepo(name);

  return repo ? `${repo}#${name}` : name;
}

export function linkedSkills(project: DiscoveryProject) {
  return project.candidates.filter((item) => !item.skipped).map((item) => item.skill);
}

export const discoveryProjects: DiscoveryProject[] = [
  {
    id: "storefront",
    name: "storefront",
    stack: "Next.js",
    dir: "~/code/storefront",
    manifest: "package.json",
    task: "Redesign the product page, then deploy a preview.",
    signals: [
      "next",
      "nextjs",
      "react",
      "react-dom",
      "frontend",
      "tailwind",
      "tailwindcss",
      "css",
      "vercel",
      "analytics",
      "typescript",
      "ts",
      "javascript",
      "node",
    ],
    candidates: [
      { skill: "deploy-to-vercel", signals: ["vercel"] },
      { skill: "frontend-design", signals: ["frontend"] },
      { skill: "webapp-testing", signals: ["frontend"], skipped: "Not needed for this task" },
      { skill: "web-design-guidelines", signals: ["vercel"], skipped: "Not needed for this task" },
    ],
    parts: [
      {
        kind: "tool",
        tool: "project_suggest",
        summary: "package.json",
        input: `{ "projectDir": "~/code/storefront" }`,
        output: `{
  "projectDir": "/Users/dev/code/storefront",
  "signals": [
    { "signal": "next", "source": "package.json:next", "weight": 18 },
    { "signal": "frontend", "source": "package.json:react", "weight": 18 },
    { "signal": "vercel", "source": "package.json:@vercel/analytics", "weight": 16 },
    … 11 more
  ],
  "suggestions": [
    { "id": "github.com/vercel-labs/agent-skills#deploy-to-vercel", "score": 88, "matchedSignals": ["vercel"] },
    { "id": "github.com/anthropics/skills#frontend-design", "score": 54, "matchedSignals": ["frontend"] },
    { "id": "github.com/anthropics/skills#webapp-testing", "score": 27, "matchedSignals": ["frontend"] },
    { "id": "github.com/vercel-labs/agent-skills#web-design-guidelines", "score": 16, "matchedSignals": ["vercel"] }
  ]
}`,
      },
      {
        kind: "text",
        text: "`deploy-to-vercel` and `frontend-design` cover this task. I'll check both before linking them.",
      },
      {
        kind: "tool",
        tool: "vault_inspect",
        summary: "deploy-to-vercel",
        input: `{ "ref": "deploy-to-vercel" }`,
        output: `{
  "id": "github.com/vercel-labs/agent-skills#deploy-to-vercel",
  "description": "Deploy applications and websites to Vercel. …",
  "hasScripts": false,
  "directories": { "scripts": [], "references": [], "assets": [] }
}`,
      },
      {
        kind: "tool",
        tool: "vault_inspect",
        summary: "frontend-design",
        input: `{ "ref": "frontend-design" }`,
        output: `{
  "id": "github.com/anthropics/skills#frontend-design",
  "description": "Guidance for distinctive, intentional visual design when building new UI or reshaping an existing one. …",
  "hasScripts": false,
  "directories": { "scripts": [], "references": [], "assets": [] }
}`,
      },
      {
        kind: "tool",
        tool: "project_use",
        summary: "deploy-to-vercel, frontend-design",
        input: `{
  "projectDir": "~/code/storefront",
  "targets": ["deploy-to-vercel", "frontend-design"],
  "includeContent": true
}`,
        output: `{
  "projectDir": "/Users/dev/code/storefront",
  "filesystem": {
    "installed": [
      { "publicName": "deploy-to-vercel", "delivery": "symlink", "path": "/Users/dev/code/storefront/.agents/skills/deploy-to-vercel" },
      { "publicName": "frontend-design", "delivery": "symlink", "path": "/Users/dev/code/storefront/.agents/skills/frontend-design" }
    ]
  },
  "contents": {
    "deploy-to-vercel": "---\\nname: deploy-to-vercel\\n…",
    "frontend-design": "---\\nname: frontend-design\\n…"
  }
}`,
      },
      {
        kind: "text",
        text: "Following `frontend-design`, I'll settle type, color, and layout in a short plan before editing the page. Then I'll deploy a preview, not production, as `deploy-to-vercel` asks.",
      },
    ],
  },
  {
    id: "invoices",
    name: "invoices",
    stack: "FastAPI",
    dir: "~/code/invoices",
    manifest: "pyproject.toml",
    task: "Generate this month's invoices as PDFs.",
    signals: ["python", "fastapi", "pydantic", "sqlalchemy"],
    candidates: [
      { skill: "xlsx", signals: ["python"], skipped: "Spreadsheets, not PDFs" },
      { skill: "pdf", query: "invoice pdf" },
    ],
    parts: [
      {
        kind: "tool",
        tool: "project_suggest",
        summary: "pyproject.toml",
        input: `{ "projectDir": "~/code/invoices" }`,
        output: `{
  "projectDir": "/Users/dev/code/invoices",
  "signals": [
    { "signal": "python", "source": "pyproject.toml", "weight": 20 },
    { "signal": "fastapi", "source": "python:fastapi", "weight": 18 },
    { "signal": "pydantic", "source": "python:pydantic", "weight": 18 },
    { "signal": "sqlalchemy", "source": "python:sqlalchemy", "weight": 18 }
  ],
  "suggestions": [
    { "id": "github.com/anthropics/skills#xlsx", "score": 30, "matchedSignals": ["python"] }
  ]
}`,
      },
      {
        kind: "text",
        text: "Only `xlsx` matches, on `python`, and nothing here handles PDFs. I'll search the vault instead.",
      },
      {
        kind: "tool",
        tool: "vault_search",
        summary: '"invoice pdf"',
        input: `{ "query": "invoice pdf" }`,
        output: `{
  "query": "invoice pdf",
  "count": 1,
  "matches": [
    {
      "id": "github.com/anthropics/skills#pdf",
      "score": 7.5,
      "matchedFields": ["name", "description"],
      "hasScripts": true
    }
  ]
}`,
      },
      {
        kind: "tool",
        tool: "vault_inspect",
        summary: "pdf",
        input: `{ "ref": "pdf" }`,
        output: `{
  "id": "github.com/anthropics/skills#pdf",
  "description": "Use this skill whenever the user wants to do anything with PDF files. This includes reading or extracting text/tables, creating new PDFs, merging/splitting, and filling forms. …",
  "hasScripts": true,
  "directories": {
    "scripts": ["scripts/fill_fillable_fields.py", "scripts/extract_form_field_info.py", … 6 more]
  }
}`,
      },
      {
        kind: "tool",
        tool: "project_use",
        summary: "pdf",
        input: `{
  "projectDir": "~/code/invoices",
  "targets": ["pdf"],
  "includeContent": true
}`,
        output: `{
  "projectDir": "/Users/dev/code/invoices",
  "filesystem": {
    "installed": [
      { "publicName": "pdf", "delivery": "symlink", "path": "/Users/dev/code/invoices/.agents/skills/pdf" }
    ]
  },
  "contents": { "pdf": "---\\nname: pdf\\n…" }
}`,
      },
      {
        kind: "text",
        text: "Following `pdf`, I'll build each invoice with reportlab's `SimpleDocTemplate` and write one file per customer.",
      },
    ],
  },
  {
    id: "api",
    name: "api",
    stack: "Hono + Sentry",
    dir: "~/code/api",
    manifest: "package.json",
    task: "Review my branch before I open a pull request.",
    signals: [
      "hono",
      "api",
      "sentry",
      "observability",
      "vitest",
      "testing",
      "zod",
      "validation",
      "typescript",
      "ts",
      "javascript",
      "node",
    ],
    candidates: [
      {
        skill: "webapp-testing",
        signals: ["testing"],
        skipped: "Drives a browser; this API has no UI",
      },
      { skill: "code-review", signals: ["sentry", "testing"] },
      { skill: "xlsx", signals: ["api"], skipped: "Not needed for this task" },
    ],
    parts: [
      {
        kind: "tool",
        tool: "project_suggest",
        summary: "package.json",
        input: `{ "projectDir": "~/code/api" }`,
        output: `{
  "projectDir": "/Users/dev/code/api",
  "signals": [
    { "signal": "hono", "source": "package.json:hono", "weight": 18 },
    { "signal": "sentry", "source": "package.json:@sentry/node", "weight": 18 },
    { "signal": "testing", "source": "package.json:vitest", "weight": 18 },
    … 9 more
  ],
  "suggestions": [
    { "id": "github.com/anthropics/skills#webapp-testing", "score": 81, "matchedSignals": ["testing"] },
    { "id": "github.com/getsentry/skills#code-review", "score": 54, "matchedSignals": ["sentry", "testing"] },
    { "id": "github.com/anthropics/skills#xlsx", "score": 27, "matchedSignals": ["api"] }
  ]
}`,
      },
      {
        kind: "text",
        text: "`webapp-testing` ranks first, but it drives a browser and this API has no UI. `code-review` fits the task.",
      },
      {
        kind: "tool",
        tool: "vault_inspect",
        summary: "code-review",
        input: `{ "ref": "code-review" }`,
        output: `{
  "id": "github.com/getsentry/skills#code-review",
  "description": "Perform code reviews following Sentry engineering practices. Covers security, performance, testing, and design review. …",
  "hasScripts": false,
  "directories": { "scripts": [], "references": [], "assets": [] }
}`,
      },
      {
        kind: "tool",
        tool: "project_use",
        summary: "code-review",
        input: `{
  "projectDir": "~/code/api",
  "targets": ["code-review"],
  "includeContent": true
}`,
        output: `{
  "projectDir": "/Users/dev/code/api",
  "filesystem": {
    "installed": [
      { "publicName": "code-review", "delivery": "symlink", "path": "/Users/dev/code/api/.agents/skills/code-review" }
    ]
  },
  "contents": { "code-review": "---\\nname: code-review\\n…" }
}`,
      },
      {
        kind: "text",
        text: "Following `code-review`, I'm checking the diff for runtime errors, N+1 queries, breaking API changes, and missing tests.",
      },
    ],
  },
];
