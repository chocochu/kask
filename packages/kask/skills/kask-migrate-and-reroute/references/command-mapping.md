# Legacy CLI Mapping, `dotagents` Migration & Reroute Internals

## Vercel `skills` Flag-by-Flag Mapping

| Legacy Command / Flag | `kask` Equivalent | Notes |
| --- | --- | --- |
| `npx skills add <owner>/<repo>` | `kask add <owner>/<repo>` | Fetches into passive `~/.kask/` vault only. Add `--use` (`-u`) to activate in the current project. |
| `--skill <name>` / `-s <name>` | `-s <name>` | Repeatable (names or globs); merges subset into vault without moving previously pinned skills in the same repo. |
| `--all` | `--all` | Fetches all skills and tracks newly added upstream skills on `kask update`. |
| `-y` / `--yes` (on `skills add`) | *(omit)* | `kask add` rejects `-y`. It never prompts without a TTY or with `--json`; in a TTY it prompts for a missing `<source>`, with `--pick`, or for a multi-skill repo without `-s` / `--all`. |
| `-a <agent>` / `--agent <agent>` | *(omit)* | `kask` auto-detects installed agents and links only needed non-universal adapters. Override persistently via `kask agents --pin <id>` / `--disable <id>` / `--mode pinned`. |
| `-g` / `--global` | `--use -g` (or `-g`) | Explicit opt-in for global `~/.agents/skills/` activation (`-g` on `kask add` implies `--use`). |
| `--copy` | `--use --copy` | Materializes git-trackable copied directories under `.agents/skills/` (omitted from `.git/info/exclude`). Activation-only flags on `kask add` require `--use` or `-g`. |
| `npx skills install` / `npx skills install <source>` | `kask install --frozen` / `kask add <source>` | Bare `install` reproduces exact pinned trees from `.agents/skills-lock.json`; with a positional source it fetches via `kask add`. |
| `npx skills list` / `list -g` | `kask status` / `kask list` / `kask status -g` | `status` inspects active scope & drift; `list` lists the passive vault. |
| `npx skills find <query>` | `kask search <query>` | Searches local vault names, descriptions, repos, tags, and `SKILL.md` bodies via MiniSearch. |
| `npx skills check` | `kask outdated` | Checks upstream commits via `git ls-remote` without downloading trees. |
| `npx skills update` | `kask update --diff` + `kask upgrade --diff` | `update` refreshes vault catalog only; `upgrade` advances a project's pins. |
| `npx skills remove <name>` | `kask unuse <name>` / `kask remove <ref>` | `unuse` deactivates from a project; `remove` deletes from vault catalog (`kask gc` prunes unreferenced store trees). |

## Sentry `dotagents` Migration

| `dotagents` Concept / Command | `kask` Equivalent | Notes |
| --- | --- | --- |
| `agents.toml` / `agents.lock` | `.agents/skills-lock.json` | Self-sufficient lockfile pinning `commitSha`, `sourcePath`, and raw-byte `treeDigest`. |
| `dotagents install` | `kask install --frozen` | Reproducible restore on CI or clean machines without pre-populating `~/.kask/`. |
| Migrating an existing `agents.toml` project | `kask migrate --dry-run --project <dir>` → `kask migrate --apply --project <dir>` | Inventories `agents.toml`, `agents.lock`, Vercel `.skill-lock.json`, and unmanaged skill directories without guessing provenance. |

## Reroute Hooks & Shell Shim Paths

`kask setup --hooks` writes only for detected or pinned (non-disabled) agents, replaces stale kask entries, and preserves other settings (JSONC comments kept). Hooks match `npx`, `pnpx`, `bunx`, `pnpm dlx`, `bun x`, `yarn dlx`, `npm exec`, and bare `skills` calls to `add`, `install`/`i`, `update`, `remove`/`rm`, `find`/`search`, `list`/`ls`, and `check`. The hook command is `npx -y @chocockc/kask hook-reroute ...` when kask runs from a package-runner cache instead of `PATH`:

| Agent | Config File Written | Hook Event / Entry |
| --- | --- | --- |
| `claude-code` | `~/.claude/settings.json` (or `$CLAUDE_CONFIG_DIR/settings.json`) | `hooks.PreToolUse` (`matcher: "Bash"`) → `kask hook-reroute --agent claude-code` |
| `cursor` | `~/.cursor/hooks.json` | `hooks.beforeShellExecution` → `kask hook-reroute --agent cursor` |
| `codex` | `$CODEX_HOME/hooks.json` (default `~/.codex/hooks.json`) | `hooks.PreToolUse` (`matcher: "Bash"`) → `kask hook-reroute --agent codex` (approve once in `/hooks`) |
| `gemini-cli` | `~/.gemini/settings.json` | `hooks.BeforeTool` (`matcher: "^run_shell_command$"`) → `kask hook-reroute --agent gemini-cli` |
| `opencode` | `$XDG_CONFIG_HOME/opencode/plugins/kask-reroute.ts` | `tool.hook("execute.before")` on `shell` tool |

The shell shim wraps only `npx`, `pnpx`, and `bunx` (same subcommands); other invocations, or all of them when `kask` is not on `PATH`, pass through. `kask setup --shell [zsh|bash|fish] --write` (shell detected from `$SHELL` if omitted) upserts a fenced block (`# >>> kask shell shim` … `# <<< kask shell shim`):

- `zsh`: `$ZDOTDIR/.zshrc` (defaults to `~/.zshrc`)
- `bash`: on macOS the first existing of `~/.bash_profile`, `~/.bash_login`, `~/.profile`, `~/.bashrc` (defaults to `~/.bash_profile`); elsewhere `~/.bashrc`
- `fish`: `$XDG_CONFIG_HOME/fish/conf.d/kask.fish` (defaults to `~/.config/fish/conf.d/kask.fish`)

## Bypassing Hooks and Shell Shims

Prefix any single command with `KASK_BYPASS=1` (or export `KASK_BYPASS=1`) to allow the legacy CLI through both hooks and shell shims:

```sh
KASK_BYPASS=1 npx skills add owner/repo
```
