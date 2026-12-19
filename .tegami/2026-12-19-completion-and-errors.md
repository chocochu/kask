---
packages:
  "@chocockc/kask": patch
---

## `kask completion` sets up tab completion for you

Run `kask completion` in a terminal: it asks which shell you use, shows the line it will add, and with your OK adds tab completion to `~/.zshrc`, `~/.bashrc` (or your existing `~/.bash_profile`, `~/.bash_login`, or `~/.profile` on macOS), or `~/.config/fish/completions/kask.fish`. Re-running it is safe, concurrent edits during confirmation are preserved, and an existing hand-written setup is left alone. Use `kask completion <shell> --write` from scripts. Piped output (`source <(kask completion zsh)`, `kask completion fish > file`) still prints the script, and `kask implode` now removes what `kask completion` added. zsh and bash load the script on the first Tab after `kask`, as fish does, so completion adds nothing to shell startup and stays current after upgrades. It also works on macOS's built-in bash 3.2, and the zsh setup starts `compinit -i` if nothing else has.

## Clearer errors in the terminal

In a terminal, errors now show the problem on one line and the fix on the next, with commands highlighted and paths shortened to `~/…` or relative to the current directory. Mistyped commands suggest the closest match instead of listing every command, and usage errors point to the command's `--help`. Piped and `--json` output keep their one-line format, hint included.
