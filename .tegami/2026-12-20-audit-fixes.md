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
- Re-running `kask use <repo>` as a router pack (`--pack`, `--pack=upstream`, the default router mode, or MCP `project_use`) no longer replaces that repo's `--name` aliases and `--manual` wrappers with promoted members under their upstream names. They stay as their own entries, and their skills join the pack unpromoted.
- `kask use <repo>#<skill> --manual` on a promoted router pack member now unpromotes it, so the manual wrapper is actually projected instead of the plain skill. Re-running `kask use <repo>` as a pack also repairs lockfiles where an earlier version left such a member promoted.
- `kask unuse <repo>#<skill>` (and MCP `project_unuse`) no longer fails with `AMBIGUOUS_REF` when a router pack member also has a `--name` alias or `--manual` wrapper. It removes the skill everywhere: the alias or wrapper and its pack membership. The alias's or wrapper's public name (`kask unuse <alias>`) removes only that entry, and `--unpromote` / `--from-pack` now change only the pack membership and keep the alias. When a target matches different skills, the error lists each candidate with its kind (skill, manual skill, pack member) and names the exact `kask unuse` command for each.
- A malformed `~/.kask/config.json` (invalid JSON, a non-object root, or a wrong `version` / `vaultDir` type) now fails with `INVALID_SCHEMA`, like every other kask state file, instead of `PARSE` or `VALIDATION`, which are reserved for CLI usage errors. The error names the file and says to fix it or delete it to reset settings to defaults; `kask config path` and `kask implode` keep working.
