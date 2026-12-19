import { resolveVaultRef } from "../core/addressing";
import { KaskError } from "../core/errors";
import { getOwn } from "../schemas";
import type { RuntimeEnv } from "../types";
import { readVaultLock, withVaultLock, writeVaultLock } from "./catalog";
import { detectInstalledRouterSkill } from "./skill-match";

export async function removeFromVault(
  rawRef: string,
  options?: { cwd?: string; env?: RuntimeEnv },
) {
  const [env, cwd] = [options?.env ?? process.env, options?.cwd ?? process.cwd()];

  return withVaultLock(async () => {
    const vault = await readVaultLock(env);

    const resolved = resolveVaultRef(rawRef, vault, { cwd, env });
    const repoRec = getOwn(vault.repos, resolved.repoKey);

    if (!repoRec)
      throw new KaskError(
        "NOT_FOUND",
        `Repository "${resolved.repoKey}" was not found in the local vault.`,
      );

    const removed: string[] = [];

    if (resolved.kind === "repo") {
      removed.push(
        ...Object.keys(repoRec.skills)
          .sort()
          .map((n) => `${resolved.repoKey}#${n}`),
      );
    } else if (resolved.skillName) {
      delete repoRec.skills[resolved.skillName];

      removed.push(`${resolved.repoKey}#${resolved.skillName}`);

      if (Array.isArray(repoRec.selection))
        repoRec.selection = repoRec.selection.filter((n) => n !== resolved.skillName);
      else if (repoRec.selection === "all")
        repoRec.excludedSkills = [
          ...new Set([...(repoRec.excludedSkills ?? []), resolved.skillName]),
        ].sort();
    }

    const repoRemoved = resolved.kind === "repo" || Object.keys(repoRec.skills).length === 0;

    if (repoRemoved) delete vault.repos[resolved.repoKey];
    else if (resolved.skillName) {
      const owner = repoRec.sourceType === "well-known" ? undefined : repoRec.owner;

      repoRec.detectedRouter = await detectInstalledRouterSkill(repoRec.skills, owner, env);
    }

    await writeVaultLock(vault, env);

    return { removed, repoRemoved };
  }, env);
}
