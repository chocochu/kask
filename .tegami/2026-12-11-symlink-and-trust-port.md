---
packages:
  "@chocockc/kask": patch
---

## Fixes

- Skills containing a symlink whose target is missing or loops are now rejected with `SPEC_INVALID` instead of being stored with a broken link.
- `trust.hosts`, `trust.orgs`, and `trust.repos` entries without a port now match the same host on any port (for example `git.example.com` trusts `git.example.com:8443`). Entries with a port still match only that port.
