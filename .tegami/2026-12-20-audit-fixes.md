---
packages:
  "@chocockc/kask": patch
---

## Fixes

- `kask skills install|uninstall|repair` now default to the current project, including `--all`, which used to link into `~/.agents/skills` without asking. Run from the home directory, they fail with `INVALID_ARGS`; pass `--scope global` (or use `kask setup --skills`) to manage global links. With `--json` they now print the resulting links on stdout instead of nothing.
- The MCP `project_use` tool now uses your `defaults.copy` setting when `copy` is omitted, the same way the CLI does.
- `kask use <repo>#<skill> --name <alias>` now exposes the skill under the alias while its repository's router pack is active, instead of ignoring `--name`. `--into-pack` with a `--name` that would rename the active pack, and `--manual --into-pack`, now fail with a clear error.
- Deactivating the last skill now removes the empty adapter folders kask created (such as `.claude/skills`), whatever order skills are deactivated in.
- `kask add <domain>@<ref>` (e.g. `cloudflare.com@v1`) now explains that well-known skills are pinned by their published digest.
- `kask self-update` and `kask implode` recognize kask installed as a project dependency and point you to that project's package manager.
- Without a TTY, `kask add <multi-skill repo>` with no `-s`, `#skill`, or `--all` now notes on stderr that it added every skill and that `kask update` will follow new upstream skills.
