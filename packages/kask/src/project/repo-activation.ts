import { join } from "node:path";

import { formatCanonicalSkillId } from "../core/addressing";
import { KaskError } from "../core/errors";
import { getProjectSkillsDir } from "../core/paths";
import { boundLockfileMemberDescription, sanitizeSkillName } from "../core/spec";
import type {
  PackMemberRecord,
  ProjectPackEntry,
  ProjectSkillEntry,
  RouterStrategy,
  VaultSkillRecord,
} from "../types";
import { type Activation, type ActivationContext, repoSource, type RepoTarget } from "./activation";
import { defaultPackPublicName } from "./pack-name";

export function activateRepo(ctx: ActivationContext, target: RepoTarget) {
  const { config, options } = ctx;
  const { repoKey, repoRec } = target;

  const repoSkills = Object.values(repoRec.skills).sort((a, b) =>
    a.name < b.name ? -1 : a.name > b.name ? 1 : 0,
  );

  if (repoSkills.length === 0) {
    throw new KaskError("NOT_FOUND", `Vault repo "${repoKey}" has no installed skills.`);
  }

  const usePack = options.manual
    ? false
    : options.pack !== undefined
      ? Boolean(options.pack)
      : options.flat
        ? false
        : repoSkills.length > 1 && config.defaults.wholeRepoMode === "router";

  return usePack
    ? [activateRepoPack(ctx, target, repoSkills)]
    : activateRepoFlat(ctx, target, repoSkills);
}

function activateRepoFlat(
  ctx: ActivationContext,
  target: RepoTarget,
  repoSkills: ReadonlyArray<VaultSkillRecord>,
) {
  const { lock, scopeRoot, delivery, options } = ctx;
  const { repoKey, repoRec } = target;
  const mode = options.manual ? "manual" : "flat";
  const activated: Activation[] = [];

  lock.entries = lock.entries.filter((e) => !(e.kind === "pack" && e.id === repoKey));

  for (const skill of repoSkills) {
    const skillId = formatCanonicalSkillId(repoKey, skill.name);

    const entry: ProjectSkillEntry = {
      id: skillId,
      publicName: skill.name,
      kind: "skill",
      mode,
      delivery,
      source: {
        ...repoSource(repoRec),
        commitSha: skill.commitSha,
        sourcePath: skill.sourcePath,
      },
      treeDigest: skill.treeDigest,
    };

    const idx = lock.entries.findIndex((e) => e.kind === "skill" && e.id === skillId);

    if (idx !== -1) lock.entries[idx] = entry;
    else lock.entries.push(entry);

    activated.push({
      id: skillId,
      publicName: skill.name,
      kind: "skill",
      mode,
      delivery,
      path: join(getProjectSkillsDir(scopeRoot), skill.name),
    });
  }

  return activated;
}

function activateRepoPack(
  ctx: ActivationContext,
  target: RepoTarget,
  repoSkills: ReadonlyArray<VaultSkillRecord>,
) {
  const { lock, scopeRoot, delivery, config, options } = ctx;
  const { repoKey, repoRec } = target;

  const strategy: RouterStrategy =
    options.pack === "upstream" || options.pack === "generate"
      ? options.pack
      : config.defaults.routerStrategy;

  const upstreamRouterSkill =
    strategy === "upstream" &&
    repoRec.detectedRouter &&
    Object.hasOwn(repoRec.skills, repoRec.detectedRouter)
      ? repoRec.detectedRouter
      : null;

  if (strategy === "upstream" && !upstreamRouterSkill) {
    throw new KaskError(
      "NOT_FOUND",
      `No upstream router skill was detected in "${repoKey}". Use --pack=generate instead.`,
    );
  }

  const foldableFlatEntries = lock.entries.filter(
    (e) =>
      e.kind === "skill" &&
      e.mode === "flat" &&
      e.id === formatCanonicalSkillId(repoKey, e.publicName),
  );

  const previouslyPromotedNames = new Set<string>(
    options.noPromote ? [] : foldableFlatEntries.map((e) => e.publicName),
  );

  const existingPack = lock.entries.find(
    (e): e is ProjectPackEntry => e.kind === "pack" && e.id === repoKey,
  );

  if (existingPack && !options.noPromote) {
    for (const m of existingPack.members) {
      if (m.promoted) previouslyPromotedNames.add(m.name);
    }
  }

  lock.entries = lock.entries.filter(
    (e) => !foldableFlatEntries.includes(e) && !(e.kind === "pack" && e.id === repoKey),
  );

  const keptSkillIds = new Set(lock.entries.filter((e) => e.kind === "skill").map((e) => e.id));

  const existingNames = new Set([
    ...lock.entries.map((e) => e.publicName),
    ...previouslyPromotedNames,
  ]);

  let publicName: string;

  if (options.name) {
    publicName = sanitizeSkillName(options.name);
  } else if (strategy === "upstream" && upstreamRouterSkill) {
    publicName = upstreamRouterSkill;
  } else if (existingPack) {
    publicName = existingPack.publicName;
  } else {
    publicName = defaultPackPublicName(repoRec, existingNames);
  }

  const members: PackMemberRecord[] = repoSkills.map((skill) => ({
    name: skill.name,
    sourcePath: skill.sourcePath,
    commitSha: skill.commitSha,
    treeDigest: skill.treeDigest,
    promoted:
      !options.noPromote &&
      previouslyPromotedNames.has(skill.name) &&
      !keptSkillIds.has(formatCanonicalSkillId(repoKey, skill.name)) &&
      !(strategy === "upstream" && skill.name === upstreamRouterSkill),
    description: boundLockfileMemberDescription(skill.description),
  }));

  const packEntry: ProjectPackEntry = {
    id: repoKey,
    publicName,
    kind: "pack",
    mode: "router",
    routerStrategy: strategy,
    upstreamRouterSkill,
    delivery,
    members,
    source: repoSource(repoRec),
  };

  lock.entries.push(packEntry);

  return {
    id: packEntry.id,
    publicName: packEntry.publicName,
    kind: "pack",
    mode: "router",
    delivery,
    path: join(getProjectSkillsDir(scopeRoot), packEntry.publicName),
    promotedMembers: members.filter((m) => m.promoted).map((m) => m.name),
    members: members.map((m) => m.name),
  } satisfies Activation;
}
