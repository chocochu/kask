---
packages:
  "@chocockc/kask": patch
---

## `kask list` and `kask search` collapse identical skills

When several repositories in your vault ship byte-identical copies of a skill, `kask list` and `kask search` now show it once and note the other sources (`also in owner/repo`). In `kask list`, repository headers say how many of their skills are already listed above; in `kask search`, `--limit` counts distinct skills. `--json` output still returns every entry.
