export interface ShelfRepo {
  repo: string;
  skills: string[];
}

export interface ToolPart {
  kind: "tool";
  tool: "Read" | "vault_search" | "vault_inspect" | "project_use";
  summary: string;
  input: string;
  output: string;
}

interface TextPart {
  kind: "text";
  text: string;
}

export type TranscriptPart = ToolPart | TextPart;

export interface Candidate {
  skill: string;
  terms: string[];
  skipped?: string;
}

export interface DiscoveryProject {
  id: string;
  name: string;
  stack: string;
  dir: string;
  manifest: string;
  task: string;
  dependencies: string[];
  query: string;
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
    dependencies: ["next", "react", "react-dom", "tailwindcss", "@vercel/analytics", "typescript"],
    query: "design ui frontend layout deploy preview vercel nextjs",
    candidates: [
      { skill: "deploy-to-vercel", terms: ["deploy", "preview", "vercel"] },
      { skill: "frontend-design", terms: ["design", "frontend", "ui"] },
      {
        skill: "web-design-guidelines",
        terms: ["design", "ui", "vercel"],
        skipped: "Audits UI against guidelines; not needed yet",
      },
      { skill: "webapp-testing", terms: ["frontend"], skipped: "Not needed for this task" },
    ],
    parts: [
      {
        kind: "tool",
        tool: "Read",
        summary: "package.json",
        input: `{ "file_path": "~/code/storefront/package.json" }`,
        output: `{
  "name": "storefront",
  "dependencies": {
    "next": "^16.0.0",
    "react": "^19.2.0",
    "react-dom": "^19.2.0",
    "@vercel/analytics": "^1.5.0"
  },
  "devDependencies": { "tailwindcss": "^4.1.0", "typescript": "^5.9.0" }
}`,
      },
      {
        kind: "tool",
        tool: "vault_search",
        summary: '"design ui frontend layout deploy preview vercel nextjs"',
        input: `{
  "query": "design ui frontend layout deploy preview vercel nextjs",
  "projectDir": "~/code/storefront"
}`,
        output: `{
  "query": "design ui frontend layout deploy preview vercel nextjs",
  "count": 4,
  "matches": [
    {
      "id": "github.com/vercel-labs/agent-skills#deploy-to-vercel",
      "name": "deploy-to-vercel",
      "repoKey": "github.com/vercel-labs/agent-skills",
      "skillUri": "skill://vault/github.com/vercel-labs/agent-skills/deploy-to-vercel/SKILL.md",
      "description": "Deploy applications and websites to Vercel. …",
      "score": 31.4,
      "matchedFields": ["body", "description", "name", "repo"],
      "matchedTerms": ["deploy", "preview", "vercel"],
      "snippet": "Default to a preview deployment; only promote to production when asked.",
      "active": false,
      "hasScripts": false
    },
    {
      "id": "github.com/anthropics/skills#frontend-design",
      "name": "frontend-design",
      "repoKey": "github.com/anthropics/skills",
      "skillUri": "skill://vault/github.com/anthropics/skills/frontend-design/SKILL.md",
      "description": "Guidance for distinctive, intentional visual design when building new UI …",
      "score": 24.8,
      "matchedFields": ["description", "name"],
      "matchedTerms": ["design", "frontend", "ui"],
      "active": false,
      "hasScripts": false
    },
    … 2 more (web-design-guidelines, webapp-testing)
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
    dependencies: ["fastapi", "pydantic", "sqlalchemy", "jinja2"],
    query: "pdf invoice document generate reportlab",
    candidates: [
      { skill: "pdf", terms: ["generate", "pdf", "reportlab"] },
      { skill: "xlsx", terms: ["document"], skipped: "Spreadsheets, not PDFs" },
    ],
    parts: [
      {
        kind: "tool",
        tool: "Read",
        summary: "pyproject.toml",
        input: `{ "file_path": "~/code/invoices/pyproject.toml" }`,
        output: `[project]
name = "invoices"
dependencies = [
  "fastapi>=0.120",
  "pydantic>=2.12",
  "sqlalchemy>=2.0",
  "jinja2>=3.1",
]`,
      },
      {
        kind: "tool",
        tool: "vault_search",
        summary: '"pdf invoice document generate reportlab"',
        input: `{
  "query": "pdf invoice document generate reportlab",
  "projectDir": "~/code/invoices"
}`,
        output: `{
  "query": "pdf invoice document generate reportlab",
  "count": 2,
  "matches": [
    {
      "id": "github.com/anthropics/skills#pdf",
      "name": "pdf",
      "repoKey": "github.com/anthropics/skills",
      "skillUri": "skill://vault/github.com/anthropics/skills/pdf/SKILL.md",
      "description": "Use this skill whenever the user wants to do anything with PDF files. …",
      "score": 28.6,
      "matchedFields": ["body", "description", "name"],
      "matchedTerms": ["generate", "pdf", "reportlab"],
      "snippet": "Create new PDFs with reportlab's SimpleDocTemplate and Platypus flowables.",
      "active": false,
      "hasScripts": true
    },
    {
      "id": "github.com/anthropics/skills#xlsx",
      "name": "xlsx",
      "repoKey": "github.com/anthropics/skills",
      "skillUri": "skill://vault/github.com/anthropics/skills/xlsx/SKILL.md",
      "description": "Create, edit, and analyze spreadsheets. …",
      "score": 1.9,
      "matchedFields": ["body"],
      "matchedTerms": ["document"],
      "snippet": "Document any hardcoded values and their sources in a notes column.",
      "active": false,
      "hasScripts": true
    }
  ]
}`,
      },
      {
        kind: "text",
        text: "`pdf` covers generating PDFs with reportlab. `xlsx` only matched `document` in its body, so I'll skip it.",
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
    dependencies: ["hono", "@sentry/node", "zod", "vitest", "typescript"],
    query: "code review pull request diff security testing sentry",
    candidates: [
      { skill: "code-review", terms: ["code", "review", "sentry", "testing"] },
      {
        skill: "security-review",
        terms: ["review", "security"],
        skipped: "Security only; code-review covers it",
      },
      {
        skill: "webapp-testing",
        terms: ["testing"],
        skipped: "Drives a browser; this API has no UI",
      },
    ],
    parts: [
      {
        kind: "tool",
        tool: "Read",
        summary: "package.json",
        input: `{ "file_path": "~/code/api/package.json" }`,
        output: `{
  "name": "api",
  "dependencies": { "hono": "^4.10.0", "@sentry/node": "^10.0.0", "zod": "^4.1.0" },
  "devDependencies": { "vitest": "^4.0.0", "typescript": "^5.9.0" }
}`,
      },
      {
        kind: "tool",
        tool: "vault_search",
        summary: '"code review pull request diff security testing sentry"',
        input: `{
  "query": "code review pull request diff security testing sentry",
  "projectDir": "~/code/api"
}`,
        output: `{
  "query": "code review pull request diff security testing sentry",
  "count": 3,
  "matches": [
    {
      "id": "github.com/getsentry/skills#code-review",
      "name": "code-review",
      "repoKey": "github.com/getsentry/skills",
      "skillUri": "skill://vault/github.com/getsentry/skills/code-review/SKILL.md",
      "description": "Perform code reviews following Sentry engineering practices. …",
      "score": 38.2,
      "matchedFields": ["body", "description", "name", "repo"],
      "matchedTerms": ["code", "review", "sentry", "testing"],
      "snippet": "Check the diff for runtime errors, N+1 queries, and breaking API changes.",
      "active": false,
      "hasScripts": false
    },
    {
      "id": "github.com/getsentry/skills#security-review",
      "name": "security-review",
      "repoKey": "github.com/getsentry/skills",
      "skillUri": "skill://vault/github.com/getsentry/skills/security-review/SKILL.md",
      "description": "Review code for security vulnerabilities. …",
      "score": 26.5,
      "matchedFields": ["description", "name", "repo"],
      "matchedTerms": ["review", "security"],
      "active": false,
      "hasScripts": false
    },
    … 1 more (webapp-testing)
  ]
}`,
      },
      {
        kind: "text",
        text: "`code-review` fits the whole branch and already covers security. `webapp-testing` drives a browser, and this API has no UI.",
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
