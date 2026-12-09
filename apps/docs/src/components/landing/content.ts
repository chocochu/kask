export const installCommands = {
  npm: "npm install -g kask",
  pnpm: "pnpm add -g kask",
  bun: "bun add -g kask",
} as const;

export type PackageManager = keyof typeof installCommands;

export const packageManagers = Object.keys(installCommands) as PackageManager[];

export const quickstart = [
  {
    comment: "save a repository to the passive ~/.kask/ vault",
    command: "kask add vercel-labs/agent-skills",
  },
  {
    comment: "activate one skill in this project",
    command: "kask use vercel-labs/agent-skills#react-best-practices",
  },
  {
    comment: "save a whole repository and activate it as one router pack",
    command: "kask add anthropics/skills --use --pack",
  },
  {
    comment: "restore the pinned set on CI or a fresh clone",
    command: "kask install --frozen",
  },
] as const;

export const agentSetupParagraphs = [
  "Read https://kask.chocology.dev/llms.txt (the complete docs are at https://kask.chocology.dev/llms-full.txt) and set up kask on my machine. Check whether `kask` is already installed; if it isn't, install it globally with my preferred package manager (npm, pnpm, or bun).",
  "Then run `kask agents --json`, `kask migrate --dry-run --json`, and `kask setup --all --allow-root <my-workspace-dir> --dry-run --json` so we can see which coding agents, existing skills, and setup changes apply here. Summarize the dry-run output and wait for my confirmation before applying any migration or config writes. Always use non-interactive flags (`--json`, `-s`, `--all`) and never `--pick`.",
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
    title: "Passive vault, immutable pins",
    body: "`kask add` fetches into `~/.kask/` and never touches `~/.agents/skills/`. Each snapshot is a content-addressed tree, so updating the vault can't move another project's pinned revision.",
    href: "/docs/concepts/vault-and-store",
    linkLabel: "Vault & store",
  },
  {
    title: "Zero phantom tool folders",
    body: "Fifteen agents read `.agents/skills/` directly, so kask writes nothing else for them. The four that need their own folder get relative symlinks only when they're detected on your machine or pinned in `config.json`.",
    href: "/docs/guides/supported-agents",
    linkLabel: "Supported agents",
  },
  {
    title: "Reproducible lockfiles, strict ownership",
    body: "Commit `.agents/skills-lock.json` and `kask install --frozen` rebuilds the project from an empty vault. Machine-local paths are tracked in `.agents/.kask-state.json` and hidden through `.git/info/exclude`, never `.gitignore`.",
    href: "/docs/concepts/lockfile-and-ownership",
    linkLabel: "Lockfiles & ownership",
  },
  {
    title: "A direct 7-tool MCP server",
    body: "`kask mcp` lets agents search and inspect your vault, get stack-aware suggestions, and activate a skill mid-conversation, all inside explicit `--allow-root` boundaries with stdout kept to clean JSON-RPC.",
    href: "/docs/guides/mcp-server",
    linkLabel: "MCP server",
    tools: mcpTools,
  },
] as const;
