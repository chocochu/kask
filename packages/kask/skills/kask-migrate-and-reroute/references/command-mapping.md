# Legacy Skills CLI to `kask` Command Mapping

Use this reference whenever translating instructions written for Vercel's `skills` CLI (`npx skills`, `pnpx skills`, `bunx skills`) or Sentry's `dotagents` into `kask`.

## Vercel `skills` CLI Mapping

| Legacy Command | Equivalent `kask` Command | Notes |
| --- | --- | --- |
| `npx skills add <owner>/<repo>` | `kask add <owner>/<repo>` | Downloads into passive `~/.kask/` vault only (no global pollution). Add `--use` (`-u`) to activate in the current project. |
| `npx skills add <owner>/<repo> --skill <name>` | `kask add <owner>/<repo> -s <name>` | Repeatable `-s`; merges subset into vault without mutating previously pinned skills. |
| `npx skills add <owner>/<repo> -g` | `kask add <owner>/<repo> --use -g` | Explicit opt-in for global `~/.agents/skills/` activation. |
| `npx skills add <owner>/<repo> --copy` | `kask add <owner>/<repo> --use --copy` | Materializes self-contained, git-trackable directories inside `.agents/skills/`. |
| `npx skills install` | `kask install --frozen` | Reproduces exact pinned trees from `.agents/skills-lock.json`, even with an empty vault. |
| `npx skills list` | `kask status` / `kask list` | `kask status` inspects active project skills & drift; `kask list` lists the passive vault. |
| `npx skills find <query>` | `kask search <query>` | Searches local vault names, descriptions, repos, and tags. |
| `npx skills check` | `kask outdated` | Fast upstream revision check via `git ls-remote`. |
| `npx skills update` | `kask update --diff` + `kask upgrade` | `kask update` refreshes vault snapshots without mutating pinned projects; `kask upgrade` advances a project's pins. |
| `npx skills remove <name>` | `kask unuse <name>` / `kask remove <ref>` | `unuse` removes from a project; `remove` removes from the vault catalog (`kask gc` prunes unreferenced store trees). |

## Sentry `dotagents` Mapping

| Legacy Concept / Command | Equivalent `kask` Command | Notes |
| --- | --- | --- |
| `agents.toml` / `agents.lock` | `.agents/skills-lock.json` | Self-sufficient machine-agnostic lockfile with exact `commitSha`, `sourcePath`, and raw-byte `treeDigest`. |
| `dotagents install` | `kask install --frozen` | Restores pinned skill trees cleanly on CI or a fresh machine. |
| Existing `agents.toml` migration | `kask migrate --dry-run` → `kask migrate --apply` | Scans Sentry `agents.toml`/`agents.lock`, Vercel `.skill-lock.json`, and unmanaged `~/.agents/skills/*` without guessing provenance. |

## Advanced `kask` Activation Modes

- **Router pack (default for whole multi-skill repos)**: `kask use owner/repo --pack` (or `--pack=upstream` to preserve a detected upstream router skill verbatim).
- **Flat activation**: `kask use owner/repo#skill` or `kask use owner/repo --flat`.
- **Promote / pack membership**:
  - `kask use owner/repo --pack` preserves previously active flat skills as top-level promoted entries unless `--no-promote` is passed.
  - `kask use owner/repo#extra --into-pack` adds a skill inside the router pack without promoting it top-level.
  - `kask unuse owner/repo#skill --unpromote` removes top-level promotion while keeping the skill inside the router pack.
  - `kask unuse owner/repo#skill --from-pack` removes the member from the router pack.
- **Manual invocation**: `kask use owner/repo#skill --manual` builds an immutable wrapper setting `disable-model-invocation: true` in `SKILL.md` and `policy.allow_implicit_invocation: false` in `agents/openai.yaml` without touching vault trees.

## Bypassing Reroute Shims / Hooks

If you intentionally need to invoke the legacy CLI directly, prefix the command with `KASK_BYPASS=1`:

```sh
KASK_BYPASS=1 npx skills --help
```
