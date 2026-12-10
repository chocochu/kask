export const installCommands = {
  npm: "npm install -g @chocockc/kask",
  pnpm: "pnpm add -g @chocockc/kask",
  bun: "bun add -g @chocockc/kask",
} as const;

export type PackageManager = keyof typeof installCommands;

export const packageManagers = Object.keys(installCommands) as PackageManager[];

export const quickstart = [
  {
    comment: "save a repository into ~/.kask/",
    command: "kask add vercel-labs/agent-skills",
  },
  {
    comment: "activate one skill in this project",
    command: "kask use vercel-labs/agent-skills#web-design-guidelines",
  },
  {
    comment: "save a repo and bundle it behind one router skill",
    command: "kask add anthropics/skills --use --pack",
  },
  {
    comment: "restore the pinned skills on CI or a fresh clone",
    command: "kask install --frozen",
  },
] as const;

export const agentSetupParagraphs = [
  "Read https://kask.chocology.dev/llms.txt (full docs at https://kask.chocology.dev/llms-full.txt) and set up kask on my machine. If `kask` isn't installed yet, install `@chocockc/kask` globally with my preferred package manager (npm, pnpm, or bun).",
  "Then run `kask agents --json`, `kask migrate --dry-run --json`, and `kask setup --all --allow-root <my-workspace-dir> --dry-run --json` to check which coding agents, existing skills, and setup changes apply here. Summarize the dry-run output and wait for my confirmation before applying any migration or config writes. Always pass explicit targets and non-interactive flags (`--json`, `-s`, `--all`, `-y`) and never `--pick` or `--configure`.",
] as const;

export const agentSetupPrompt = agentSetupParagraphs.join("\n\n");

const mcpTools = [
  "vault_list",
  "vault_search",
  "vault_inspect",
  "project_status",
  "project_suggest",
  "project_use",
  "project_unuse",
] as const;

export const invariants = [
  {
    title: "Download once, activate per project",
    body: "`kask add` stores skills in `~/.kask/` without touching `~/.agents/skills/`. Updating `~/.kask/` leaves every existing project on its pinned version until you run `kask upgrade`.",
    href: "/docs/concepts/vault-and-store",
    linkLabel: "Vault & store",
  },
  {
    title: "No folders for tools you don't use",
    body: "Fifteen coding agents read `.agents/skills/` directly, so nothing extra is written for them. The four that use their own folder get relative symlinks only if that tool is installed on your machine or pinned in `config.json`.",
    href: "/docs/guides/supported-agents",
    linkLabel: "Supported agents",
  },
  {
    title: "Same setup on every machine",
    body: "Commit `.agents/skills-lock.json` and `kask install --frozen` recreates the exact skills on CI or a fresh clone. Local symlinks are hidden in `.git/info/exclude`, so `.gitignore` stays untouched and handwritten files are never overwritten.",
    href: "/docs/concepts/lockfile-and-ownership",
    linkLabel: "Lockfiles & ownership",
  },
  {
    title: "Search and activate over MCP",
    body: "Run `kask mcp --allow-root ~/code` so agents can search `~/.kask/`, read a skill, get suggestions for the current repo, and activate what they need mid-task—only inside directories you allow.",
    href: "/docs/guides/mcp-server",
    linkLabel: "MCP server",
    tools: mcpTools,
  },
] as const;
