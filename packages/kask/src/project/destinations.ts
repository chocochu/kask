import { lstat } from "node:fs/promises";
import { dirname, join, relative } from "node:path";

import { formatCanonicalSkillId } from "../core/addressing";
import { computeMaterializedCopyDigest, computeTreeDigest, hasGitMetadata } from "../core/digest";
import { KaskError } from "../core/errors";
import { getProjectSkillsDir } from "../core/paths";
import { assertTreePresent } from "../core/store";
import type { DeliveryMode, ManagedPathRecord, ProjectLock, RuntimeEnv } from "../types";
import { atomicReplaceWithCopy, atomicReplaceWithSymlink, makeStateKey } from "./io";
import { buildAliasProjection, buildManualProjection, buildRouterProjection } from "./projections";

export interface DesiredDestination {
  stateKey: string;
  absPath: string;
  entryId: string;
  kind: "symlink" | "copy" | "projection";
  sourceDir: string;
  sourceIsProjection: boolean;
  symlinkTarget?: string;
  adapter?: string;
  expectedDigest?: string;
}

export async function planDesiredDestinations(options: {
  scopeRoot: string;
  nextLock: ProjectLock;
  activeAdapterDirs: ReadonlyArray<{ id: string; baseDir: string }>;
  frozen: boolean;
  env: RuntimeEnv;
}) {
  const { scopeRoot, nextLock, activeAdapterDirs, frozen, env } = options;
  const warnings: string[] = [];
  const desired = new Map<string, DesiredDestination>();
  const publicNamesSeen = new Map<string, string>();

  function registerCanonicalAndAdapters(params: {
    publicName: string;
    entryId: string;
    kind: "symlink" | "copy" | "projection";
    sourceDir: string;
    sourceIsProjection: boolean;
    delivery: DeliveryMode;
    expectedDigest?: string;
  }) {
    const existingOwner = publicNamesSeen.get(params.publicName);

    if (existingOwner && existingOwner !== params.entryId) {
      throw new KaskError(
        "COLLISION",
        `Public skill name "${params.publicName}" collides between "${existingOwner}" and "${params.entryId}".`,
        {
          details: { publicName: params.publicName, existingOwner, entryId: params.entryId },
          hint: "Use --name to disambiguate.",
        },
      );
    }

    publicNamesSeen.set(params.publicName, params.entryId);

    const canonicalAbs = join(getProjectSkillsDir(scopeRoot), params.publicName);
    const canonicalKey = makeStateKey(scopeRoot, canonicalAbs);
    const canonicalKind = params.delivery === "copy" ? "copy" : params.kind;

    desired.set(canonicalKey, {
      stateKey: canonicalKey,
      absPath: canonicalAbs,
      entryId: params.entryId,
      kind: canonicalKind,
      sourceDir: params.sourceDir,
      sourceIsProjection: params.sourceIsProjection,
      ...(canonicalKind === "copy" ? {} : { symlinkTarget: params.sourceDir }),
      ...(params.expectedDigest !== undefined ? { expectedDigest: params.expectedDigest } : {}),
    });

    for (const adapter of activeAdapterDirs) {
      const adapterAbs = join(adapter.baseDir, params.publicName);
      const adapterKey = makeStateKey(scopeRoot, adapterAbs);
      const relTarget = relative(dirname(adapterAbs), canonicalAbs);

      desired.set(adapterKey, {
        stateKey: adapterKey,
        absPath: adapterAbs,
        entryId: params.entryId,
        kind: "symlink",
        sourceDir: canonicalAbs,
        sourceIsProjection: false,
        symlinkTarget: relTarget,
        adapter: adapter.id,
      });
    }
  }

  function registerProjection(
    publicName: string,
    entryId: string,
    delivery: DeliveryMode,
    proj: { dir: string; digest: string },
  ) {
    registerCanonicalAndAdapters({
      publicName,
      entryId,
      kind: "projection",
      sourceDir: proj.dir,
      sourceIsProjection: true,
      delivery,
      expectedDigest: proj.digest,
    });
  }

  async function registerFlatSkill(
    publicName: string,
    entryId: string,
    treeDigest: string,
    delivery: DeliveryMode,
  ) {
    const treeDir = await assertTreePresent(treeDigest, env);

    registerCanonicalAndAdapters({
      publicName,
      entryId,
      kind: "symlink",
      sourceDir: treeDir,
      sourceIsProjection: false,
      delivery,
      expectedDigest: treeDigest,
    });
  }

  for (const entry of nextLock.entries) {
    if (entry.kind === "skill") {
      const hashIdx = entry.id.lastIndexOf("#");
      const upstreamSkillName = hashIdx !== -1 ? entry.id.slice(hashIdx + 1) : entry.publicName;

      if (entry.mode === "manual" || entry.publicName !== upstreamSkillName) {
        const projOpts = { treeDigest: entry.treeDigest, publicName: entry.publicName, env };

        const proj =
          entry.mode === "manual"
            ? await buildManualProjection(projOpts)
            : await buildAliasProjection(projOpts);

        registerProjection(entry.publicName, entry.id, entry.delivery, proj);
      } else {
        await registerFlatSkill(entry.publicName, entry.id, entry.treeDigest, entry.delivery);
      }
    } else if (entry.kind === "pack") {
      const proj = await buildRouterProjection({
        strategy: entry.routerStrategy,
        publicName: entry.publicName,
        repoLabel: entry.id,
        members: entry.members,
        upstreamRouterSkill: entry.upstreamRouterSkill,
        env,
      });

      if (frozen && entry.projectionDigest && entry.projectionDigest !== proj.digest) {
        throw new KaskError(
          "FROZEN_LOCKFILE",
          `Frozen lockfile projection mismatch for pack "${entry.publicName}": lockfile pins ${entry.projectionDigest}, rebuilt ${proj.digest}.`,
          {
            details: {
              publicName: entry.publicName,
              expected: entry.projectionDigest,
              actual: proj.digest,
            },
          },
        );
      }

      entry.projectionDigest = proj.digest;

      warnings.push(...proj.warnings);

      registerProjection(entry.publicName, entry.id, entry.delivery, proj);

      for (const member of entry.members) {
        if (!member.promoted) continue;

        await registerFlatSkill(
          member.name,
          formatCanonicalSkillId(entry.id, member.name),
          member.treeDigest,
          entry.delivery,
        );
      }
    }
  }

  return { desired, warnings };
}

export function createCopyDigestCache() {
  const cache = new Map<string, string>();

  return async (dest: DesiredDestination) => {
    const cached = cache.get(dest.stateKey);

    if (cached) return cached;

    const digest = await computeMaterializedCopyDigest(dest.sourceDir, true);

    cache.set(dest.stateKey, digest);

    return digest;
  };
}

export async function materializeDestination(
  dest: DesiredDestination,
  meta: Pick<ManagedPathRecord, "entryId" | "adapter" | "createdDirs">,
  getExpectedCopyDigest: (dest: DesiredDestination) => Promise<string>,
) {
  if (dest.kind === "copy") {
    let alreadyCurrentDigest: string | null = null;

    const existingStat = await lstat(dest.absPath).catch(() => null);

    if (
      existingStat?.isDirectory() &&
      !existingStat.isSymbolicLink() &&
      !(await hasGitMetadata(dest.absPath))
    ) {
      const expectedCopyDigest = await getExpectedCopyDigest(dest);

      const currDigest = await computeTreeDigest(dest.absPath).catch(() => null);

      if (currDigest && currDigest === expectedCopyDigest) alreadyCurrentDigest = currDigest;
    }

    const finalDigest =
      alreadyCurrentDigest ?? (await atomicReplaceWithCopy(dest.absPath, dest.sourceDir, true));

    return { ...meta, kind: "copy", treeDigest: finalDigest } satisfies ManagedPathRecord;
  }

  const target = dest.symlinkTarget ?? dest.sourceDir;

  await atomicReplaceWithSymlink(dest.absPath, target);

  if (dest.kind === "projection") {
    return {
      ...meta,
      kind: "projection",
      target,
      treeDigest: dest.expectedDigest ?? "",
    } satisfies ManagedPathRecord;
  }

  return {
    ...meta,
    kind: "symlink",
    target,
    ...(dest.expectedDigest ? { treeDigest: dest.expectedDigest } : {}),
  } satisfies ManagedPathRecord;
}
