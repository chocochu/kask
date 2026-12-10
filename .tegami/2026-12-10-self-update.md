---
packages:
  "@chocockc/kask": patch
---

## Add `kask self-update`

`kask self-update` updates kask to the latest npm release using the package manager it was installed with (npm, pnpm, Bun, or Yarn global installs). Pass `--dry-run` to preview the detected install method and command. Runs through `npx`, source checkouts, and project-local installs fail with `SELF_UPDATE_FAILED` and a hint on how to update instead.
