import { join } from "node:path";

import { writeTextFileAtomic } from "../core/fs";
import type { RuntimeEnv } from "../types";
import { readTextFileOrNull, resolveXdgConfigHome, upsertFencedBlock } from "./fs";
import { getShellRcPath, type ShellKind } from "./shell";

export const COMPLETION_MARKER_START = "# >>> kask completion";
export const COMPLETION_MARKER_END = "# <<< kask completion";

export const COMPLETION_LOADERS = {
  zsh: [
    "(( $+functions[compdef] )) || { autoload -Uz compinit && compinit -i; }",
    '_kask_load() { eval "$(kask completion zsh)" && _kask "$@"; }',
    "compdef _kask_load kask",
  ].join("\n"),
  bash: [
    '_kask_load() { eval "$(kask completion bash)" && _kask "$@"; }',
    "complete -o default -F _kask_load kask",
  ].join("\n"),
  fish: "kask completion fish | source",
} satisfies Record<ShellKind, string>;

export function getCompletionPath(shell: ShellKind, env: RuntimeEnv = process.env) {
  return shell === "fish"
    ? join(resolveXdgConfigHome(env), "fish", "completions", "kask.fish")
    : getShellRcPath(shell, env);
}

function hasHandWrittenCompletion(content: string, shell: ShellKind) {
  if (content.includes(COMPLETION_MARKER_START)) return false;

  const target = `kask completion ${shell}`;

  return content.split(/\r?\n/).some((line) => !/^\s*#/.test(line) && line.includes(target));
}

export async function planCompletion(shell: ShellKind, env: RuntimeEnv = process.env) {
  const path = getCompletionPath(shell, env);

  const existing = (await readTextFileOrNull(path)) ?? "";

  const loader = COMPLETION_LOADERS[shell];

  const merged = upsertFencedBlock(
    existing,
    COMPLETION_MARKER_START,
    COMPLETION_MARKER_END,
    loader,
  );

  const setUpByHand = hasHandWrittenCompletion(existing, shell);

  return {
    path,
    loader,
    installed: setUpByHand || !merged.changed,
    write: async () => {
      const current = (await readTextFileOrNull(path)) ?? "";

      if (hasHandWrittenCompletion(current, shell)) return;

      const fresh = upsertFencedBlock(
        current,
        COMPLETION_MARKER_START,
        COMPLETION_MARKER_END,
        loader,
      );

      if (fresh.changed) {
        await writeTextFileAtomic(path, fresh.content);
      }
    },
  };
}
