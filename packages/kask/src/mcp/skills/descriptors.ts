import { access, realpath } from "node:fs/promises";
import { join } from "node:path";

import {
  getProjectionDir,
  getProjectSkillsDir,
  getStoreProjectionsDir,
  getStoreTreesDir,
  getTreeDir,
} from "../../core/paths";
import { makeStateKey, readProjectLock, readProjectState } from "../../project/io";
import { getOwn } from "../../schemas";
import { resolveBundledSkillSources } from "../../setup/skills";
import type { DeliveryMode, ProjectLock, ProjectState, RuntimeEnv, VaultLock } from "../../types";
import { readKnownProjects } from "../../vault/catalog";
import { isWithinCanonicalRoot } from "../boundary";
import type { SkillRootPolicy } from "./loader";
import {
  compareSkillUris,
  formatActiveSkillUri,
  formatBundledSkillUri,
  formatProjectSlug,
  formatVaultSkillUri,
  skillRootFromUri,
} from "./uri";

export interface SkillDescriptor {
  readonly uri: string;
  readonly rootUri: string;
  readonly dir: string;
  readonly policy: SkillRootPolicy;
  readonly immutableKey?: string | undefined;
}

interface ProjectEntryDescriptor {
  readonly lookupKey: string;
  readonly memberId?: string | undefined;
  readonly descriptor: SkillDescriptor;
}

export interface DiscoveredProject {
  readonly dir: string;
  readonly slug: string;
  readonly lock: ProjectLock;
  readonly state: ProjectState | null;
}

async function pathExists(filePath: string) {
  return access(filePath).then(
    () => true,
    () => false,
  );
}

export function collectBundledDescriptors() {
  return resolveBundledSkillSources().map((source) => {
    const uri = formatBundledSkillUri(source.name);

    return {
      uri,
      rootUri: skillRootFromUri(uri),
      dir: source.sourceDir,
      policy: { kind: "directory" },
    } satisfies SkillDescriptor;
  });
}

export function buildVaultSkillDescriptor(
  repoKey: string,
  skillName: string,
  treeDigest: string,
  env: RuntimeEnv,
) {
  const uri = formatVaultSkillUri(repoKey, skillName);

  return {
    uri,
    rootUri: skillRootFromUri(uri),
    dir: getTreeDir(treeDigest, env),
    policy: {
      kind: "storeTree",
      treesRoot: getStoreTreesDir(env),
      expectedDigest: treeDigest,
    },
    immutableKey: `tree:${treeDigest}:${uri}`,
  } satisfies SkillDescriptor;
}

export function collectVaultDescriptors(vault: VaultLock, env: RuntimeEnv) {
  const descriptors: SkillDescriptor[] = [];

  for (const [repoKey, repoRec] of Object.entries(vault.repos)) {
    for (const skill of Object.values(repoRec.skills)) {
      descriptors.push(buildVaultSkillDescriptor(repoKey, skill.name, skill.treeDigest, env));
    }
  }

  return descriptors;
}

async function resolveFlatSkillDescriptor(params: {
  projectDir: string;
  projectSlug: string;
  repoKey: string;
  skillName: string;
  publicName: string;
  treeDigest: string;
  delivery: DeliveryMode;
  vault: VaultLock | null;
  env: RuntimeEnv;
}) {
  const vaultSkill =
    params.repoKey && params.vault
      ? getOwn(getOwn(params.vault.repos, params.repoKey)?.skills, params.skillName)
      : undefined;

  const treesRoot = getStoreTreesDir(params.env);
  const treeDir = getTreeDir(params.treeDigest, params.env);

  const treePresent = await pathExists(treeDir);

  if (vaultSkill && vaultSkill.treeDigest === params.treeDigest && treePresent) {
    return buildVaultSkillDescriptor(
      params.repoKey,
      params.skillName,
      params.treeDigest,
      params.env,
    );
  }

  const uri = formatActiveSkillUri(params.projectSlug, params.publicName);

  if (treePresent) {
    return {
      uri,
      rootUri: skillRootFromUri(uri),
      dir: treeDir,
      policy: { kind: "storeTree", treesRoot, expectedDigest: params.treeDigest },
      immutableKey: `tree:${params.treeDigest}:${uri}`,
    } satisfies SkillDescriptor;
  }

  if (params.delivery === "copy") {
    const projectSkillsDir = getProjectSkillsDir(params.projectDir);

    return {
      uri,
      rootUri: skillRootFromUri(uri),
      dir: join(projectSkillsDir, params.publicName),
      policy: {
        kind: "projectCopy",
        projectRoot: params.projectDir,
        projectSkillsRoot: projectSkillsDir,
        expectedDigest: params.treeDigest,
      },
    } satisfies SkillDescriptor;
  }

  return undefined;
}

async function resolveProjectEntries(
  project: DiscoveredProject,
  vault: VaultLock | null,
  env: RuntimeEnv,
) {
  const projectSkillsDir = getProjectSkillsDir(project.dir);
  const projectionsRoot = getStoreProjectionsDir(env);
  const treesRoot = getStoreTreesDir(env);
  const results: ProjectEntryDescriptor[] = [];
  const memberDescriptors = new Map<string, SkillDescriptor>();

  const managedFor = (publicName: string) => {
    if (!project.state) return undefined;

    const key = makeStateKey(project.dir, join(projectSkillsDir, publicName));

    return getOwn(project.state.managed, key);
  };

  for (const entry of project.lock.entries) {
    if (entry.kind === "pack") {
      const uri = formatActiveSkillUri(project.slug, entry.publicName);

      const allowedTreesByDigest = new Map<string, { dir: string; expectedDigest: string }>();

      for (const member of entry.members) {
        if (!allowedTreesByDigest.has(member.treeDigest)) {
          allowedTreesByDigest.set(member.treeDigest, {
            dir: getTreeDir(member.treeDigest, env),
            expectedDigest: member.treeDigest,
          });
        }
      }

      const allowedTrees = [...allowedTreesByDigest.values()];
      const managed = managedFor(entry.publicName);
      let packDesc: SkillDescriptor | undefined;

      if (entry.projectionDigest) {
        const projDir = getProjectionDir(entry.projectionDigest, env);

        if (await pathExists(projDir)) {
          packDesc = {
            uri,
            rootUri: skillRootFromUri(uri),
            dir: projDir,
            policy: {
              kind: "storeProjection",
              projectionsRoot,
              treesRoot,
              allowedTrees,
              expectedDigest: entry.projectionDigest,
            },
            immutableKey: `projection:${entry.projectionDigest}:${uri}`,
          };
        }
      }

      if (!packDesc && entry.delivery === "copy") {
        packDesc = {
          uri,
          rootUri: skillRootFromUri(uri),
          dir: join(projectSkillsDir, entry.publicName),
          policy: {
            kind: "projectCopy",
            projectRoot: project.dir,
            projectSkillsRoot: projectSkillsDir,
            ...(managed?.kind === "copy" ? { expectedDigest: managed.treeDigest } : {}),
          },
        };
      } else if (
        !packDesc &&
        managed?.kind === "projection" &&
        (await pathExists(managed.target))
      ) {
        packDesc = {
          uri,
          rootUri: skillRootFromUri(uri),
          dir: managed.target,
          policy: {
            kind: "storeProjection",
            projectionsRoot,
            treesRoot,
            allowedTrees,
            ...(managed.treeDigest ? { expectedDigest: managed.treeDigest } : {}),
          },
          ...(managed.treeDigest
            ? { immutableKey: `projection:${managed.treeDigest}:${uri}` }
            : {}),
        };
      }

      if (packDesc) {
        results.push({ lookupKey: `pack:${entry.publicName}`, descriptor: packDesc });
      }

      for (const member of entry.members) {
        const memberId = `${entry.id}#${member.name}`;

        if (member.promoted) {
          const promotedDesc = await resolveFlatSkillDescriptor({
            projectDir: project.dir,
            projectSlug: project.slug,
            repoKey: entry.id,
            skillName: member.name,
            publicName: member.name,
            treeDigest: member.treeDigest,
            delivery: entry.delivery,
            vault,
            env,
          });

          if (promotedDesc) {
            results.push({
              lookupKey: `skill:${member.name}`,
              memberId,
              descriptor: promotedDesc,
            });

            memberDescriptors.set(memberId, promotedDesc);
          }

          continue;
        }

        const vaultSkill = vault
          ? getOwn(getOwn(vault.repos, entry.id)?.skills, member.name)
          : undefined;

        if (
          vaultSkill &&
          vaultSkill.treeDigest === member.treeDigest &&
          (await pathExists(getTreeDir(member.treeDigest, env)))
        ) {
          memberDescriptors.set(
            memberId,
            buildVaultSkillDescriptor(entry.id, member.name, member.treeDigest, env),
          );
        }
      }

      continue;
    }

    const hashIdx = entry.id.lastIndexOf("#");
    const repoKey = hashIdx === -1 ? "" : entry.id.slice(0, hashIdx);
    const upstreamSkillName = hashIdx === -1 ? entry.publicName : entry.id.slice(hashIdx + 1);
    const needsProjection = entry.mode === "manual" || entry.publicName !== upstreamSkillName;

    if (needsProjection) {
      const uri = formatActiveSkillUri(project.slug, entry.publicName);
      const managed = managedFor(entry.publicName);
      let desc: SkillDescriptor;

      if (entry.delivery === "copy") {
        desc = {
          uri,
          rootUri: skillRootFromUri(uri),
          dir: join(projectSkillsDir, entry.publicName),
          policy: {
            kind: "projectCopy",
            projectRoot: project.dir,
            projectSkillsRoot: projectSkillsDir,
            ...(managed?.kind === "copy" ? { expectedDigest: managed.treeDigest } : {}),
          },
        };
      } else {
        const expectedDigest = managed?.kind === "projection" ? managed.treeDigest : undefined;

        desc = {
          uri,
          rootUri: skillRootFromUri(uri),
          dir:
            managed?.kind === "projection"
              ? managed.target
              : join(projectSkillsDir, entry.publicName),
          policy: {
            kind: "storeProjection",
            projectionsRoot,
            treesRoot,
            allowedTrees: [
              { dir: getTreeDir(entry.treeDigest, env), expectedDigest: entry.treeDigest },
            ],
            ...(expectedDigest ? { expectedDigest } : {}),
          },
          ...(expectedDigest ? { immutableKey: `projection:${expectedDigest}:${uri}` } : {}),
        };
      }

      results.push({ lookupKey: `skill:${entry.publicName}`, descriptor: desc });

      continue;
    }

    const flatDesc = await resolveFlatSkillDescriptor({
      projectDir: project.dir,
      projectSlug: project.slug,
      repoKey,
      skillName: upstreamSkillName,
      publicName: entry.publicName,
      treeDigest: entry.treeDigest,
      delivery: entry.delivery,
      vault,
      env,
    });

    if (flatDesc) {
      results.push({ lookupKey: `skill:${entry.publicName}`, descriptor: flatDesc });
    }
  }

  return { entries: results, memberDescriptors };
}

async function discoverAllowedProjects(
  allowedRoots: ReadonlyArray<string>,
  observedProjects: ReadonlySet<string>,
  env: RuntimeEnv,
) {
  if (allowedRoots.length === 0) return [] as DiscoveredProject[];

  const knownProjects = await readKnownProjects(env).catch(() => [] as string[]);

  const candidates = new Set<string>(allowedRoots);

  for (const raw of [...knownProjects, ...observedProjects]) {
    const canonical = await realpath(raw).catch(() => null);

    if (!canonical) continue;

    if (allowedRoots.some((root) => isWithinCanonicalRoot(root, canonical))) {
      candidates.add(canonical);
    }
  }

  const ordered = [...candidates].sort(compareSkillUris);

  const loaded = await Promise.all(
    ordered.map(async (dir) => {
      const lock = await readProjectLock(dir).catch(() => null);

      if (!lock || lock.entries.length === 0) return null;

      const state = await readProjectState(dir).catch(() => null);

      return { dir, slug: formatProjectSlug(dir), lock, state } satisfies DiscoveredProject;
    }),
  );

  return loaded.filter((item): item is DiscoveredProject => item !== null);
}

export async function loadSingleProject(projectDir: string) {
  const canonical = await realpath(projectDir).catch(() => projectDir);

  const lock = await readProjectLock(canonical).catch(() => null);

  if (!lock || lock.entries.length === 0) return null;

  const state = await readProjectState(canonical).catch(() => null);

  return {
    dir: canonical,
    slug: formatProjectSlug(canonical),
    lock,
    state,
  } satisfies DiscoveredProject;
}

export async function collectActiveDescriptors(
  allowedRoots: ReadonlyArray<string>,
  observedProjects: ReadonlySet<string>,
  vault: VaultLock | null,
  env: RuntimeEnv,
) {
  const projects = await discoverAllowedProjects(allowedRoots, observedProjects, env);

  const descriptors: SkillDescriptor[] = [];

  for (const project of projects) {
    const resolved = await resolveProjectEntries(project, vault, env);

    for (const item of resolved.entries) {
      descriptors.push(item.descriptor);
    }
  }

  return descriptors;
}

export { resolveProjectEntries };
