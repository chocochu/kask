# kask — Architecture & Specification

`kask` is a local-first, CrustJS-powered skill package manager and MCP server for AI coding agents. It improves on Vercel's `skills` CLI (`npx skills`) and Sentry's `getsentry/dotagents` by keeping downloaded skills in a **passive, repo-grouped vault** rather than dumping them into global `~/.agents/skills`, activating only relevant skills per project, symlinking **only** to coding tools actually installed on the machine, and exposing progressive-disclosure vault traversal over MCP.

---

## 1. Core Invariants

1. **No implicit global pollution**: `kask add` stores skills in the passive vault only. Global `~/.agents/skills/` is never modified unless explicitly requested with `--global` (`-g`) or `kask setup`.
2. **Immutable content-addressed skill trees**: Every fetched skill snapshot is stored immutably under `~/.kask/store/trees/<sha256-digest>/`. Active projects bind to specific immutable tree digests so updating the vault (or Project B) never silently mutates Project A's pinned revision.
3. **Self-sufficient project lockfile**: `.agents/skills-lock.json` contains everything needed to reproduce a project's active skills and projections on a clean machine with an empty vault and no local presets.
4. **Strict ownership & atomic writes**: Every managed filesystem entry is tracked in local machine state (`.agents/.kask-state.json`). All writes preflight every destination with `lstat`, refuse to overwrite unowned files or locally modified copies unless `--force` is passed, stage generated/copied directories before atomic swap, and serialize writers with per-scope locks.
5. **Zero phantom tool folders**: Never auto-create `.claude/`, `.cursor/`, `.windsurf/`, etc. for tools not detected on the machine (or explicitly pinned in `config.json`). Universal agents reading `.agents/skills/` directly never get redundant tool-specific folders.
6. **Spec compliance**: Every generated, projected, and validated skill conforms to the [Agent Skills specification](https://agentskills.io/specification) (`SKILL.md` YAML frontmatter, valid lowercase `[a-z0-9-]` `name` ≤ 64 chars matching directory name, `description` ≤ 1024 chars).

---

## 2. Filesystem Layout

### User Home (`~/.kask/`, overridable via `KASK_HOME`)

```text
~/.kask/
├── config.json                              # Global preferences, pinned tools, trust policy, presets
├── vault-lock.json                          # Vault catalog: repos, selections, latest commits/digests
├── vault.lock                               # Advisory concurrency lock for vault writes
├── store/
│   ├── trees/
│   │   └── <sha256-tree-digest>/            # Immutable skill tree (SKILL.md, references/, scripts/, assets/)
│   └── projections/
│       └── <sha256-projection-digest>/      # Immutable router or --manual wrappers (per-entry links + private modified files)
└── vault/                                   # Human-browsable repo-grouped catalog (symlinks → store/trees/<latest>)
    ├── emilkowalski/
    │   └── skills/
    │       ├── animate -> ../../../store/trees/<digest>
    │       └── choreograph -> ../../../store/trees/<digest>
    ├── gitlab.com/org/repo/
    │   └── my-skill -> ../../../../store/trees/<digest>
    └── _local/
        └── custom-skill -> ../../store/trees/<digest>
```

### Active Project (`<project>/`)

```text
<project>/
├── .agents/
│   ├── skills-lock.json                     # Committed, machine-agnostic project lockfile
│   ├── .kask-state.json                     # Machine-local ownership & adapter link tracking (in .git/info/exclude)
│   ├── .kask.lock                           # Advisory concurrency lock (in .git/info/exclude)
│   └── skills/
│       ├── animate -> ~/.kask/store/trees/<pinned-digest>              # Flat link
│       └── emilkowalski -> ~/.kask/store/projections/<proj-digest>     # Router pack (or --manual projection)
├── .claude/skills/animate -> ../../.agents/skills/animate              # ONLY if Claude Code detected/configured
└── .cline/skills/animate -> ../../.agents/skills/animate               # ONLY if Cline detected/configured
```

- Managed symlink paths and `.agents/.kask-state.json` / `.agents/.kask.lock` are added as **exact path entries** to local `.git/info/exclude` (never mutating committed `.gitignore`, never hiding handwritten or `--copy`-vendored skills).
- `--copy` mode materializes a complete, self-contained, git-trackable skill directory inside `.agents/skills/<name>` (and copies or relative-links adapters as configured) that works with the vault completely absent.

---

## 3. Canonical Addressing & Tree Digest

### Addressing Syntax (`#` separates repo from skill)
- **Repo**: `owner/repo` (GitHub shorthand), `host/owner/repo`, full git URL (`https://...`, `git@...`), or local path (`./path`, `/abs/path`).
- **Skill**: `<repo>#<skill-name>` (e.g., `emilkowalski/skills#animate`).
- **Ref pinning**: `<repo>@<ref>` or `<repo>@<ref>#<skill-name>` (branch, tag, or commit SHA).
- **Shorthand resolution**:
  - `animate` or `emilkowalski#animate` resolves **only** when unambiguous in the local vault; otherwise fails with the matching candidates.
  - `emilkowalski/animate` is **never** guessed as a skill inside `emilkowalski/skills` — slash always means `owner/repo`.
- **Presets**: `@<preset-name>` (defined in `config.json`), expanded to concrete skill entries when written to `.agents/skills-lock.json`.

### Deterministic Tree Digest (`sha256`)
Computed over the skill directory's normalized file tree:
1. Walk all files/directories/symlinks recursively (ignoring `.git/` and `.DS_Store`).
2. Reject symlinks whose target escapes the skill root (security boundary).
3. Sort entries lexicographically by POSIX relative path.
4. Feed into SHA-256 per entry: `kind ("F" | "L")`, POSIX relative path, executable mode bit (`"1"` if user-exec `0o100`, else `"0"` for regular files), byte length, and **raw bytes** (or symlink target UTF-8 bytes). No blind LF normalization on binaries.

---

## 4. Schemas

### `config.json` (via `@crustjs/store` / JSON)
```jsonc
{
  "version": 1,
  "vaultDir": "~/.kask",
  "agents": {
    "mode": "auto",            // "auto" | "pinned"
    "pinned": [],              // explicit non-universal agent IDs when mode = "pinned"
    "disabled": []             // detected agents to ignore
  },
  "trust": {
    "mode": "warn",            // "open" | "warn" | "strict"
    "hosts": ["github.com"],
    "orgs": [],                // e.g. ["github.com/emilkowalski"]
    "repos": []                // e.g. ["github.com/getsentry/skills"]
  },
  "presets": {
    "frontend": ["emilkowalski/skills#animate", "vercel-labs/agent-skills#react-best-practices"]
  },
  "defaults": {
    "wholeRepoMode": "router", // "router" | "flat"
    "routerStrategy": "generate",
    "copy": false,
    "gitExclude": true
  }
}
```

### `vault-lock.json`
```jsonc
{
  "version": 1,
  "repos": {
    "github.com/emilkowalski/skills": {
      "source": "https://github.com/emilkowalski/skills.git",
      "host": "github.com",
      "owner": "emilkowalski",
      "repo": "skills",
      "ref": "main",
      "selection": "all",                 // "all" (follow new skills on update) | string[] (pinned subset)
      "detectedRouter": "ask-emil",       // optional detected upstream router skill name
      "availableSkills": ["animate", "ask-emil", "choreograph"],
      "skills": {
        "animate": {
          "name": "animate",
          "sourcePath": "skills/animate",
          "commitSha": "abc123...",
          "treeDigest": "sha256:...",
          "description": "...",
          "hasScripts": false,
          "hasNativeInvocationFeatures": false,
          "installedAt": "2026-12-09T09:00:00Z",
          "updatedAt": "2026-12-09T09:00:00Z"
        }
      }
    }
  }
}
```

### Project Lockfile (`.agents/skills-lock.json`)
Self-sufficient for `kask install --frozen` on a clean machine:
```jsonc
{
  "version": 1,
  "projectionVersion": 1,
  "entries": [
    {
      "id": "github.com/emilkowalski/skills#animate",
      "publicName": "animate",
      "kind": "skill",                    // "skill" | "pack"
      "mode": "flat",                     // "flat" | "manual" | "router"
      "delivery": "symlink",              // "symlink" | "copy"
      "source": {
        "type": "git",                    // "git" | "local"
        "locator": "https://github.com/emilkowalski/skills.git",
        "host": "github.com",
        "owner": "emilkowalski",
        "repo": "skills",
        "ref": "main",
        "commitSha": "abc123...",
        "sourcePath": "skills/animate"
      },
      "treeDigest": "sha256:..."
    },
    {
      "id": "github.com/emilkowalski/skills",
      "publicName": "emilkowalski",
      "kind": "pack",
      "mode": "router",
      "routerStrategy": "generate",       // "generate" | "upstream"
      "upstreamRouterSkill": null,
      "delivery": "symlink",
      "members": [
        {
          "name": "animate",
          "sourcePath": "skills/animate",
          "commitSha": "abc123...",
          "treeDigest": "sha256:...",
          "promoted": true                // also exposed top-level as flat entry
        }
      ],
      "source": {
        "type": "git",
        "locator": "https://github.com/emilkowalski/skills.git",
        "host": "github.com",
        "owner": "emilkowalski",
        "repo": "skills",
        "ref": "main"
      }
    }
  ]
}
```

### Local Machine State (`.agents/.kask-state.json`, git-excluded)
Records every destination path managed by `kask` in this checkout:
```jsonc
{
  "version": 1,
  "managed": {
    ".agents/skills/animate": {
      "entryId": "github.com/emilkowalski/skills#animate",
      "kind": "symlink",                  // "symlink" | "copy" | "projection"
      "target": "/home/user/.kask/store/trees/sha256-...",
      "treeDigest": "sha256:..."
    },
    ".claude/skills/animate": {
      "entryId": "github.com/emilkowalski/skills#animate",
      "kind": "symlink",
      "target": "../../.agents/skills/animate",
      "adapter": "claude-code",
      "createdDirs": [".claude/skills"]
    }
  }
}
```

---

## 5. Projections, Routers & Prompt-Box Discovery

### Per-Harness Capability Table
`kask` maintains an explicit capability map rather than assuming uniform behavior:
Classification follows each vendor's documented skill directories; re-verify against vendor docs when changing it.
- **Universal** (read `.agents/skills/` and `~/.agents/skills/` directly — never create secondary tool folders): `codex`, `opencode`, `gemini-cli`, `amp`, `github-copilot`, `cursor`, `windsurf` (Devin Desktop), `kiro-cli`, `zed`, `goose`, `openhands`, `qwen-code`, `junie`, `augment`.
- **Universal in projects, adapter globally** (`globalAdapter`): `antigravity` reads project `.agents/skills/` but global skills only from `~/.gemini/config/skills/`, so `-g` scope links there.
- **Non-universal** (require relative symlink `../../.agents/skills/<name>` ONLY when detected on machine or pinned):
  - `claude-code` (`.claude/skills`, global `$CLAUDE_CONFIG_DIR/skills` defaulting to `~/.claude/skills`, detect `~/.claude` or `$CLAUDE_CONFIG_DIR` + `claude` binary or settings, `/` picker, supports `disable-model-invocation` & `user-invocable`).
  - `cline`, `trae` (only behind an opt-in setting), `continue`.
- **Discovery notes tracked per harness**:
  - Claude Code: `/` prompt picker, depth-1 discovery, supports `disable-model-invocation: true`. Cursor also loads `.claude/skills/`, so Claude Code adapter links are visible to it too.
  - Codex: `$` prompt picker & `/skills`, `.agents/skills/`, supports `agents/openai.yaml` (`policy.allow_implicit_invocation: false`).
  - OpenCode: descends grouping directories and stops once a folder contains `SKILL.md` (compatible with router packs).
  - Gemini CLI: loads project skills only in trusted folders and finds `SKILL.md` at most one level deep (grouping directories are not descended).
  - T3 Code: delegates to active provider's skill discovery.
- CLI and MCP output always report **filesystem installation** separately from **harness prompt-picker behavior**.

### Safe Projection Rules (`--pack` and `--manual`)
- Projections live in immutable `~/.kask/store/projections/<sha256>/` (never mutating `~/.kask/store/trees/`).
- **Router Pack (`--pack=generate`, default for whole multi-skill repos)**:
  - Directory contains generated `SKILL.md` + `kask-skills/<member>/` (symlinked to each member's immutable tree, or copied in `--copy` mode) — using `kask-skills/` avoids colliding with any upstream `skills/` directory!
  - Generated `SKILL.md` acts as an explicit **navigator** listing each member's name, 1-line description, and exact relative path `./kask-skills/<name>/SKILL.md`.
  - Public name defaults to `<owner>` when repo is literally `skills` or `agent-skills` and unambiguous, otherwise `<owner>-<repo>`, persisted in `.agents/skills-lock.json` (`--name` overrides).
  - Warns when any sub-skill uses native invocation-only features (`context: fork`, `$ARGUMENTS`, `` !`...` ``) that direct file reading does not trigger, recommending flat/promoted activation for those skills.
- **Opt-in Upstream Router Pack (`--pack=upstream`)**:
  - Preserves the repo's detected router skill (e.g. `ask-emil`) verbatim and appends a fenced `<!-- kask:router-index -->` mapping member names to `./kask-skills/<name>/SKILL.md` (aborting cleanly if path collision exists). Preserves upstream behavior and frontmatter.
- **Manual Invocation Projection (`--manual`)**:
  - Links every untouched top-level file/directory (`references/`, `scripts/`, `assets/`, etc.) individually to the immutable skill tree.
  - Privately materializes `SKILL.md` (injecting `disable-model-invocation: true` while preserving all other frontmatter & body) and `agents/openai.yaml` (merging `policy.allow_implicit_invocation: false` while preserving unrelated keys and linking sibling files inside `agents/` individually so the vault tree is never touched).
  - Clearly notes which detected agents honor these flags (`claude-code`, `cursor`, `github-copilot`, `codex`) and which may still index descriptions.

### Incremental State Transitions
- **Vault incremental `add`**:
  - `kask add owner/repo -s a` creates `selection: ["a"]`.
  - `kask add owner/repo -s b` merges to `selection: ["a", "b"]` without mutating `a`'s pinned tree/commit (warns if upstream moved since `a` was fetched).
  - `kask add owner/repo` (or `--all`) upgrades `selection` to `"all"`.
- **Project incremental `use`**:
  - Individual `kask use owner/repo#a`, then `kask use owner/repo#b` stay **flat**.
  - Converting flat `a` + `b` → whole-repo router pack (`kask use owner/repo --pack`) **preserves `a` and `b` as `promoted`** so `/a` and `/b` don't vanish, unless `--no-promote` is explicitly passed.
  - While a pack is active: `kask use owner/repo#c` promotes `c` top-level; `--into-pack` adds `c` inside a scoped router pack.
  - `kask unuse`: clearly supports `--unpromote` (remove top-level promotion, keep in pack), `--from-pack` (remove member from router pack), or full deactivation of the skill/repo.

---

## 6. CLI Command Surface (CrustJS)

Built with `@crustjs/core@0.7.0`, `@crustjs/extensions@0.7.0`, `@crustjs/mcp@0.3.0`, `@crustjs/skills@0.7.0`, `@crustjs/store@0.6.0`, `@crustjs/prompts@0.4.0`, `@crustjs/style@0.5.0`, `@crustjs/progress@0.3.0`, `@crustjs/completion@0.7.0`, `@crustjs/testing@0.2.0`, `@crustjs/crust@0.7.0`.

| Command | Purpose | MCP? |
| --- | --- | --- |
| `kask add <source>` | Fetch repo or `-s <skill>` / `--pick` into vault (`--use`/`-u`, `-g`, `--copy`, `--flat`, `--pack`) | No |
| `kask list [group]` | List vault repos/skills (compact summaries) | `vault_list` |
| `kask search <query>` | Search vault names, descriptions, repos, tags | `vault_search` |
| `kask inspect <ref>` | Show frontmatter, files (`scripts/`, `references/`, `assets/`), digest, optional body | `vault_inspect` |
| `kask outdated [repo]` | Fast upstream update check (`git ls-remote`) | No |
| `kask update [repo]` | Update vault catalog (`--diff`, `--dry-run`, trust & scripts check); does NOT mutate pinned projects | No |
| `kask remove <ref>` | Remove repo/skill from vault catalog | No |
| `kask use <targets...>` | Activate vault skills/repos/`@preset` in project (`--pack`, `--flat`, `--manual`, `--copy`, `--no-promote`, `--into-pack`, `-g`) | `project_use` |
| `kask unuse <targets...>` | Deactivate skills/repos from project (`--unpromote`, `--from-pack`, `-g`) | `project_unuse` |
| `kask upgrade` | Advance active project's pinned digests to latest vault catalog & rebuild projections (`--diff`, `--dry-run`) | No |
| `kask install` | Restore project skills from `.agents/skills-lock.json` (`--frozen` for CI) | No |
| `kask status` | Show active project skills, modes, adapters, and drift vs vault | `project_status` |
| `kask suggest` | Scan project manifests (`package.json`, `Cargo.toml`, `pyproject.toml`, etc.) and match local vault | `project_suggest` |
| `kask doctor` | Single read-only diagnostic: spec compliance, dangling links, ownership conflicts, lock/projection drift (`--json`) | No |
| `kask agents` | Inspect detected coding agents; pin/disable adapters in `config.json` | No |
| `kask preset` | `list`, `set`, `remove` named presets in `config.json` | No |
| `kask vault restore` | Re-hydrate vault from `vault-lock.json` on a fresh machine | No |
| `kask gc` | Prune unreferenced immutable trees/projections from `~/.kask/store/` | No |
| `kask migrate` | Inventory-first migration from Vercel `.skill-lock.json`, Sentry `agents.toml`, and unmanaged `~/.agents/skills/` (`--dry-run`, `--apply`, `--clean-links`) | No |
| `kask setup` | Install bundled reroute skill (`--skills`), MCP config (`--mcp`), agent hooks (`--hooks`), shell shim (`--shell [zsh\|bash\|fish]`) | No |
| `kask mcp` | Serve MCP tools over stdio (`--allow-root <dir>` repeatable; defaults to launch `cwd`) | `mcp: false` |
| `kask hook-reroute` | Hidden internal hook handler for Claude Code, Cursor, Codex, Gemini CLI, OpenCode | `mcp: false` |

---

## 7. MCP Server Contract (`@crustjs/mcp`)

- Explicit 7-tool direct surface (`vault_list`, `vault_search`, `vault_inspect`, `project_status`, `project_use`, `project_unuse`, `project_suggest`) — bypassing Crust's default progressive wrapper so all 7 compact tools appear directly in `tools/list`.
- **Stdout hygiene**: All banners, spinners, prompts, and child `git`/`gh` stdout are strictly suppressed or captured — never written to `process.stdout` during MCP mode.
- **Authorization boundary**: `kask mcp` enforces `--allow-root <dir>` (repeatable, or `KASK_MCP_ALLOWED_ROOTS`, defaulting to server launch `cwd`). Every `projectDir` is canonicalized via `realpath` (including existing ancestor directories for new paths) and rejected if outside permitted roots.
- **Same-turn usability**: `project_use` returns structured paths, slash/dollar trigger names, and optional `includeContent: true` to return `SKILL.md` text for immediate use in the current turn (noting native invocation flags are still host-managed).
- **MCP annotations**: `readOnlyHint: true` on `vault_list`, `vault_search`, `vault_inspect`, `project_status`, `project_suggest`; `idempotentHint: true` on `project_use`, `project_unuse`.

---

## 8. Migration & Auto-Reroute

1. **Inventory-first `kask migrate`**:
   - Scans `~/.agents/.skill-lock.json`, project `skills-lock.json`, Sentry `agents.toml`/`agents.lock`, and unmanaged `~/.agents/skills/*`.
   - Imports observed unmanaged bytes into the immutable store as `_local/<name>` snapshots unless verified byte-identical to a lockfile/upstream tree (never guesses provenance by name alone).
   - Dry-run plan shows source, destination, conflicts, and proposed changes; preserves originals until explicit `--apply`; dangling symlink cleanup across every known agent's global skills dir (`~/.claude/skills`, `~/.cursor/skills`, etc.) is a separate confirmed step (`--clean-links`); repeatable/idempotent.
2. **Bundled `agentskills.io` skill** (shipped via `@crustjs/skills` `extras`):
   - `skills/kask-migrate-and-reroute/SKILL.md` + `references/command-mapping.md`.
   - Trigger-rich frontmatter (`name: kask-migrate-and-reroute`, `description` covering `npx skills`, `skills add/install/update/remove`, migrating `~/.agents/skills`).
3. **Multi-harness hooks (`kask setup --hooks`)** — only touches harnesses detected on machine:
   - Claude Code (`$CLAUDE_CONFIG_DIR/settings.json` `PreToolUse` matcher `Bash`), Cursor (`~/.cursor/hooks.json` `beforeShellExecution` with a command-regex `matcher`; responds with snake_case `permission`/`user_message`/`agent_message` and `permission: "ask"` when nothing matches, because Cursor blocks on schema-invalid responses), Codex (`$CODEX_HOME/hooks.json` `PreToolUse` matcher `Bash`; the user must trust it once via `/hooks`), Gemini CLI (`~/.gemini/settings.json` `BeforeTool` matcher `^run_shell_command$`), OpenCode 2.x only (`~/.config/opencode/plugins/kask-reroute.ts`: default export `{ id, setup }` registering `ctx.tool.hook("execute.before")` on the `shell` tool).
   - Re-running setup replaces a stale kask hook entry in place and never touches other hook entries.
   - MCP registration writes Claude Code's user config to `$CLAUDE_CONFIG_DIR/.claude.json` (default `~/.claude.json`) Codex's to `$CODEX_HOME/config.toml`, and OpenCode's to `mcp.servers.kask` (`type: "local"`, `command` array), removing any legacy V1 `mcp.kask` entry.
4. **Shell shim (`kask setup --shell [zsh|bash|fish]`)**:
   - Intercepts `npx|pnpx|bunx skills ...` (passing all other invocations straight through untouched), translates flags to `kask`, supports `KASK_BYPASS=1`.

---

## 9. Phased Build Plan & Acceptance Gates

### Phase 1 — Scaffold, Immutable Store, Vault, Linker & Core CLI
- Bun + TypeScript + CrustJS scaffold (`package.json`, `tsconfig.json`, `src/`).
- Spec parser/validator, deterministic raw-byte tree digest, immutable store (`~/.kask/store/trees/` & `projections/`), repo-grouped vault catalog, git/GitHub fetcher (with sparse/partial checkout, `GITHUB_TOKEN`/`gh` support, trust checks, `scripts/` detection).
- Self-sufficient project lockfile, local `.agents/.kask-state.json` ownership engine (`lstat` preflight, atomic staging, per-scope advisory locks), `.git/info/exclude` manager, custom `projectDir`-aware linker + agent detector.
- Core commands: `add`, `list`, `search`, `inspect`, `outdated`, `update` (`--diff`/`--dry-run`), `remove`, `use` (flat + generated router pack + `--copy` + promote/`--no-promote`), `unuse`, `upgrade`, `install` (`--frozen`), `status`, `doctor`, `agents`, `preset`, `vault restore`, `gc`.
- **Phase 1 Acceptance Gate (automated tests)**:
  1. Two projects sharing one vault pinned to different revisions of the same skill; updating one preserves the other's original Markdown **and binary asset bytes**.
  2. Recreating a project cleanly from `.agents/skills-lock.json` with an empty vault (`kask install --frozen`).
  3. Replacing a managed destination with a handwritten file/directory and confirming `kask` refuses the conflict without disturbing active entries.

### Phase 2 — MCP Server, Stack `suggest` & Inventory-First `migrate`
- `@crustjs/mcp` direct 7-tool stdio server with `--allow-root` `realpath` enforcement and zero stdout pollution.
- Real stdio MCP protocol integration tests (`initialize` → `tools/list` → valid `tools/call` → error/boundary `tools/call`).
- `suggest` stack scanner (`package.json`, `Cargo.toml`, `pyproject.toml`, `go.mod`, config files → local vault matches, CLI + MCP).
- Inventory-first `migrate` (Vercel, Sentry, unmanaged flat dirs, `--dry-run`, `--apply`, `--clean-links`).

### Phase 3 — Bundled Reroute Skill, Multi-Harness Hooks, Shell Shims, `--manual` & Upstream Router
- Spec-compliant `skills/kask-migrate-and-reroute/SKILL.md` + `references/command-mapping.md`, wired into `@crustjs/skills` `extras`.
- `kask hook-reroute` + `kask setup` (`--skills`, `--mcp`, `--hooks`, `--shell [zsh|bash|fish]`).
- `--manual` projection wrappers (`disable-model-invocation: true` + `agents/openai.yaml` YAML-preserving merge) and opt-in `--pack=upstream`.
- End-to-end packaging verification via `crust build`, full test suite, and live CLI + MCP verification.
