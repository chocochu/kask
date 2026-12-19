# Router Packs, Adapters, Filesystem Contracts & MCP Tools

## Router Pack Lifecycle

Multi-skill repositories default to a router pack when activated whole (`kask use <repo>`, or explicitly `--pack`; set by `defaults.wholeRepoMode` / `defaults.routerStrategy` in `config.json`). Members live inside `<pack>/kask-skills/<member>/` behind a single top-level `SKILL.md`.

| Operation | Command | Effect |
| --- | --- | --- |
| Pack whole repo (generated navigator) | `kask use owner/repo --pack` | Creates generated router `SKILL.md`; keeps previously active flat skills from that repo promoted top-level; `--name` aliases and `--manual` wrappers stay as their own entries. |
| Pack and fold existing flat skills | `kask use owner/repo --pack --no-promote` | Folds previously active flat skills into `kask-skills/` and removes their top-level links. |
| Pack with upstream router verbatim | `kask use owner/repo --pack=upstream` | Preserves detected upstream router skill verbatim and appends a fenced member index (aborts if the router skill already contains a `kask-skills` entry or no router was detected). |
| Add a skill inside pack only | `kask use owner/repo#skill --into-pack` | Adds member to the pack without creating a top-level symlink (creates a generated pack if none is active). |
| Promote an existing pack member | `kask use owner/repo#skill` | Promotes the member top-level while keeping it in the pack. |
| Expose a pack member under an alias | `kask use owner/repo#skill --name <alias>` | Adds a top-level alias projection (replacing any upstream-named promotion); the member stays in the pack. `--into-pack` rejects a `--name` that differs from the active pack's name. |
| Drop top-level promotion only | `kask unuse owner/repo#skill --unpromote` | Removes top-level symlink; keeps member inside the pack. |
| Remove member from pack | `kask unuse owner/repo#skill --from-pack` | Removes member from the pack (and removes the pack if empty); a `--name` alias or `--manual` wrapper stays. |
| Remove only an alias or wrapper | `kask unuse <public-name>` | Removes the top-level `--name` alias or `--manual` wrapper; the member stays in the pack. |
| Remove a skill everywhere | `kask unuse owner/repo#skill` | Removes the skill's top-level entry (alias or wrapper included) and its pack membership. |
| Switch pack to flat skills | `kask use owner/repo --flat` | Replaces the pack with individual top-level skill entries. |

Notes:
- `--manual` cannot be combined with `--pack` or `--into-pack`, and `--pack` cannot be combined with `--flat`.
- Skills using native invocation-only features (`context: fork`, `$ARGUMENTS` or `$1`/`$2`, `` !`...` ``) emit a warning when folded into a router pack because agents only trigger those features on top-level skills. Keep such skills promoted or flat.

## Agent Adapters & Capability Boundaries

Universal agents (23 total: `codex`, `opencode`, `gemini-cli`, `cursor`, `github-copilot`, `antigravity`, `amp`, `windsurf`, `kiro-cli`, `zed`, `goose`, `openhands`, `qwen-code`, `junie`, `augment`, `pi`, `oh-my-pi`, `factory-droid`, `devin`, `grok-build`, `kimi`, `kilo`, `hermes`) read `.agents/skills/` directly — kask creates **zero** extra project folders for them.

Non-universal adapters are symlinked (`<adapter>/skills/<name>` -> `../../.agents/skills/<name>`) only when detected on this machine or pinned in `~/.kask/config.json`:

| Agent ID | Project Dir | Global Dir | `--manual` Mechanism |
| --- | --- | --- | --- |
| `claude-code` | `.claude/skills` | `~/.claude/skills` (or `$CLAUDE_CONFIG_DIR/skills`) | `disable-model-invocation: true` |
| `cline` | `.cline/skills` | `~/.cline/skills` | — |
| `trae` | `.trae/skills` | `~/.trae/skills` | — |
| `continue` | `.continue/skills` | `~/.continue/skills` | — |

Global exceptions: `antigravity` (global `~/.gemini/config/skills`) and `hermes` (global `~/.hermes/skills` or `$HERMES_HOME/skills`) read `.agents/skills/` in projects, and receive global symlinks on `-g` and `kask setup --skills` when detected or pinned (honoring `agents.mode`, `--pin`, and `--disable`).

Override adapter detection when needed:

```sh
kask agents --all                              # inspect all 27 supported agents
kask agents --pin claude-code --mode pinned    # link only pinned adapters
kask agents --disable cline                    # suppress an auto-detected adapter
```

## Filesystem & Ownership Contracts

- `~/.kask/store/trees/sha256-<digest>/` and `~/.kask/store/projections/sha256-<digest>/` are immutable. Never edit files inside them.
- `<project>/.agents/skills-lock.json` is committed and self-sufficient for `kask install --frozen`.
- `<project>/.agents/.kask-state.json` and `<project>/.agents/.kask.lock` are local-only and added to `.git/info/exclude` (while `defaults.gitExclude` is `true`, the default).
- Symlinked skills (and adapter links) are added as exact paths to `.git/info/exclude`. Copied skills (`--copy`) are excluded from `.git/info/exclude` so git tracks them.
- `kask` never writes to `.gitignore`.

## Direct MCP Tools & Skills over MCP (`kask mcp`)

Server flags: `kask mcp [--allow-root <dir>...] [--skills <bundled|active|vault|all>]` (or env `KASK_MCP_ALLOWED_ROOTS`, delimited by the PATH separator or commas, and `KASK_MCP_SKILLS`; explicit `--allow-root` wins; `--allow-root` defaults to server launch `cwd` unless `cwd` is `$HOME` or `/`, which are rejected as project scopes).

### MCP Skills Extension (`io.modelcontextprotocol/skills`, SEP-2640)

- `skills/list` and `resources/list` expose skills according to `--skills`: `bundled` (default: `skill://kask/SKILL.md` and `skill://kask-migrate-and-reroute/SKILL.md`), `active` (bundled + active project skills including promoted pack members in allowed roots and in known or MCP-observed projects inside them), `vault` (all conforming vault skills), or `all` (bundled + active + vault). `active` and `all` emit `notifications/resources/list_changed` after MCP `project_use`/`project_unuse`.
- Every SEP-2640-conforming vault skill (`skill://vault/<repoKey>/<skillName>/SKILL.md`) and active project projection (`skill://active/<projectSlug>/<publicName>/SKILL.md`, where `<projectSlug>` is `<basename>-<8-char-hash>`) within `SKILL_LIMITS` (512 files / 16 MiB, dotfiles skipped) is lazily addressable via `skills/get`, `resources/read`, and `resources/directory/read` (`directoryRead: true`) regardless of `--skills`. Unaliased flat active skills and pack members matching the current vault digest reuse their canonical `skill://vault/...` URI; aliases (`--name`), `--manual`, `--pack`, drifted pins, and copies whose store tree is missing use `skill://active/...`. Non-conforming skills omit `skillUri` and remain readable via `vault_inspect`.

### Direct Tools

| Tool | Input Parameters | Returns / Behavior |
| --- | --- | --- |
| `vault_list` | `group?: string` | Compact summary of vault skills (`id`, `name`, `repoKey`, `skillUri`, `description`, `treeDigest`, `hasScripts`, `hasNativeInvocationFeatures`). |
| `vault_search` | `query: string`, `limit?: integer` (1–100, default 20), `projectDir?: string` | Ranked matches across names, tags, descriptions, repos, and `SKILL.md` bodies (terms OR-combined; metadata matches are prefix/fuzzy, body matches exact). Each match has `skillUri`, `matchedFields`, `matchedTerms`, an optional body `snippet`, and `active` when `projectDir` is passed. |
| `vault_inspect` | `ref: string`, `includeBody?: boolean` (default `false`) | Metadata, `skillUri`, `treeDigest`, `commitSha`, file inventory (`scripts`, `references`, `assets`), and optional `SKILL.md` body. |
| `project_status` | `projectDir?: string` | Active managed entries (with `skillUri`), drift, linked adapters, external unmanaged entries, and host prompt picker triggers. |
| `project_use` | `targets: string[]`, `projectDir?: string`, `mode?: "auto"\|"flat"\|"pack"\|"manual"` (default `auto`), `packStrategy?: "generate"\|"upstream"`, `copy?: boolean` (default `defaults.copy`), `noPromote?: boolean`, `intoPack?: boolean`, `name?: string`, `includeContent?: boolean` | Activates targets and returns `filesystem` (installed entries with `skillUri`), `agentPromptPickers`, `warnings`, and (when `includeContent: true`) `contents` map of `SKILL.md` text for immediate same-turn use. |
| `project_unuse` | `targets: string[]`, `projectDir?: string`, `unpromote?: boolean`, `fromPack?: boolean` | Deactivates targets and returns `deactivated` and `removedPaths`. |
