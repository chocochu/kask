import { existsSync } from "node:fs";
import { join } from "node:path";

import { expandTilde, getHomeDir } from "../core/paths";
import type { RuntimeEnv } from "../types";
import { resolveXdgConfigHome } from "./fs";

export type ShellKind = "zsh" | "bash" | "fish";

export const SHELL_MARKER_START = "# >>> kask shell shim";
export const SHELL_MARKER_END = "# <<< kask shell shim";

export function detectUserShell(env: RuntimeEnv = process.env) {
  const shellEnv = (env.SHELL ?? "").toLowerCase();

  if (shellEnv.endsWith("/fish") || shellEnv.includes("fish")) return "fish" as const;

  if (shellEnv.endsWith("/bash") || shellEnv.includes("bash")) return "bash" as const;

  return "zsh" as const;
}

export function generateShellShim(shell: ShellKind) {
  if (shell === "fish") {
    return `# kask shell shim for fish — intercepts \`npx|pnpx|bunx skills ...\` (bypass with KASK_BYPASS=1)
function __kask_dispatch_add
  set -l out add
  set -l global_flag 0
  set -l copy_flag 0
  set -l use_flag 0
  set -l i 1
  while test $i -le (count $argv)
    set -l a $argv[$i]
    switch $a
      case -y --yes
      case -g --global
        set global_flag 1
      case -u --use
        set use_flag 1
      case --copy
        set copy_flag 1
      case -a --agent
        while test (math $i + 1) -le (count $argv)
          set -l nxt $argv[(math $i + 1)]
          if string match -rq '^[A-Za-z0-9][A-Za-z0-9-]*$' -- $nxt
            set i (math $i + 1)
          else
            break
          end
        end
      case --skill -s
        set out $out -s
        if test (math $i + 1) -le (count $argv)
          set i (math $i + 1)
          set out $out $argv[$i]
        end
      case '*'
        set out $out $a
    end
    set i (math $i + 1)
  end
  if test $global_flag -eq 1
    set out $out --use -g
  else if test $use_flag -eq 1; or test $copy_flag -eq 1
    set out $out --use
  end
  if test $copy_flag -eq 1
    set out $out --copy
  end
  kask $out
end

function __kask_dispatch_skills
  if test (count $argv) -eq 0
    return 125
  end
  set -l sub $argv[1]
  set -l rest $argv[2..-1]
  switch $sub
    case add
      __kask_dispatch_add $rest
    case install i
      set -l has_pos 0
      set -l i 1
      while test $i -le (count $rest)
        set -l a $rest[$i]
        switch $a
          case -a --agent
            while test (math $i + 1) -le (count $rest)
              set -l nxt $rest[(math $i + 1)]
              if string match -rq '^[A-Za-z0-9][A-Za-z0-9-]*$' -- $nxt
                set i (math $i + 1)
              else
                break
              end
            end
          case -s --skill
            set i (math $i + 1)
          case '-*'
          case '*'
            set has_pos 1
            break
        end
        set i (math $i + 1)
      end
      if test $has_pos -eq 1
        __kask_dispatch_add $rest
      else
        kask install --frozen
      end
    case find search
      set -l out
      for a in $rest
        if test "$a" != "-y"; and test "$a" != "--yes"
          set out $out $a
        end
      end
      kask search $out
    case list ls
      if contains -- -g $rest; or contains -- --global $rest
        kask status -g
      else
        kask list
      end
    case check
      set -l out
      for a in $rest
        if test "$a" != "-y"; and test "$a" != "--yes"; and test "$a" != "-g"; and test "$a" != "--global"
          set out $out $a
        end
      end
      kask outdated $out
    case update
      set -l out
      for a in $rest
        if test "$a" != "-y"; and test "$a" != "--yes"; and test "$a" != "-g"; and test "$a" != "--global"
          set out $out $a
        end
      end
      kask update --diff $out
    case remove rm
      set -l out
      set -l i 1
      while test $i -le (count $rest)
        set -l a $rest[$i]
        switch $a
          case -y --yes
          case -a --agent
            while test (math $i + 1) -le (count $rest)
              set -l nxt $rest[(math $i + 1)]
              if string match -rq '^[A-Za-z0-9][A-Za-z0-9-]*$' -- $nxt
                set i (math $i + 1)
              else
                break
              end
            end
          case '*'
            set out $out $a
        end
        set i (math $i + 1)
      end
      kask unuse $out
    case '*'
      return 125
  end
end

function __kask_runner_shim
  set -l runner $argv[1]
  set -l args $argv[2..-1]
  if test "$KASK_BYPASS" = "1"; or not command -q kask
    command $runner $args
    return $status
  end
  set -l i 1
  while test $i -le (count $args)
    set -l a $args[$i]
    switch $a
      case -p --package -c --call --prefix --cwd
        set i (math $i + 2)
      case '--*' '-*'
        set i (math $i + 1)
      case '*'
        break
    end
  end
  if test $i -le (count $args); and string match -rq '^skills(@.*)?$' -- $args[$i]
    set -l next (math $i + 1)
    __kask_dispatch_skills $args[$next..-1]
    set -l rc $status
    if test $rc -ne 125
      return $rc
    end
  end
  command $runner $args
end

function npx --wraps npx
  __kask_runner_shim npx $argv
end
function pnpx --wraps pnpx
  __kask_runner_shim pnpx $argv
end
function bunx --wraps bunx
  __kask_runner_shim bunx $argv
end
`;
  }

  return `# kask shell shim for ${shell} — intercepts \`npx|pnpx|bunx skills ...\` (bypass with KASK_BYPASS=1)
__kask_has_positional() {
  while [ "$#" -gt 0 ]; do
    case "$1" in
      -a|--agent)
        shift
        while [ "$#" -gt 0 ]; do
          case "$1" in
            -*|*/*|*.*) break ;;
            *) shift ;;
          esac
        done
        ;;
      -s|--skill)
        shift
        [ "$#" -gt 0 ] && shift
        ;;
      -*) shift ;;
      *) return 0 ;;
    esac
  done
  return 1
}

__kask_dispatch_add() {
  local args=()
  local global_flag=0
  local copy_flag=0
  local use_flag=0
  while [ "$#" -gt 0 ]; do
    case "$1" in
      -y|--yes) shift ;;
      -g|--global) global_flag=1; shift ;;
      -u|--use) use_flag=1; shift ;;
      --copy) copy_flag=1; shift ;;
      -a|--agent)
        shift
        while [ "$#" -gt 0 ]; do
          case "$1" in
            -*|*/*|*.*) break ;;
            *) shift ;;
          esac
        done
        ;;
      --skill|-s) args+=(-s); shift; [ "$#" -gt 0 ] && { args+=("$1"); shift; } ;;
      *) args+=("$1"); shift ;;
    esac
  done
  if [ "$global_flag" -eq 1 ]; then
    args+=(--use -g)
  elif [ "$use_flag" -eq 1 ] || [ "$copy_flag" -eq 1 ]; then
    args+=(--use)
  fi
  if [ "$copy_flag" -eq 1 ]; then
    args+=(--copy)
  fi
  kask add ${'${args[@]+"${args[@]}"}'}
}

__kask_dispatch_skills() {
  if [ "$#" -eq 0 ]; then
    return 125
  fi
  local sub="$1"
  shift
  case "$sub" in
    add)
      __kask_dispatch_add "$@"
      ;;
    install|i)
      if __kask_has_positional "$@"; then
        __kask_dispatch_add "$@"
      else
        kask install --frozen
      fi
      ;;
    find|search)
      local out=()
      local a
      for a in "$@"; do
        case "$a" in -y|--yes) ;; *) out+=("$a") ;; esac
      done
      kask search ${'${out[@]+"${out[@]}"}'}
      ;;
    list|ls)
      local is_global=0
      local a
      for a in "$@"; do
        case "$a" in -g|--global) is_global=1 ;; esac
      done
      if [ "$is_global" -eq 1 ]; then
        kask status -g
      else
        kask list
      fi
      ;;
    check)
      local out=()
      local a
      for a in "$@"; do
        case "$a" in -y|--yes|-g|--global) ;; *) out+=("$a") ;; esac
      done
      kask outdated ${'${out[@]+"${out[@]}"}'}
      ;;
    update)
      local out=()
      local a
      for a in "$@"; do
        case "$a" in -y|--yes|-g|--global) ;; *) out+=("$a") ;; esac
      done
      kask update --diff ${'${out[@]+"${out[@]}"}'}
      ;;
    remove|rm)
      local out=()
      while [ "$#" -gt 0 ]; do
        case "$1" in
          -y|--yes) shift ;;
          -a|--agent)
            shift
            while [ "$#" -gt 0 ]; do
              case "$1" in
                -*|*/*|*.*) break ;;
                *) shift ;;
              esac
            done
            ;;
          *) out+=("$1"); shift ;;
        esac
      done
      kask unuse ${'${out[@]+"${out[@]}"}'}
      ;;
    *) return 125 ;;
  esac
}

__kask_runner_shim() {
  local runner="$1"
  shift
  if [ "${"${KASK_BYPASS:-0}"}" = "1" ] || ! command -v kask >/dev/null 2>&1; then
    command "$runner" "$@"
    return $?
  fi
  local orig=("$@")
  while [ "$#" -gt 0 ]; do
    case "$1" in
      -p|--package|-c|--call|--prefix|--cwd)
        shift
        [ "$#" -gt 0 ] && shift
        ;;
      -*) shift ;;
      *) break ;;
    esac
  done
  case "${"${1:-}"}" in
    skills|skills@*)
      shift
      local rc=0
      __kask_dispatch_skills "$@" || rc=$?
      if [ "$rc" -ne 125 ]; then
        return "$rc"
      fi
      ;;
  esac
  command "$runner" ${'${orig[@]+"${orig[@]}"}'}
}

function npx { __kask_runner_shim npx "$@"; }
function pnpx { __kask_runner_shim pnpx "$@"; }
function bunx { __kask_runner_shim bunx "$@"; }
`;
}

export function getShellRcPath(shell: ShellKind, env: RuntimeEnv = process.env) {
  const home = getHomeDir(env);

  if (shell === "fish") {
    return join(resolveXdgConfigHome(env), "fish", "conf.d", "kask.fish");
  }

  if (shell === "bash") {
    if (process.platform === "darwin") {
      const bashProfile = join(home, ".bash_profile");
      const bashLogin = join(home, ".bash_login");
      const profile = join(home, ".profile");
      const bashrc = join(home, ".bashrc");

      if (existsSync(bashProfile)) return bashProfile;

      if (existsSync(bashLogin)) return bashLogin;

      if (existsSync(profile)) return profile;

      if (existsSync(bashrc)) return bashrc;

      return bashProfile;
    }

    return join(home, ".bashrc");
  }

  if (env.ZDOTDIR && env.ZDOTDIR.trim() !== "") {
    return join(expandTilde(env.ZDOTDIR.trim(), env), ".zshrc");
  }

  return join(home, ".zshrc");
}
