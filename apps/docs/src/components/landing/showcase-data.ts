type TreeChange = "added" | "updated";

interface TreeEntry {
  name: string;
  depth: number;
  kind: "dir" | "file" | "link";
  target?: string;
  note?: string;
}

export interface TreeRow extends TreeEntry {
  id: string;
  change?: TreeChange;
}

export interface ShowcaseStep {
  id: string;
  label: string;
  title: string;
  command: string;
  body: string;
  vault: TreeRow[];
  project: TreeRow[];
  projectNote?: string;
  vaultNote?: string;
}

const vaultEntries = {
  config: { name: "config.json", depth: 0, kind: "file" },
  vaultLock: { name: "vault-lock.json", depth: 0, kind: "file" },
  projects: { name: "projects.json", depth: 0, kind: "file", note: "known projects" },
  store: { name: "store/", depth: 0, kind: "dir" },
  trees: { name: "trees/", depth: 1, kind: "dir" },
  treePdf: { name: "sha256-c4a6f1…/", depth: 2, kind: "dir", note: "pdf" },
  treeWeb: { name: "sha256-3f9c2e…/", depth: 2, kind: "dir", note: "web-design-guidelines" },
  treeDeploy: { name: "sha256-b81e07…/", depth: 2, kind: "dir", note: "deploy-to-vercel" },
  projections: { name: "projections/", depth: 1, kind: "dir" },
  pack: { name: "sha256-9e1d4a…/", depth: 2, kind: "dir", note: "router pack" },
  catalog: { name: "vault/", depth: 0, kind: "dir" },
  anthropics: { name: "anthropics/skills/", depth: 1, kind: "dir" },
  sentry: { name: "getsentry/skills/", depth: 1, kind: "dir" },
  acme: { name: "gitlab.com/acme/skills/", depth: 1, kind: "dir" },
  vercel: { name: "vercel-labs/agent-skills/", depth: 1, kind: "dir" },
  vercelWeb: {
    name: "web-design-guidelines",
    depth: 2,
    kind: "link",
    target: "../../../store/trees/sha256-3f9c2e…",
  },
  vercelDeploy: {
    name: "deploy-to-vercel",
    depth: 2,
    kind: "link",
    target: "../../../store/trees/sha256-b81e07…",
  },
} satisfies Record<string, TreeEntry>;

const projectEntries = {
  agents: { name: ".agents/", depth: 0, kind: "dir" },
  skills: { name: "skills/", depth: 1, kind: "dir" },
  skillPack: {
    name: "anthropics",
    depth: 2,
    kind: "link",
    target: "~/.kask/store/projections/sha256-9e1d4a…",
  },
  skillWeb: {
    name: "web-design-guidelines",
    depth: 2,
    kind: "link",
    target: "~/.kask/store/trees/sha256-3f9c2e…",
  },
  state: { name: ".kask-state.json", depth: 1, kind: "file", note: "git-excluded" },
  lock: { name: "skills-lock.json", depth: 1, kind: "file", note: "committed" },
  claude: { name: ".claude/skills/", depth: 0, kind: "dir", note: "Claude Code detected" },
  claudePack: {
    name: "anthropics",
    depth: 1,
    kind: "link",
    target: "../../.agents/skills/anthropics",
  },
  claudeWeb: {
    name: "web-design-guidelines",
    depth: 1,
    kind: "link",
    target: "../../.agents/skills/web-design-guidelines",
  },
  exclude: { name: ".git/info/exclude", depth: 0, kind: "file", note: "exact paths" },
  src: { name: "src/", depth: 0, kind: "dir" },
  manifest: { name: "package.json", depth: 0, kind: "file" },
} satisfies Record<string, TreeEntry>;

type Row<K extends string> = K | [K, TreeChange];

function rows<K extends string>(entries: Record<K, TreeEntry>, list: Row<K>[]): TreeRow[] {
  return list.map((item) => {
    const [id, change] = typeof item === "string" ? [item, undefined] : item;

    return { id, ...entries[id], change };
  });
}

const vault = (list: Row<keyof typeof vaultEntries>[]) => rows(vaultEntries, list);
const projectRows = (list: Row<keyof typeof projectEntries>[]) => rows(projectEntries, list);

export const showcaseSteps: ShowcaseStep[] = [
  {
    id: "save",
    label: "Save",
    title: "Save to the vault",
    command: "kask add vercel-labs/agent-skills",
    body: "Skills are saved in ~/.kask/ by repository. Nothing is linked into your project or ~/.agents/skills/.",
    vault: vault([
      "config",
      ["vaultLock", "updated"],
      "projects",
      "store",
      "trees",
      "treePdf",
      ["treeWeb", "added"],
      ["treeDeploy", "added"],
      "projections",
      "catalog",
      "anthropics",
      "sentry",
      "acme",
      ["vercel", "added"],
      ["vercelWeb", "added"],
      ["vercelDeploy", "added"],
    ]),
    project: projectRows(["src", "manifest"]),
    projectNote: "Untouched. No .agents/ folder, no tool folders, nothing in ~/.agents/skills/.",
  },
  {
    id: "activate",
    label: "Activate",
    title: "Activate in one project",
    command: "kask use vercel-labs/agent-skills#web-design-guidelines",
    body: "Links one pinned version into .agents/skills/ and records it in skills-lock.json. Because Claude Code is installed on this machine, .claude/skills/ gets a link too.",
    vault: vault([
      "config",
      "vaultLock",
      ["projects", "updated"],
      "store",
      "trees",
      "treePdf",
      "treeWeb",
      "treeDeploy",
      "projections",
      "catalog",
      "anthropics",
      "sentry",
      "acme",
      "vercel",
      "vercelWeb",
      "vercelDeploy",
    ]),
    project: projectRows([
      ["agents", "added"],
      ["skills", "added"],
      ["skillWeb", "added"],
      ["state", "added"],
      ["lock", "added"],
      ["claude", "added"],
      ["claudeWeb", "added"],
      ["exclude", "updated"],
      "src",
      "manifest",
    ]),
  },
  {
    id: "bundle",
    label: "Bundle",
    title: "Bundle a whole repository",
    command: "kask use anthropics/skills --pack",
    body: "Bundles the whole repository behind one router skill so agents see a single entry instead of dozens.",
    vault: vault([
      "config",
      "vaultLock",
      "projects",
      "store",
      "trees",
      "treePdf",
      "treeWeb",
      "treeDeploy",
      "projections",
      ["pack", "added"],
      "catalog",
      "anthropics",
      "sentry",
      "acme",
      "vercel",
      "vercelWeb",
      "vercelDeploy",
    ]),
    project: projectRows([
      "agents",
      "skills",
      ["skillPack", "added"],
      "skillWeb",
      ["state", "updated"],
      ["lock", "updated"],
      "claude",
      ["claudePack", "added"],
      "claudeWeb",
      ["exclude", "updated"],
      "src",
      "manifest",
    ]),
  },
  {
    id: "reproduce",
    label: "Reproduce",
    title: "Reproduce on a clean machine",
    command: "kask install --frozen",
    body: "On CI or a fresh clone, the lockfile fetches the exact pinned versions, verifies every hash, and recreates the links. Any mismatch fails instead of rewriting the lockfile.",
    vault: vault([
      ["projects", "added"],
      ["store", "added"],
      ["trees", "added"],
      ["treePdf", "added"],
      ["treeWeb", "added"],
      ["projections", "added"],
      ["pack", "added"],
    ]),
    vaultNote: "Starts empty. Only the snapshots the lockfile pins are fetched.",
    project: projectRows([
      ["agents", "added"],
      ["skills", "added"],
      ["skillPack", "added"],
      ["skillWeb", "added"],
      ["state", "added"],
      "lock",
      ["exclude", "updated"],
      "src",
      "manifest",
    ]),
    projectNote: "No Claude Code on this runner, so no .claude/ folder.",
  },
];
