import { formatCanonicalSkillId, parseAddress, resolveVaultRef } from "../core/addressing";
import { readConfig } from "../core/config";
import { KaskError } from "../core/errors";
import { getProjectLockPath, getScopeRoot } from "../core/paths";
import { readVaultLock } from "../vault/catalog";
import { readProjectLock, withProjectLock } from "./io";
import { reconcileProject } from "./reconcile";
import type { RuntimeEnv } from "../types";

export interface UnuseOptions {
  projectDir?: string | undefined;
  global?: boolean | undefined;
  unpromote?: boolean | undefined;
  fromPack?: boolean | undefined;
  force?: boolean | undefined;
  env?: RuntimeEnv | undefined;
}

export interface UnuseResult {
  scopeRoot: string;
  global: boolean;
  deactivated: string[];
  removedPaths: string[];
}

export async function unuseTargets(rawTargets: ReadonlyArray<string>, options: UnuseOptions = {}) {
  const env = options.env ?? process.env;
  const globalScope = options.global ?? false;
  const scopeRoot = getScopeRoot(options.projectDir, globalScope, env);

  if (rawTargets.length === 0) {
    throw new KaskError("INVALID_ARGS", "Specify at least one skill or repo to deactivate.");
  }

  const config = await readConfig(env);

  const vault = await readVaultLock(env);

  return withProjectLock(scopeRoot, async () => {
    const lock = await readProjectLock(scopeRoot);

    if (!lock) {
      throw new KaskError(
        "NOT_FOUND",
        `No active skills lockfile found at "${getProjectLockPath(scopeRoot)}".`,
      );
    }

    const deactivated: string[] = [];

    for (const target of rawTargets) {
      let resolvedRepoKey: string | undefined;
      let resolvedSkillName: string | undefined;

      try {
        const parsed = parseAddress(target, { cwd: scopeRoot, env });

        if (parsed.kind === "git" || parsed.kind === "local") {
          resolvedRepoKey = parsed.repoKey;

          resolvedSkillName = parsed.skillName;
        } else if (parsed.kind === "shorthand") {
          resolvedSkillName = parsed.skillName;

          if (parsed.ownerHint) {
            const matchingEntry = lock.entries.find(
              (e) =>
                e.source.owner === parsed.ownerHint &&
                (e.kind === "skill"
                  ? e.publicName === parsed.skillName || e.id.endsWith(`#${parsed.skillName}`)
                  : e.members.some((m) => m.name === parsed.skillName)),
            );

            if (matchingEntry) {
              resolvedRepoKey =
                matchingEntry.kind === "pack" ? matchingEntry.id : matchingEntry.id.split("#")[0];
            }
          }
        }
      } catch {
        // WARNING: non-canonical target falls back to direct publicName matching below
      }

      if (!resolvedRepoKey && resolvedSkillName) {
        try {
          const fromVault = resolveVaultRef(target, vault, { cwd: scopeRoot, env });

          resolvedRepoKey = fromVault.repoKey;

          resolvedSkillName = fromVault.skillName;
        } catch {
          // WARNING: skill may be removed from vault while still pinned in project lock
        }
      }

      let matched = false;

      for (let i = lock.entries.length - 1; i >= 0; i--) {
        const entry = lock.entries[i];

        if (!entry) continue;

        if (entry.kind === "pack") {
          const matchesPackWhole =
            (!resolvedSkillName && (entry.id === resolvedRepoKey || entry.publicName === target)) ||
            (!resolvedRepoKey && entry.publicName === target);

          if (matchesPackWhole && !options.unpromote && !options.fromPack) {
            lock.entries.splice(i, 1);

            deactivated.push(entry.id);

            matched = true;

            continue;
          }

          if (resolvedSkillName && (!resolvedRepoKey || entry.id === resolvedRepoKey)) {
            const memberIdx = entry.members.findIndex((m) => m.name === resolvedSkillName);

            if (memberIdx !== -1) {
              const member = entry.members[memberIdx];

              if (!member) continue;

              if (options.unpromote) {
                member.promoted = false;

                deactivated.push(`${entry.id}#${member.name} (unpromoted)`);

                matched = true;
              } else if (options.fromPack) {
                entry.members.splice(memberIdx, 1);

                if (entry.members.length === 0) {
                  lock.entries.splice(i, 1);
                }

                deactivated.push(`${entry.id}#${member.name} (removed from pack)`);

                matched = true;
              } else {
                entry.members.splice(memberIdx, 1);

                if (entry.members.length === 0) {
                  lock.entries.splice(i, 1);
                }

                deactivated.push(`${entry.id}#${member.name}`);

                matched = true;
              }
            }
          }
        } else if (entry.kind === "skill") {
          const skillId =
            resolvedRepoKey && resolvedSkillName
              ? formatCanonicalSkillId(resolvedRepoKey, resolvedSkillName)
              : undefined;

          const matchesSkill =
            entry.publicName === target ||
            entry.id === target ||
            (skillId !== undefined && entry.id === skillId) ||
            (resolvedRepoKey !== undefined &&
              !resolvedSkillName &&
              entry.id.startsWith(`${resolvedRepoKey}#`)) ||
            (!resolvedRepoKey &&
              resolvedSkillName !== undefined &&
              entry.id.endsWith(`#${resolvedSkillName}`));

          if (matchesSkill) {
            lock.entries.splice(i, 1);

            deactivated.push(entry.id);

            matched = true;
          }
        }
      }

      if (!matched) {
        throw new KaskError("NOT_FOUND", `Target "${target}" is not active in "${scopeRoot}".`, {
          details: { target, scopeRoot },
        });
      }
    }

    const rec = await reconcileProject({
      scopeRoot,
      globalScope,
      nextLock: lock,
      config,
      force: options.force,
      env,
    });

    return {
      scopeRoot,
      global: globalScope,
      deactivated,
      removedPaths: rec.removedPaths,
    } satisfies UnuseResult;
  });
}
