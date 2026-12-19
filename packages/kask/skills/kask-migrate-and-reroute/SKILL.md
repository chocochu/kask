---
name: kask-migrate-and-reroute
description: "Reroute legacy npx skills, pnpx skills, bunx skills, skills CLI, and Sentry dotagents commands to kask, migrate existing ~/.agents/skills, .skill-lock.json, or agents.toml setups into kask's passive vault, and configure kask reroute hooks or shell shims. Use this skill whenever docs, workflows, or a user reference npx skills / skills add / dotagents, ask to migrate legacy global skills or clean dangling agent symlinks, or want to install kask reroute hooks and shell shims."
---

# kask — Migrate & Reroute

Replace legacy `npx|pnpx|bunx skills` and Sentry `dotagents` commands with `kask`, keeping `~/.agents/skills/` clean by fetching into the passive vault (`~/.kask/`) and activating per project.

## Quick Command Reroute

Translate legacy invocations directly using these defaults:

| Legacy Command | Use `kask` Instead |
| --- | --- |
| `npx skills add owner/repo` | `kask add owner/repo` (add `--use` to activate in current project) |
| `npx skills add owner/repo --skill foo -y` | `kask add owner/repo -s foo` |
| `npx skills add owner/repo -g` | `kask add owner/repo --use -g` (only when global was explicitly requested) |
| `npx skills add owner/repo --copy` | `kask add owner/repo --use --copy` |
| `npx skills install` / `dotagents install` | `kask install --frozen` (or `kask add <source>` when a source argument is given) |
| `npx skills list` | `kask status` (project) or `kask list` (vault) |
| `npx skills find <query>` | `kask search <query>` |
| `npx skills check` | `kask outdated` |
| `npx skills update` | `kask update --diff` (vault only), then `kask upgrade --diff` per project |
| `npx skills remove <name>` | `kask unuse <name>` (from project) or `kask remove <ref>` (from vault catalog) |

The same mapping applies to `pnpx`, `bunx`, `pnpm dlx`, `bun x`, `yarn dlx`, `npm exec`, and bare `skills` invocations.

## Migration Workflow (Plan → Validate → Execute)

Never delete existing directories or guess upstream provenance. Follow this sequence:

- [ ] **Step 1: Inventory without writing**: `kask migrate --dry-run` (pass `--project <dir>` when migrating a repo with `agents.toml` or project-local skills; pass `--json` when parsing programmatically).
- [ ] **Step 2: Review every item's action**:
  - `verified-existing` / `already-in-vault`: byte-identical `treeDigest` already in vault — no action needed.
  - `import-local`: observed bytes will be snapshotted into `~/.kask/store/trees/` and cataloged as `_local/<name>` (originals stay untouched on disk).
  - `skip-external`: symlink owned by an external CLI (points outside `~/.agents/`, `~/.kask/`, and, for project skills, the `--project` directory) — left untouched by default.
  - `conflict` / `skip-invalid`: resolve manually before importing.
- [ ] **Step 3: Import unmanaged skills**: `kask migrate --apply` (add `--include-external` only if the user explicitly wants externally managed CLI symlinks snapshotted).
- [ ] **Step 4: Clean dangling legacy symlinks separately**: `kask migrate --clean-links` (removes broken symlinks under `~/.claude/skills`, `~/.cursor/skills`, etc.; never removes live links).
- [ ] **Step 5: Verify**: run `kask list` and `kask doctor` (pass `-g` when verifying global scope from `$HOME`).

## Ongoing Reroute Setup (Hooks & Shell Shim)

Preview exact config files before writing:

```sh
kask setup --all --dry-run                       # preview bundled skills, MCP, and hooks
kask setup --all --allow-root <workspace-dir>    # apply for detected or pinned agents only
kask setup --shell [zsh|bash|fish]               # print shell shim (detects $SHELL if omitted; add --write to edit rc file)
```

In an interactive terminal, bare `kask setup` walks through selecting components, shows the dry-run file list, and asks for confirmation before modifying disk.

## Gotchas

- **Never guess provenance**: `kask migrate` intentionally imports unverified skills under `_local/<name>` by observed bytes instead of trusting names in `.skill-lock.json` or `agents.toml`. Only exact `treeDigest` matches bind to an upstream vault repo.
- **Pass explicit flags in non-interactive shells**: Bare `kask migrate` and bare `kask setup` open interactive prompts in a TTY. Without a TTY (or with `--json`), bare `kask migrate` only dry-runs and bare `kask setup` fails with `INVALID_ARGS`; in agent runs or scripts, always pass `--dry-run`, `--apply`, `--clean-links`, or explicit `setup` target flags.
- **Drop `-y` from `npx skills add`**: `kask add` rejects it (`PARSE`: Unknown flag). `kask add` never prompts without a TTY or with `--json` (without `-s` it fetches the whole repo); in a TTY it offers a skill picker for multi-skill repos unless `-s` or `--all` is passed.
- **Global and activation flags on `kask add`**: `kask add <repo>` alone populates only the passive vault and rejects activation-only flags (`--copy`, `--pack`, `--pack-strategy`, `--flat`, `--manual`, `--name`, `--project`, `--force`) unless `--use` or `-g` is passed. Passing `-g` / `--global` implies `--use` and activates globally—use `kask add <repo> --use -g` (or `kask add <repo> -g`) only when the user actually wants global activation.
- **`skills remove` means `kask unuse` by default**: Translate `npx skills remove <name>` to `kask unuse <name>` (project deactivation) unless the user asks to delete the skill from the vault catalog (`kask remove <ref>`).
- **Codex hook trust step**: After `kask setup --hooks` writes `$CODEX_HOME/hooks.json`, the user must approve the hook once inside Codex via `/hooks`.
- **Bypass escape hatch**: Only when the user explicitly insists on running the legacy CLI directly, prefix the command with `KASK_BYPASS=1` (e.g. `KASK_BYPASS=1 npx skills add owner/repo`).

## References

- Read `references/command-mapping.md` when translating uncommon flags (`-a`/`--agent`, `--all`), migrating from Sentry `dotagents` (`agents.toml` / `agents.lock`), or debugging hook/shim configuration paths for Claude Code, Cursor, Codex, Gemini CLI, OpenCode, zsh, bash, or fish.
