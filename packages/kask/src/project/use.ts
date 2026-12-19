import { buildAgentNotes, inspectAgents } from "../agents/detect";
import { resolveVaultRef } from "../core/addressing";
import { readConfig } from "../core/config";
import { KaskError } from "../core/errors";
import { getScopeRoot } from "../core/paths";
import { runStep, sanitizeProgressTarget } from "../core/progress";
import { getOwn } from "../schemas";
import type { DeliveryMode, KaskConfig, RouterStrategy, RuntimeEnv } from "../types";
import { readVaultLock } from "../vault/catalog";
import { activateSkill, type Activation } from "./activation";
import { emptyProjectLock, readProjectLock, withProjectLock } from "./io";
import { reconcileProject } from "./reconcile";
import { activateRepo } from "./repo-activation";

export interface UseTargetsOptions {
  projectDir?: string | undefined;
  global?: boolean | undefined;
  pack?: boolean | RouterStrategy | undefined;
  flat?: boolean | undefined;
  manual?: boolean | undefined;
  copy?: boolean | undefined;
  noPromote?: boolean | undefined;
  intoPack?: boolean | undefined;
  name?: string | undefined;
  force?: boolean | undefined;
  env?: RuntimeEnv | undefined;
}

interface UseTargetsResult {
  scopeRoot: string;
  global: boolean;
  activated: Activation[];
  adapters: string[];
  warnings: string[];
  agentNotes: ReturnType<typeof buildAgentNotes>[];
}

function expandTargetRefs(rawTargets: ReadonlyArray<string>, config: KaskConfig) {
  const expanded: string[] = [];

  for (const target of rawTargets) {
    if (target.startsWith("@")) {
      const presetName = target.slice(1).trim();
      const presetRefs = config.presets[presetName];

      if (!presetRefs || presetRefs.length === 0) {
        throw new KaskError("NOT_FOUND", `Preset "@${presetName}" is not defined in config.json.`, {
          details: { preset: presetName },
          hint: "Run `kask preset list` to see presets.",
        });
      }

      expanded.push(...presetRefs);
    } else {
      expanded.push(target);
    }
  }

  return expanded;
}

export async function useTargets(
  rawTargets: ReadonlyArray<string>,
  options: UseTargetsOptions = {},
) {
  const env = options.env ?? process.env;
  const globalScope = options.global ?? false;
  const scopeRoot = getScopeRoot(options.projectDir, globalScope, env);

  if (rawTargets.length === 0)
    throw new KaskError(
      "INVALID_ARGS",
      "Specify at least one skill, repo, or @preset to activate.",
    );

  if (options.pack && options.flat)
    throw new KaskError("INVALID_ARGS", "Cannot combine --pack and --flat in the same command.");

  if (options.manual && (options.pack || options.intoPack))
    throw new KaskError("INVALID_ARGS", "Cannot combine --manual with --pack or --into-pack.");

  const config = await readConfig(env);

  const expandedRefs = expandTargetRefs(rawTargets, config);

  return runStep(
    `Activating ${rawTargets.length === 1 ? sanitizeProgressTarget(rawTargets[0]!) : `${rawTargets.length} targets`}`,
    () =>
      withProjectLock(scopeRoot, async () => {
        const vault = await readVaultLock(env);

        const lock = (await readProjectLock(scopeRoot)) ?? emptyProjectLock();

        const delivery: DeliveryMode = (options.copy ?? config.defaults.copy) ? "copy" : "symlink";
        const ctx = { lock, scopeRoot, delivery, config, options };
        const activated: Activation[] = [];

        for (const ref of expandedRefs) {
          const resolved = resolveVaultRef(ref, vault, { cwd: scopeRoot, env });
          const repoRec = getOwn(vault.repos, resolved.repoKey);

          if (!repoRec) {
            throw new KaskError(
              "NOT_FOUND",
              `Repository "${resolved.repoKey}" was not found in the local vault.`,
            );
          }

          const target = { repoKey: resolved.repoKey, repoRec };

          if (resolved.kind === "skill" && resolved.skillName) {
            activated.push(activateSkill(ctx, target, resolved.skillName));
          } else {
            activated.push(...activateRepo(ctx, target));
          }
        }

        lock.entries.sort((a, b) =>
          a.publicName < b.publicName ? -1 : a.publicName > b.publicName ? 1 : 0,
        );

        const rec = await reconcileProject({
          scopeRoot,
          globalScope,
          nextLock: lock,
          config,
          force: options.force,
          env,
        });

        const detectedAgents = await inspectAgents(config, env);

        const agentNotes = activated.map((a) =>
          buildAgentNotes(a.publicName, a.mode, detectedAgents, { config, globalScope }),
        );

        return {
          scopeRoot,
          global: globalScope,
          activated,
          adapters: rec.adapters,
          warnings: rec.warnings,
          agentNotes,
        } satisfies UseTargetsResult;
      }),
    { done: ({ activated: a }) => `Activated ${a.length} ${a.length === 1 ? "entry" : "entries"}` },
  );
}
