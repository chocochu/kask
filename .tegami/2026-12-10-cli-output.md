---
packages:
  "@chocockc/kask": patch
---

## Cleaner interactive output

- `add`, `list`, and `search` show one aligned line per skill with descriptions trimmed to the terminal width, instead of full descriptions and tree digests.
- `use` shows how to invoke each activated skill in one compact block instead of a prompt-picker line per skill per agent.
- `status` drops the per-agent discovery notes and digest column, and `outdated` shows short commits.
- `add`, `update`, `outdated`, `install`, and `vault restore` show a spinner while they fetch (interactive terminals only; `--json` output is unchanged).
