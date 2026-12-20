import { join } from "node:path";

import { formatCanonicalSkillId } from "../core/addressing";
import { KaskError } from "../core/errors";
import { getProjectSkillsDir } from "../core/paths";
import {
  boundLockfileMemberDescription,
  isValidSpecSkillName,
  sanitizeSkillName,
} from "../core/spec";
import { getOwn } from "../schemas";
import type {
  DeliveryMode,
  KaskConfig,
  ProjectLock,
  ProjectPackEntry,
  ProjectSkillEntry,
  VaultRepoRecord,
} from "../types";
import { defaultPackPublicName } from "./pack-name";
import type { UseTargetsOptions } from "./use";

export interface Activation {
  id: string;
  publicName: string;
  kind: "skill" | "pack";
  mode: "flat" | "manual" | "router";
  delivery: DeliveryMode;
  path: string;
  promotedMembers?: string[];
  members?: string[];
}

export interface ActivationContext {
  lock: ProjectLock;
  scopeRoot: string;
  delivery: DeliveryMode;
  config: KaskConfig;
  options: UseTargetsOptions;
}

export interface RepoTarget {
  repoKey: string;
  repoRec: VaultRepoRecord;
}

export function repoSource(repoRec: VaultRepoRecord) {
  return {
    type: repoRec.sourceType ?? (repoRec.host === "local" ? "local" : "git"),
    locator: repoRec.source,
    host: repoRec.host,
    owner: repoRec.owner,
    repo: repoRec.repo,
    ref: repoRec.ref,
  };
}

export function activateSkill(ctx: ActivationContext, target: RepoTarget, skillName: string) {
  const { lock, scopeRoot, delivery, options } = ctx;
  const { repoKey, repoRec } = target;
  const skill = getOwn(repoRec.skills, skillName);

  if (!skill) {
    throw new KaskError(
      "NOT_FOUND",
      `Skill "${repoKey}#${skillName}" was not found in the local vault.`,
    );
  }

  const skillId = formatCanonicalSkillId(repoKey, skill.name);

  const existingPack = lock.entries.find(
    (e): e is ProjectPackEntry => e.kind === "pack" && e.id === repoKey,
  );

  const requestedName = options.name ? sanitizeSkillName(options.name) : undefined;
  const packName = existingPack?.publicName;

  if (options.intoPack && packName && requestedName && requestedName !== packName) {
    throw new KaskError("INVALID_ARGS", `--into-pack cannot rename active pack "${packName}".`, {
      hint: `Omit --name, or run \`kask use ${repoKey} --pack --name ${requestedName}\` to rename the pack.`,
    });
  }

  const aliasesMember = !options.intoPack && requestedName && requestedName !== skill.name;

  const packMember = existingPack?.members.find((m) => m.name === skill.name);

  if ((aliasesMember || options.manual) && packMember) packMember.promoted = false;

  if (existingPack && !options.manual && !aliasesMember) {
    let member = packMember;

    if (!member) {
      member = {
        name: skill.name,
        sourcePath: skill.sourcePath,
        commitSha: skill.commitSha,
        treeDigest: skill.treeDigest,
        promoted: !options.intoPack,
        description: boundLockfileMemberDescription(skill.description),
      };

      existingPack.members.push(member);

      existingPack.members.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
    } else {
      member.sourcePath = skill.sourcePath;
      member.commitSha = skill.commitSha;
      member.treeDigest = skill.treeDigest;
      member.description = boundLockfileMemberDescription(skill.description);

      if (!options.intoPack) member.promoted = true;
    }

    if (options.copy !== undefined) existingPack.delivery = delivery;

    if (!options.intoPack) lock.entries = lock.entries.filter((e) => e.id !== skillId);

    return {
      id: skillId,
      publicName: member.promoted ? skill.name : existingPack.publicName,
      kind: member.promoted ? "skill" : "pack",
      mode: member.promoted ? "flat" : "router",
      delivery: existingPack.delivery,
      path: member.promoted
        ? join(getProjectSkillsDir(scopeRoot), skill.name)
        : join(getProjectSkillsDir(scopeRoot), existingPack.publicName, "kask-skills", skill.name),
    } satisfies Activation;
  }

  if (options.intoPack) {
    const existingNames = new Set(lock.entries.map((e) => e.publicName));

    const packPublicName = requestedName ?? defaultPackPublicName(repoRec, existingNames);

    const packEntry: ProjectPackEntry = {
      id: repoKey,
      publicName: packPublicName,
      kind: "pack",
      mode: "router",
      routerStrategy: "generate",
      upstreamRouterSkill: null,
      delivery,
      members: [
        {
          name: skill.name,
          sourcePath: skill.sourcePath,
          commitSha: skill.commitSha,
          treeDigest: skill.treeDigest,
          promoted: false,
          description: boundLockfileMemberDescription(skill.description),
        },
      ],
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
      members: [skill.name],
    } satisfies Activation;
  }

  const publicName = requestedName ?? skill.name;

  if (!isValidSpecSkillName(publicName)) {
    throw new KaskError("SPEC_INVALID", `Invalid skill public name "${publicName}".`);
  }

  const mode = options.manual ? "manual" : "flat";

  const newEntry: ProjectSkillEntry = {
    id: skillId,
    publicName,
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

  if (idx !== -1) lock.entries[idx] = newEntry;
  else lock.entries.push(newEntry);

  return {
    id: skillId,
    publicName,
    kind: "skill",
    mode,
    delivery,
    path: join(getProjectSkillsDir(scopeRoot), publicName),
  } satisfies Activation;
}
