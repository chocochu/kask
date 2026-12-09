export interface ShelfRepo {
  repo: string;
  skills: string[];
}

export interface SkillMatch {
  score: number;
  signals: string[];
}

export interface TraceCall {
  tool: string;
  args: string;
  result: string;
  signals?: string[];
}

export interface DiscoveryProject {
  id: string;
  name: string;
  stack: string;
  dir: string;
  manifest: string;
  task: string;
  matches: Record<string, SkillMatch>;
  search?: { query: string; skill: string };
  linked: string[];
  calls: TraceCall[];
  reply: string;
}

export const shelf: ShelfRepo[] = [
  { repo: "anthropics/skills", skills: ["frontend-design", "pdf", "webapp-testing", "xlsx"] },
  { repo: "vercel-labs/agent-skills", skills: ["deploy-to-vercel", "web-design-guidelines"] },
  { repo: "getsentry/skills", skills: ["code-review", "security-review"] },
];

export const shelfSize = shelf.reduce((total, group) => total + group.skills.length, 0);

export function skillRef(name: string) {
  const group = shelf.find((item) => item.skills.includes(name));

  return group ? `${group.repo}#${name}` : name;
}

export const discoveryProjects: DiscoveryProject[] = [
  {
    id: "storefront",
    name: "storefront",
    stack: "Next.js",
    dir: "~/code/storefront",
    manifest: "package.json",
    task: "Redesign the product page, then deploy a preview.",
    matches: {
      "deploy-to-vercel": { score: 88, signals: ["vercel"] },
      "frontend-design": { score: 54, signals: ["frontend"] },
      "webapp-testing": { score: 27, signals: ["frontend"] },
      "web-design-guidelines": { score: 16, signals: ["vercel"] },
    },
    linked: ["frontend-design", "deploy-to-vercel"],
    calls: [
      {
        tool: "project_suggest",
        args: '{ "projectDir": "~/code/storefront" }',
        signals: [
          "css",
          "frontend",
          "next",
          "nextjs",
          "react",
          "tailwind",
          "tailwindcss",
          "ts",
          "typescript",
          "vercel",
          "analytics",
          "react-dom",
          "javascript",
          "node",
        ],
        result: "Scored 4 of 8 saved skills against `package.json`.",
      },
      {
        tool: "vault_inspect",
        args: '{ "ref": "frontend-design" }',
        result: "Guidance for building or reshaping UI. No scripts.",
      },
      {
        tool: "vault_inspect",
        args: '{ "ref": "deploy-to-vercel" }',
        result: "Deploys apps to Vercel, including preview deployments. No scripts.",
      },
      {
        tool: "project_use",
        args: '{ "targets": ["frontend-design", "deploy-to-vercel"], "includeContent": true }',
        result: "Linked both and returned their `SKILL.md` files.",
      },
    ],
    reply:
      "Following `frontend-design`, I'll settle type, color, and layout in a short plan before editing the page. Then I'll deploy a preview, not production, as `deploy-to-vercel` asks.",
  },
  {
    id: "invoices",
    name: "invoices",
    stack: "FastAPI",
    dir: "~/code/invoices",
    manifest: "pyproject.toml",
    task: "Generate this month's invoices as PDFs.",
    matches: {
      xlsx: { score: 30, signals: ["python"] },
    },
    search: { query: "invoice pdf", skill: "pdf" },
    linked: ["pdf"],
    calls: [
      {
        tool: "project_suggest",
        args: '{ "projectDir": "~/code/invoices" }',
        signals: ["python", "fastapi", "pydantic", "sqlalchemy"],
        result: "Only `xlsx` matches, on `python`. Nothing for PDFs.",
      },
      {
        tool: "vault_search",
        args: '{ "query": "invoice pdf" }',
        result: "`pdf` matches by name and description.",
      },
      {
        tool: "vault_inspect",
        args: '{ "ref": "pdf" }',
        result: "Reads, merges, and creates PDFs. Ships 8 Python scripts.",
      },
      {
        tool: "project_use",
        args: '{ "targets": ["pdf"], "includeContent": true }',
        result: "Linked `pdf` and returned its `SKILL.md`.",
      },
    ],
    reply:
      "Following `pdf`, I'll build each invoice with reportlab's `SimpleDocTemplate` and write one file per customer.",
  },
  {
    id: "api",
    name: "api",
    stack: "Hono + Sentry",
    dir: "~/code/api",
    manifest: "package.json",
    task: "Review my branch before I open a pull request.",
    matches: {
      "webapp-testing": { score: 81, signals: ["testing"] },
      "code-review": { score: 54, signals: ["sentry", "testing"] },
      xlsx: { score: 27, signals: ["api"] },
    },
    linked: ["code-review"],
    calls: [
      {
        tool: "project_suggest",
        args: '{ "projectDir": "~/code/api" }',
        signals: [
          "api",
          "hono",
          "observability",
          "sentry",
          "testing",
          "ts",
          "typescript",
          "validation",
          "vitest",
          "zod",
          "node",
          "javascript",
        ],
        result:
          "Scored 3 of 8 saved skills. `webapp-testing` ranks first, but it drives a browser and this API has no UI.",
      },
      {
        tool: "vault_inspect",
        args: '{ "ref": "code-review" }',
        result: "Sentry's review practices for security, performance, and tests. No scripts.",
      },
      {
        tool: "project_use",
        args: '{ "targets": ["code-review"], "includeContent": true }',
        result: "Linked `code-review` and returned its `SKILL.md`.",
      },
    ],
    reply:
      "Following `code-review`, I'm checking the diff for runtime errors, N+1 queries, breaking API changes, and missing tests.",
  },
];
