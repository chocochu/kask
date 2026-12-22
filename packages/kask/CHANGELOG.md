## @chocockc/kask@0.6.2

### Clean up abandoned temp folders

- `kask gc` now also removes temporary download and staging folders that interrupted runs left behind more than a day ago.
- `kask gc` now reports how much disk space it freed, or would free with `--dry-run`.

## @chocockc/kask@0.6.1

### Clean up dangling Codex skill links

- `kask migrate` now scans Codex's legacy `~/.codex/skills` directory (or `$CODEX_HOME/skills`), so `--clean-links` removes dangling symlinks there too.
- Relative links inside a symlinked agent directory, such as a `~/.codex` managed by dotfiles, are no longer mistaken for dangling links.
- `kask gc` now lists each pruned entry by skill name and points to `kask migrate --clean-links` when agent skill folders contain broken links.

## @chocockc/kask@0.6.0

### Dynamic shell tab completion

- Shell tab completion for Bash, Zsh, Fish, and PowerShell now dynamically completes local vault skills, repositories, and `@presets` for `kask use`; matching vault skills, repositories, owners, and preset names for `inspect`, `remove`, `list`, `update`, `outdated`, and `preset`; scope- and flag-aware active targets (`-g`/`--global`, `--project`, `--from-pack`, `--unpromote`) for `kask unuse`; setting keys for `kask config`; and adapter IDs for `kask agents`.
- Completions read local `~/.kask/` and `.agents/skills-lock.json` files directly via CrustJS's hidden `__complete` hook with no network calls. Existing `kask completion --write` loaders pick up updates automatically on the next shell session; manually saved static completion files should be regenerated.
- Fixed `resolveVaultRef` and `kask unuse` to accept exact vault repository keys with dotless hosts (such as SSH config aliases), prevented `kask unuse --from-pack` and `--unpromote` from matching or removing standalone skills, and preferred exact top-level `publicName` matches in `kask unuse` when another skill shares the same underlying name under a `--name` alias.

## @chocockc/kask@0.5.2

### Improvements

- `kask add`, `kask update`, and `kask migrate` now accept skills whose `SKILL.md` frontmatter `description` exceeds 1,024 Unicode characters with a non-strict spec warning instead of skipping them, keeping upstream files untouched in `~/.kask/store/trees/` and surfacing warnings in `kask doctor` for active top-level skills (flat, promoted, `--name` alias, and `--manual`). Existing vaults report stale git skill inventories on `kask outdated` and `kask vault auto`, and refresh them on `kask update` or `kask vault auto --apply` (`discoveryVersion: 3`).
- Repetitive per-skill frontmatter and `scripts/` warnings in a single repository are now grouped into concise summary lines during `kask add` and `kask update`.
- Model-visible skill summaries in MCP `vault_list` / `vault_search`, router pack indexes (`--pack=generate` and `--pack=upstream`), and `skills-lock.json` pack member summaries now cap rendered descriptions at 1,024 characters while keeping full descriptions indexed for search and returned by `kask inspect` / `vault_inspect`.
- `kask mcp` now caches deterministic SEP-2640 manifest rejections on immutable store trees and logs each rejection warning once instead of repeating it on every `skills/list` call.

## @chocockc/kask@0.5.1

### Fixes

- `kask skills install|uninstall|repair` now default to the current project, including `--all`, which used to link into `~/.agents/skills` without asking. Run from the home directory, they fail with `INVALID_ARGS`; pass `--scope global` (or use `kask setup --skills`) to manage global links. With `--json` they now print the resulting links on stdout instead of nothing.
- The MCP `project_use` tool now uses your `defaults.copy` setting when `copy` is omitted, the same way the CLI does.
- `kask use <repo>#<skill> --name <alias>` now exposes the skill under the alias while its repository's router pack is active, instead of ignoring `--name`. `--into-pack` with a `--name` that would rename the active pack, and `--manual --into-pack`, now fail with a clear error.
- Deactivating the last skill now removes the empty adapter folders kask created (such as `.claude/skills`), whatever order skills are deactivated in.
- `kask add <domain>@<ref>` (e.g. `cloudflare.com@v1`) now explains that well-known skills are pinned by their published digest.
- `kask self-update` and `kask implode` recognize kask installed as a project dependency and point you to that project's package manager.
- Without a TTY, `kask add <multi-skill repo>` with no `-s`, `#skill`, or `--all` now notes on stderr that it added every skill and that `kask update` will follow new upstream skills.
- Re-running `kask use <repo>` as a router pack (`--pack`, `--pack=upstream`, the default router mode, or MCP `project_use`) no longer replaces that repo's `--name` aliases and `--manual` wrappers with promoted members under their upstream names. They stay as their own entries, and their skills join the pack unpromoted.
- `kask use <repo>#<skill> --manual` on a promoted router pack member now unpromotes it, so the manual wrapper is actually projected instead of the plain skill. Re-running `kask use <repo>` as a pack also repairs lockfiles where an earlier version left such a member promoted.
- `kask unuse <repo>#<skill>` (and MCP `project_unuse`) no longer fails with `AMBIGUOUS_REF` when a router pack member also has a `--name` alias or `--manual` wrapper. It removes the skill everywhere: the alias or wrapper and its pack membership. The alias's or wrapper's public name (`kask unuse <alias>`) removes only that entry, and `--unpromote` / `--from-pack` now change only the pack membership and keep the alias. When a target matches different skills, the error lists each candidate with its kind (skill, manual skill, pack member) and names the exact `kask unuse` command for each.
- A malformed `~/.kask/config.json` (invalid JSON, a non-object root, or a wrong `version` / `vaultDir` type) now fails with `INVALID_SCHEMA`, like every other kask state file, instead of `PARSE` or `VALIDATION`, which are reserved for CLI usage errors. The error names the file and says to fix it or delete it to reset settings to defaults; `kask config path` and `kask implode` keep working.

## @chocockc/kask@0.5.0

### `kask completion` sets up tab completion for you

Run `kask completion` in a terminal: it asks which shell you use, shows the line it will add, and with your OK adds tab completion to `~/.zshrc`, `~/.bashrc` (or your existing `~/.bash_profile`, `~/.bash_login`, or `~/.profile` on macOS), or `~/.config/fish/completions/kask.fish`. Re-running it is safe, concurrent edits during confirmation are preserved, and an existing hand-written setup is left alone. Use `kask completion <shell> --write` from scripts. Piped output (`source <(kask completion zsh)`, `kask completion fish > file`) still prints the script, and `kask implode` now removes what `kask completion` added. zsh and bash load the script on the first Tab after `kask`, as fish does, so completion adds nothing to shell startup and stays current after upgrades. It also works on macOS's built-in bash 3.2, and the zsh setup starts `compinit -i` if nothing else has.

### Clearer errors in the terminal

In a terminal, errors now show the problem on one line and the fix on the next, with commands highlighted and paths shortened to `~/…` or relative to the current directory. Mistyped commands suggest the closest match instead of listing every command, and usage errors point to the command's `--help`. Piped and `--json` output keep their one-line format, hint included.

### Skills over MCP (`io.modelcontextprotocol/skills` / SEP-2640)

`kask mcp` now serves Agent Skills natively through the MCP Skills Extension alongside its 6 direct tools, supporting both MCP `2025-11-25` (`initialize`) and `2026-07-28` (`server/discover` and `subscriptions/listen` notifications).

- Control what `skills/list` and `resources/list` advertise with `--skills <bundled|active|vault|all>` or `KASK_MCP_SKILLS` (defaults to `bundled`; vault skills remain lazily readable via `skills/get` and `resources/read`, and `kask mcp config --skills <mode>` writes the flag into generated client configs).
- Enforces `--allow-root` containment (including ancestor-symlink checks on copied skills and SHA-256 verification of projection backing trees), dotfile filtering, `SKILL_LIMITS` bounds, live refresh after external vault or project changes, and clean shutdown on a single `SIGINT` or `SIGTERM`.

### Update notifications and CrustJS 0.13 upgrades

- In interactive terminals, `kask` now checks npm at most once every 24 hours (cached in `~/.kask/update-notifier.json`, cleaned up by `kask implode`) and shows a one-time notice on `stderr` when a newer `@chocockc/kask` version is available. Set `NO_UPDATE_NOTIFIER=1` to disable checks; CI, piped output, `--json`, `mcp`, `hook-reroute`, `completion`, `self-update`, `implode`, and `help` stay silent automatically.
- Upgraded to CrustJS 0.13 and MCP SDK 2.6, adding file locking on `config.json` writes, pure `--json` stderr hygiene across commands, and fixes for `kask config schema --json` and `kask self-update --dry-run` when already up to date.
- Bare `kask skills` now displays help instead of installing immediately; use `kask skills install --all` or `kask setup --skills` to install bundled skills.

## @chocockc/kask@0.4.2

### Add `kask implode`

`kask implode` uninstalls kask. It removes the MCP entries, reroute hooks, and shell shims written by `kask setup`, skill links that point into the vault (globally and in known projects), and `~/.kask`, then uninstalls the CLI with the package manager that installed it. It lists everything and asks before changing anything; pass `--dry-run` to preview or `--yes` for non-interactive runs. Lockfiles are kept, so `kask install` restores a project's skills after reinstalling.

### Live TTY progress across CLI commands

- **Crust progress indicators on stderr**: Commands now display live spinners (`@crustjs/progress` `spinner`), determinate progress bars (`progress`), and multi-source progress groups (`progressGroup`) in interactive terminals, while keeping `stdout` strictly clean for command output and piping.
- **Quiet where it counts**: Progress is automatically suppressed under `--json`, non-TTY pipes, `CI`, `TERM=dumb`, `kask mcp`, `kask hook-reroute`, and `kask setup --shell <shell>`, and delayed (`120ms`) on fast local reads/writes (`list`, `search`, `inspect`, `config`, `preset`, `mcp config`) so instant commands never emit duplicate status lines.
- **Accurate outcomes, redaction & cancellation**: Partial failures (`doctor`, `outdated`, `vault auto`, `well-known` downloads, `migrate --clean-links`) report accurate error counts and symbols, URL credentials and query strings are redacted from progress text, and `SIGINT`/`AbortSignal` cancels multi-step mutations (`remove`, `gc`, `migrate`, `self-update`, `implode`, `vault auto --interval`) cleanly before subsequent steps run.

## @chocockc/kask@0.4.1

### Improvements

- **Faster Git & well-known fetches**: `kask update` skips full repository fetches when upstream `HEAD` is unchanged and trees are healthy; `kask vault restore` and `kask install --frozen` deduplicate pinned skills by digest and share per-repo bare fetches; `kask outdated`, `kask update`, and well-known index probing/downloads run with bounded concurrency; `gh auth token` is cached per auth context with negative caching and abort isolation.
- **Glob selectors & `--exclude` on `kask add`**: Support glob patterns (`*`, `?`, `[]`, `{a,b}`) in `--skill`/`-s` and `--exclude`, persisting exclusions for whole-repo updates while preserving explicit selections under `--pick`.
- **New `kask config` command**: Inspect and update `~/.kask/config.json` via `list`/`ls`, `get`, `set` (with `--empty`), `unset`, `path`, and `schema` (JSON Schema export).
- **Interactive & CLI polish**: Added `Ctrl+P`/`Ctrl+N` navigation in interactive prompts, clearer GitHub HTTPS vs. SSH authentication error hints, and non-blocking TTY prompt suppression under `--json`.

### Fixes

- **Well-known `Accept-Encoding: identity` retry**: Retry well-known artifact downloads once with `Accept-Encoding: identity` on `DIGEST_MISMATCH` to recover from proxy/CDN recompression.
- **Antigravity detection**: Fixed false positives/negatives across Antigravity config layouts and kept global-only adapter linking strictly scoped to global mode.
- **Terminal escape sanitization**: Sanitize ANSI/OSC/control sequences across human-facing CLI output, spinners, errors, and unknown-command diagnostics while keeping `--json` and MCP output raw.
- **Discovery, frontmatter & immutability hardening**: Tolerate leading HTML comments/blank lines and unquoted colons in `SKILL.md` frontmatter (surfacing active-skill warnings in `kask doctor`), align catalog-directory discovery (`skills/dist/`, `skills/target/`, root `skills` repos) between Git and local scans, quote YAML-ambiguous generated router names, protect immutable store trees against case-variant collisions (`Kask-Skills/`, `Agents/`, lowercase `skill.md`), and enforce strict trust on Git HTTP redirects (`http.followRedirects=false`) and `Object.hasOwn` key lookups.

## @chocockc/kask@0.4.0

### Features

- **Hardened no-checkout Git fetching**: `kask add`, `kask update`, `kask install --frozen`, and `kask vault restore` now fetch commits into an isolated temporary bare Git repository (`git init --bare` + `git fetch --no-tags`) and stream only relevant skill blobs out of the object database via `git --literal-pathspecs ls-tree -r -z` and `git cat-file --batch`, without ever populating a Git working tree. Repo-local Git environment variables and conflicting pathspec variables are stripped, hooks and templates are neutralized, commit SHA pins are verified against the resolved commit, case/Unicode/symlink-ancestor path collisions and `.git` variants (`.GIT`, `.git.`, `git~N`, HFS+ ignorable characters) are rejected before writing.
- **Expanded agent harness catalog (27 agents)**: Added built-in detection, trigger prefixes (`/skill:<name>` for Pi, Oh My Pi, and Kimi), manual-mode metadata, and capability entries for Pi Coding Agent (`pi`), Oh My Pi (`oh-my-pi`), Factory Droid CLI (`factory-droid`), Devin CLI (`devin`), Grok Build CLI (`grok-build`), Kimi Code CLI (`kimi`), Kilo Code CLI (`kilo`), and Hermes Agent (`hermes`, universal in projects and global-adapter under `$HERMES_HOME/skills/`). Global-only adapters (`antigravity`, `hermes`) now honor `agents.mode === "pinned"` across `use -g`, `setup --skills`, `status -g`, and `agents --configure`.
- **Periodic vault update runner (`kask vault auto`)**: Added `kask vault auto [repo]` for vault-only update checks and updates (`--apply`, `--diff`, `--allow-untrusted`, `--interval <duration>`). Runs a single pass by default (returning one JSON object under `--json`), loops continuously with O(1)-memory NDJSON streaming only when `--interval` is passed, never modifies pinned project lockfiles, and skips plain non-git local folders.

### Migration Notes

- **Raw Git blob hashing & Git LFS**: Because skills are now extracted directly from Git tree objects rather than a checked-out working tree, `.gitattributes` working-tree conversions (`eol=crlf`, `ident`, `working-tree-encoding`), `core.autocrlf`, and Git LFS smudge filters are no longer applied—Git LFS files arrive as their raw pointer text. Tree hashing also now skips `.DS_Store` case-insensitively and rejects/ignores `.git` variants (`.GIT`, `.git.`, `git~N`, HFS+ ignorable characters). Existing `.agents/skills-lock.json` entries pinned for repositories relying on those filters (or created on Windows with `core.autocrlf=true`) may report `DIGEST_MISMATCH` during `kask install --frozen` or `kask vault restore`; run `kask update` and `kask upgrade` to re-pin against deterministic raw Git blob digests.
- **Windows symlinks**: On Windows without Developer Mode or symlink privileges, symlink entries in a Git skill fall back to plain text files containing the target path, which hash differently from POSIX symlinks. Enable Windows Developer Mode to reproduce cross-platform lockfiles containing symlinks instead of re-pinning from Windows.

## @chocockc/kask@0.3.2

### Fixes

- Support subpath well-known Agent Skills discovery URLs (such as `https://craftwork.design/skills/swiftui-pro`, single-segment non-git `http(s)://` URLs, and direct subpath `/.well-known/agent-skills/` or `/.well-known/skills/` URLs) across `add`, `use`, `unuse`, `outdated`, `update`, `upgrade`, `install --frozen`, `vault restore`, `doctor`, and router packs.
- For non-known-git-host `http(s)://` URLs without `.git`, `@ref`, or credentials, `kask add` probes `<url>/.well-known/agent-skills/index.json` (and `/.well-known/skills/index.json`) before falling back to `git clone`, while enforcing strict trust allowlists and subpath artifact scoping before network access.

## @chocockc/kask@0.3.1

### Fixes

- `kask add`, `kask update`, and `kask migrate` now reject skills containing a symlink whose target is missing or loops, instead of storing a broken link. Skills already pinned in a lockfile still install.
- `trust.hosts`, `trust.orgs`, and `trust.repos` entries without a port now match the same host on any port (for example `git.example.com` trusts `git.example.com:8443`). Entries with a port match only that port, including for git URLs.

## @chocockc/kask@0.3.0

### Add skills from well-known discovery sites

`kask add <domain>` (or `https://<domain>`) installs skills that sites publish at `/.well-known/agent-skills/index.json`, following the [Agent Skills Discovery RFC](https://github.com/cloudflare/agent-skills-discovery-rfc) v0.2.0.

- Downloads only the selected skills and rejects artifacts whose SHA-256 differs from the index digest.
- Unpacks `.tar.gz` and `.zip` skill archives, refusing path traversal, escaping symlinks, hard links, and oversized payloads.
- Pins skills by their published digest; `skills-lock.json` records the artifact URL so `kask install --frozen` works on a clean machine.
- `kask outdated` and `kask update` compare index digests and reuse unchanged skills without downloading them again.
- Falls back to legacy v0.1.0 indexes at `/.well-known/skills/` with a warning.

## @chocockc/kask@0.2.0

### Search replaces suggest

- **Breaking:** removed `kask suggest` and the `project_suggest` MCP tool. Its manifest heuristics were less accurate than an agent reading the project itself; agents should read the project, then call `vault_search` with several terms. `kask mcp` now serves 6 tools.
- `kask search` and `vault_search` now also search `SKILL.md` bodies (exact terms, weighted below names, tags, and descriptions).
- Search results include `matchedTerms` and, for body hits, a one-line `snippet`. `kask search` shows the snippet for body-only hits.
- Skills already active in a project are flagged: `vault_search` takes an optional `projectDir` and returns `active`; `kask search` marks active skills in the current project (or `--project <dir>`).

## @chocockc/kask@0.1.1

### `kask add` asks which skills to add

In an interactive terminal, adding a multi-skill repository without `-s`, `#skill`, or `--all` now asks whether to add every skill (same as `--all`, following new skills on `kask update`) or choose skills in a fuzzy picker. Scripts, CI, and `--json` runs still add every skill without asking.

### Cleaner interactive output

- `add`, `list`, and `search` show one aligned line per skill with descriptions trimmed to the terminal width, instead of full descriptions and tree digests.
- `use` shows how to invoke each activated skill in one compact block instead of a prompt-picker line per skill per agent.
- `status` drops the per-agent discovery notes and digest column, and `outdated` shows short commits.
- `add`, `update`, `outdated`, `install`, and `vault restore` show a spinner while they fetch (interactive terminals only; `--json` output is unchanged).

### `kask list` and `kask search` collapse identical skills

When several repositories in your vault ship byte-identical copies of a skill, `kask list` and `kask search` now show it once and note the other sources (`also in owner/repo`). In `kask list`, repository headers say how many of their skills are already listed above; in `kask search`, `--limit` counts distinct skills. `--json` output still returns every entry.

### Add `kask self-update`

`kask self-update` updates kask to the latest npm release using the package manager it was installed with (npm, pnpm, Bun, or Yarn global installs). Pass `--dry-run` to preview the detected install method and command. Runs through `npx`, source checkouts, and project-local installs fail with `SELF_UPDATE_FAILED` and a hint on how to update instead.

### `kask add` accepts skills whose folder name differs from their `name`

Skills are now added under the `name` their `SKILL.md` declares, even when the source folder is named differently (for example, `skills/react-best-practices` declaring `vercel-react-best-practices`), matching `npx skills`. Previously kask skipped these as invalid, so `kask add vercel-labs/agent-skills` found 5 of its 9 skills. Projected folders in `.agents/skills/` are still named after the skill, and `kask add` notes each renamed folder and warns when two folders declare the same name.
