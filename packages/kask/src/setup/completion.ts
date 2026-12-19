import { readFile } from "node:fs/promises";
import { join } from "node:path";

import { writeTextFileAtomic } from "../core/fs";
import type { RuntimeEnv } from "../types";
import { resolveXdgConfigHome, upsertFencedBlock } from "./fs";
import { getShellRcPath, type ShellKind } from "./shell";

export const COMPLETION_MARKER_START = "# >>> kask completion";
export const COMPLETION_MARKER_END = "# <<< kask completion";

export const COMPLETION_LOADERS = {
  zsh: [
    "(( $+functions[compdef] )) || { autoload -Uz compinit && compinit; }",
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

export async function planCompletion(shell: ShellKind, env: RuntimeEnv = process.env) {
  const path = getCompletionPath(shell, env);

  const existing = await readFile(path, "utf8").catch(() => "");

  const loader = COMPLETION_LOADERS[shell];

  const merged = upsertFencedBlock(
    existing,
    COMPLETION_MARKER_START,
    COMPLETION_MARKER_END,
    loader,
  );

  const setUpByHand =
    !existing.includes(COMPLETION_MARKER_START) && existing.includes(`kask completion ${shell}`);

  return {
    path,
    loader,
    installed: setUpByHand || !merged.changed,
    write: () => writeTextFileAtomic(path, merged.content),
  };
}
