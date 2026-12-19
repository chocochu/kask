---
packages:
  "@chocockc/kask": minor
---

## Skills over MCP (`io.modelcontextprotocol/skills` / SEP-2640)

`kask mcp` now serves Agent Skills natively through the MCP Skills Extension alongside its 6 direct tools, supporting both MCP `2025-11-25` (`initialize`) and `2026-07-28` (`server/discover` and `subscriptions/listen` notifications).

- Control what `skills/list` and `resources/list` advertise with `--skills <bundled|active|vault|all>` or `KASK_MCP_SKILLS` (defaults to `bundled`; vault skills remain lazily readable via `skills/get` and `resources/read`, and `kask mcp config --skills <mode>` writes the flag into generated client configs).
- Enforces `--allow-root` containment (including ancestor-symlink checks on copied skills and SHA-256 verification of projection backing trees), dotfile filtering, `SKILL_LIMITS` bounds, live refresh after external vault or project changes, and clean shutdown on a single `SIGINT` or `SIGTERM`.

## Update notifications and CrustJS 0.13 upgrades

- In interactive terminals, `kask` now checks npm at most once every 24 hours (cached in `~/.kask/update-notifier.json`, cleaned up by `kask implode`) and shows a one-time notice on `stderr` when a newer `@chocockc/kask` version is available. Set `NO_UPDATE_NOTIFIER=1` to disable checks; CI, piped output, `--json`, `mcp`, `hook-reroute`, `completion`, `self-update`, `implode`, and `help` stay silent automatically.
- Upgraded to CrustJS 0.13 and MCP SDK 2.6, adding file locking on `config.json` writes, pure `--json` stderr hygiene across commands, and fixes for `kask config schema --json` and `kask self-update --dry-run` when already up to date.
- Bare `kask skills` now displays help instead of installing immediately; use `kask skills install --all` or `kask setup --skills` to install bundled skills.
