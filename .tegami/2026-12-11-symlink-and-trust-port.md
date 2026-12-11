---
packages:
  "@chocockc/kask": patch
---

## Fixes

- `kask add`, `kask update`, and `kask migrate` now reject skills containing a symlink whose target is missing or loops, instead of storing a broken link. Skills already pinned in a lockfile still install.
- `trust.hosts`, `trust.orgs`, and `trust.repos` entries without a port now match the same host on any port (for example `git.example.com` trusts `git.example.com:8443`). Entries with a port match only that port, including for git URLs.
