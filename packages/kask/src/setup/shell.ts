import { join } from "node:path";
import { getHomeDir } from "../core/paths";
import { resolveXdgConfigHome } from "./fs";
import type { RuntimeEnv } from "../types";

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
function __kask_dispatch_skills
  set -l sub $argv[1]
  set -l rest $argv[2..-1]
  switch $sub
    case add
      set -l out add
      set -l global_flag 0
      set -l i 1
      while test $i -le (count $rest)
        set -l a $rest[$i]
        switch $a
          case -y --yes
          case -g --global
            set global_flag 1
          case -a --agent
            set i (math $i + 1)
          case --skill -s
            set out $out -s
          case '*'
            set out $out $a
        end
        set i (math $i + 1)
      end
      if test $global_flag -eq 1
        set out $out --use -g
      end
      kask $out
    case install i
      kask install --frozen
    case find search
      kask search $rest
    case list ls
      kask list $rest
    case check
      kask outdated $rest
    case update
      kask update --diff $rest
    case remove rm
      kask unuse $rest
    case '*'
      kask $sub $rest
  end
end

function __kask_runner_shim
  set -l runner $argv[1]
  set -l args $argv[2..-1]
  if test "$KASK_BYPASS" = "1"
    command $runner $args
    return $status
  end
  set -l i 1
  while test $i -le (count $args); and string match -q -- '-*' $args[$i]
    set i (math $i + 1)
  end
  if test $i -le (count $args); and string match -rq '^skills(@.*)?$' -- $args[$i]
    set -l next (math $i + 1)
    __kask_dispatch_skills $args[$next..-1]
    return $status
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
__kask_dispatch_skills() {
  local sub="$1"
  shift || true
  case "$sub" in
    add)
      local args=()
      local global_flag=0
      while [ "$#" -gt 0 ]; do
        case "$1" in
          -y|--yes) shift ;;
          -g|--global) global_flag=1; shift ;;
          -a|--agent) shift; [ "$#" -gt 0 ] && shift ;;
          --skill|-s) args+=(-s); shift; [ "$#" -gt 0 ] && { args+=("$1"); shift; } ;;
          *) args+=("$1"); shift ;;
        esac
      done
      if [ "$global_flag" -eq 1 ]; then
        args+=(--use -g)
      fi
      kask add "${"${args[@]}"}"
      ;;
    install|i) kask install --frozen ;;
    find|search) kask search "$@" ;;
    list|ls) kask list "$@" ;;
    check) kask outdated "$@" ;;
    update) kask update --diff "$@" ;;
    remove|rm) kask unuse "$@" ;;
    *) kask "$sub" "$@" ;;
  esac
}

__kask_runner_shim() {
  local runner="$1"
  shift
  if [ "${"${KASK_BYPASS:-0}"}" = "1" ]; then
    command "$runner" "$@"
    return $?
  fi
  local orig=("$@")
  while [ "$#" -gt 0 ]; do
    case "$1" in
      -*) shift ;;
      *) break ;;
    esac
  done
  case "${"${1:-}"}" in
    skills|skills@*)
      shift
      __kask_dispatch_skills "$@"
      return $?
      ;;
  esac
  command "$runner" "${"${orig[@]}"}"
}

npx() { __kask_runner_shim npx "$@"; }
pnpx() { __kask_runner_shim pnpx "$@"; }
bunx() { __kask_runner_shim bunx "$@"; }
`;
}

export function getShellRcPath(shell: ShellKind, env: RuntimeEnv = process.env) {
  const home = getHomeDir(env);

  if (shell === "fish") {
    return join(resolveXdgConfigHome(env), "fish", "conf.d", "kask.fish");
  }

  if (shell === "bash") {
    return join(home, ".bashrc");
  }

  return join(home, ".zshrc");
}
