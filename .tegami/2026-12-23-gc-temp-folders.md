---
packages:
  "@chocockc/kask": patch
---

### Clean up abandoned temp folders

- `kask gc` now also removes temporary download and staging folders that interrupted runs left behind more than a day ago.
- `kask gc` now reports how much disk space it freed, or would free with `--dry-run`.
