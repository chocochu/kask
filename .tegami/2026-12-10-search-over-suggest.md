---
packages:
  "@chocockc/kask": minor
---

## Search replaces suggest

- **Breaking:** removed `kask suggest` and the `project_suggest` MCP tool. Its manifest heuristics were less accurate than an agent reading the project itself; agents should read the project, then call `vault_search` with several terms. `kask mcp` now serves 6 tools.
- `kask search` and `vault_search` now also search `SKILL.md` bodies (exact terms, weighted below names, tags, and descriptions).
- Search results include `matchedTerms` and, for body hits, a one-line `snippet`. `kask search` shows the snippet for body-only hits.
- Skills already active in a project are flagged: `vault_search` takes an optional `projectDir` and returns `active`; `kask search` marks active skills in the current project (or `--project <dir>`).
