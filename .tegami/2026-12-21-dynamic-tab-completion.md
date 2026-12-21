---
packages:
  "@chocockc/kask": minor
---

## Dynamic shell tab completion

- Shell tab completion for Bash, Zsh, Fish, and PowerShell now dynamically completes local vault skills, repositories, and `@presets` for `kask use`; matching vault skills, repositories, owners, and preset names for `inspect`, `remove`, `list`, `update`, `outdated`, and `preset`; scope- and flag-aware active targets (`-g`/`--global`, `--project`, `--from-pack`, `--unpromote`) for `kask unuse`; setting keys for `kask config`; and adapter IDs for `kask agents`.
- Completions read local `~/.kask/` and `.agents/skills-lock.json` files directly via CrustJS's hidden `__complete` hook with no network calls. Existing `kask completion --write` loaders pick up updates automatically on the next shell session; manually saved static completion files should be regenerated.
- Fixed `resolveVaultRef` and `kask unuse` to accept exact vault repository keys with dotless hosts (such as SSH config aliases), prevented `kask unuse --from-pack` and `--unpromote` from matching or removing standalone skills, and preferred exact top-level `publicName` matches in `kask unuse` when another skill shares the same underlying name under a `--name` alias.
