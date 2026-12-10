---
packages:
  "@chocockc/kask": patch
---

## `kask add` accepts skills whose folder name differs from their `name`

Skills are now added under the `name` their `SKILL.md` declares, even when the source folder is named differently (for example, `skills/react-best-practices` declaring `vercel-react-best-practices`), matching `npx skills`. Previously kask skipped these as invalid, so `kask add vercel-labs/agent-skills` found 5 of its 9 skills. Projected folders in `.agents/skills/` are still named after the skill, and `kask add` notes each renamed folder and warns when two folders declare the same name.
