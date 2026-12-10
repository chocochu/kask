---
packages:
  "@chocockc/kask": patch
---

## `kask add` asks which skills to add

In an interactive terminal, adding a multi-skill repository without `-s`, `#skill`, or `--all` now asks whether to add every skill (same as `--all`, following new skills on `kask update`) or choose skills in a fuzzy picker. Scripts, CI, and `--json` runs still add every skill without asking.
