---
packages:
  "@chocockc/kask": patch
---

### Clean up dangling Codex skill links

- `kask migrate` now scans Codex's legacy `~/.codex/skills` directory (or `$CODEX_HOME/skills`), so `--clean-links` removes dangling symlinks there too.
- Relative links inside a symlinked agent directory, such as a `~/.codex` managed by dotfiles, are no longer mistaken for dangling links.
- `kask gc` now lists each pruned entry by skill name and points to `kask migrate --clean-links` when agent skill folders contain broken links.
