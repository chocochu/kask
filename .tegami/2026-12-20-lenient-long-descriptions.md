---
packages:
  "@chocockc/kask": patch
---

## Improvements

- `kask add`, `kask update`, and `kask migrate` now accept skills whose `SKILL.md` frontmatter `description` exceeds 1,024 Unicode characters with a non-strict spec warning instead of skipping them, keeping upstream files untouched in `~/.kask/store/trees/` and surfacing warnings in `kask doctor` for active top-level skills (flat, promoted, `--name` alias, and `--manual`). Existing vaults report stale git skill inventories on `kask outdated` and `kask vault auto`, and refresh them on `kask update` or `kask vault auto --apply` (`discoveryVersion: 3`).
- Repetitive per-skill frontmatter and `scripts/` warnings in a single repository are now grouped into concise summary lines during `kask add` and `kask update`.
- Model-visible skill summaries in MCP `vault_list` / `vault_search`, router pack indexes (`--pack=generate` and `--pack=upstream`), and `skills-lock.json` pack member summaries now cap rendered descriptions at 1,024 characters while keeping full descriptions indexed for search and returned by `kask inspect` / `vault_inspect`.
- `kask mcp` now caches deterministic SEP-2640 manifest rejections on immutable store trees and logs each rejection warning once instead of repeating it on every `skills/list` call.
