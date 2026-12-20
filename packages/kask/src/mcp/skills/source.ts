import { realpath } from "node:fs/promises";

import { ProtocolError, ProtocolErrorCode, type Resource } from "@modelcontextprotocol/server";
import {
  type Skill,
  SkillsExtension,
  type SkillSource,
} from "@modelcontextprotocol/server/ext/skills";

import { mapWithConcurrency } from "../../core/concurrency";
import type { RuntimeEnv } from "../../types";
import { readVaultLock } from "../../vault/catalog";
import { isWithinCanonicalRoot } from "../boundary";
import {
  buildVaultSkillDescriptor,
  collectActiveDescriptors,
  collectBundledDescriptors,
  collectVaultDescriptors,
  loadSingleProject,
  resolveProjectEntries,
  type SkillDescriptor,
} from "./descriptors";
import {
  type LoadedSkillDir,
  loadSkillFromDirectory,
  type LoadSkillResult,
  readVerifiedSkillFile,
} from "./loader";
import {
  canonicalizeSkillUri,
  compareSkillUris,
  decodeSkillCursor,
  encodeSkillCursor,
  formatProjectSlug,
  type McpSkillsMode,
} from "./uri";

const PAGE_SIZE = 100;
const LOAD_CONCURRENCY = 8;

type WarningLogger = (path: string, message: string) => void;

function defaultStderrWarning(path: string, message: string) {
  process.stderr.write(`[kask mcp] skills: ${path}: ${message}\n`);
}

function paginateItems<T>(
  items: ReadonlyArray<T>,
  cursor: string | undefined,
  keyOf: (item: T) => string,
  pageSize = PAGE_SIZE,
) {
  let start = 0;

  if (cursor !== undefined) {
    const after = decodeSkillCursor(cursor);

    if (after === undefined) {
      throw new ProtocolError(ProtocolErrorCode.InvalidParams, "Invalid cursor");
    }

    start = items.findIndex((item) => compareSkillUris(keyOf(item), after) > 0);

    if (start === -1) start = items.length;
  }

  const end = Math.min(items.length, start + pageSize);
  const page = items.slice(start, end);
  const last = page.at(-1);

  return end < items.length && last !== undefined
    ? { items: page, nextCursor: encodeSkillCursor(keyOf(last)) }
    : { items: page };
}

function classifyUriAuthority(canonicalUri: string) {
  const parsed = URL.parse(canonicalUri);

  if (!parsed || parsed.protocol !== "skill:") return undefined;

  if (parsed.host === "vault") return "vault" as const;

  if (parsed.host === "active") return "active" as const;

  return "bundled" as const;
}

function findLongestPrefixMatch<T extends { readonly rootUri: string }>(
  items: Iterable<T>,
  targetUri: string,
) {
  let best: T | undefined;

  for (const item of items) {
    if (targetUri !== item.rootUri && !targetUri.startsWith(`${item.rootUri}/`)) continue;

    if (!best || item.rootUri.length > best.rootUri.length) {
      best = item;
    }
  }

  return best;
}

export interface KaskSkillsService {
  readonly source: SkillSource;
  readonly extension: SkillsExtension;
  readonly observeProject: (projectDir: string) => Promise<void>;
  readonly invalidateProject: (projectDir: string) => Promise<void>;
  readonly resolveServableVaultUri: (
    repoKey: string,
    skillName: string,
    treeDigest: string,
  ) => Promise<string | undefined>;
  readonly resolveProjectSkillUris: (projectDir: string) => Promise<{
    readonly byEntryKey: ReadonlyMap<string, string>;
    readonly byMemberId: ReadonlyMap<string, string>;
  }>;
}

interface PublishedEntry {
  readonly rootUri: string;
  readonly identity: string;
  readonly loaded: LoadedSkillDir;
}

function descriptorIdentity(desc: SkillDescriptor) {
  if (desc.immutableKey) return desc.immutableKey;

  const expectedDigest = "expectedDigest" in desc.policy ? (desc.policy.expectedDigest ?? "") : "";

  return JSON.stringify([desc.uri, desc.dir, desc.policy.kind, expectedDigest]);
}

export function createKaskSkillsSource(options: {
  allowedRoots: ReadonlyArray<string>;
  mode: McpSkillsMode;
  env: RuntimeEnv;
  pageSize?: number | undefined;
  onWarning?: WarningLogger | undefined;
}) {
  const immutableCache = new Map<string, LoadSkillResult>();
  const publishedCache = new Map<string, PublishedEntry>();
  const observedProjects = new Set<string>();
  const warnedFailures = new Map<string, string>();
  const bundledDescriptors = collectBundledDescriptors();
  const bundledByUri = new Map(bundledDescriptors.map((d) => [d.uri, d]));
  const pageSize = options.pageSize ?? PAGE_SIZE;
  const warn = options.onWarning ?? defaultStderrWarning;

  const loadDescriptor = async (desc: SkillDescriptor, reportFailure: boolean) => {
    const res = await loadSkillFromDirectory({
      rootUri: desc.rootUri,
      dir: desc.dir,
      policy: desc.policy,
      immutableKey: desc.immutableKey,
      cache: immutableCache,
    });

    if (!res.ok) {
      if (reportFailure) {
        const failureKey = `${descriptorIdentity(desc)}\0${res.reason}`;

        if (warnedFailures.get(desc.uri) !== failureKey) {
          warnedFailures.set(desc.uri, failureKey);

          warn(desc.uri, res.reason);
        }
      }

      return undefined;
    }

    warnedFailures.delete(desc.uri);

    return res.loaded;
  };

  const loadAndPublish = async (desc: SkillDescriptor, reportFailure: boolean) => {
    const loaded = await loadDescriptor(desc, reportFailure);

    if (loaded) {
      publishedCache.set(loaded.skill.uri, {
        rootUri: loaded.rootUri,
        identity: descriptorIdentity(desc),
        loaded,
      });
    } else {
      publishedCache.delete(desc.uri);
    }

    return loaded;
  };

  const deduplicateDescriptors = (lists: ReadonlyArray<ReadonlyArray<SkillDescriptor>>) => {
    const byUri = new Map<string, SkillDescriptor>();

    for (const list of lists) {
      for (const desc of list) {
        const existing = byUri.get(desc.uri);

        if (!existing) {
          byUri.set(desc.uri, desc);

          continue;
        }

        if (existing.dir !== desc.dir) {
          warn(desc.uri, `duplicate descriptor ignored for ${desc.dir} (kept ${existing.dir})`);
        }
      }
    }

    return byUri;
  };

  const descriptorsForAuthority = async (authority: "bundled" | "vault" | "active") => {
    if (authority === "bundled") return bundledByUri;

    if (authority === "vault") {
      const vault = await readVaultLock(options.env);

      return deduplicateDescriptors([collectVaultDescriptors(vault, options.env)]);
    }

    const vault = await readVaultLock(options.env).catch(() => null);

    const active = await collectActiveDescriptors(
      options.allowedRoots,
      observedProjects,
      vault,
      options.env,
    );

    return deduplicateDescriptors([active]);
  };

  const collectListedDescriptors = async () => {
    if (options.mode === "bundled") {
      return [...bundledDescriptors].sort((a, b) => compareSkillUris(a.uri, b.uri));
    }

    if (options.mode === "vault") {
      const vault = await readVaultLock(options.env);

      const byUri = deduplicateDescriptors([collectVaultDescriptors(vault, options.env)]);

      return [...byUri.values()].sort((a, b) => compareSkillUris(a.uri, b.uri));
    }

    if (options.mode === "active") {
      const vault = await readVaultLock(options.env).catch(() => null);

      const active = await collectActiveDescriptors(
        options.allowedRoots,
        observedProjects,
        vault,
        options.env,
      );

      const byUri = deduplicateDescriptors([bundledDescriptors, active]);

      return [...byUri.values()].sort((a, b) => compareSkillUris(a.uri, b.uri));
    }

    const vault = await readVaultLock(options.env);

    const active = await collectActiveDescriptors(
      options.allowedRoots,
      observedProjects,
      vault,
      options.env,
    );

    const byUri = deduplicateDescriptors([
      bundledDescriptors,
      active,
      collectVaultDescriptors(vault, options.env),
    ]);

    return [...byUri.values()].sort((a, b) => compareSkillUris(a.uri, b.uri));
  };

  const loadListed = async () => {
    const descriptors = await collectListedDescriptors();

    const listedUris = new Set(descriptors.map((desc) => desc.uri));

    for (const uri of warnedFailures.keys()) {
      if (!listedUris.has(uri)) warnedFailures.delete(uri);
    }

    const loaded = await mapWithConcurrency(descriptors, LOAD_CONCURRENCY, (desc) =>
      loadAndPublish(desc, true),
    );

    return loaded
      .filter((item): item is LoadedSkillDir => item !== undefined)
      .sort((a, b) => compareSkillUris(a.skill.uri, b.skill.uri));
  };

  const resolveLoadedForResource = async (canonicalUri: string) => {
    const authority = classifyUriAuthority(canonicalUri);

    if (!authority) return undefined;

    const descriptors = await descriptorsForAuthority(authority);

    const owning = findLongestPrefixMatch(descriptors.values(), canonicalUri);

    if (!owning) {
      const stale = findLongestPrefixMatch(publishedCache.values(), canonicalUri);

      if (stale) {
        publishedCache.delete(stale.loaded.skill.uri);

        warnedFailures.delete(stale.loaded.skill.uri);
      }

      return undefined;
    }

    const identity = descriptorIdentity(owning);
    const published = publishedCache.get(owning.uri);

    if (published && published.identity === identity) {
      return published.loaded;
    }

    publishedCache.delete(owning.uri);

    return loadAndPublish(owning, true);
  };

  const source = {
    async list({ cursor }: { cursor?: string | undefined } = {}) {
      const loaded = await loadListed();

      const page = paginateItems(
        loaded.map((item) => item.skill),
        cursor,
        (skill: Skill) => skill.uri,
        pageSize,
      );

      return page.nextCursor === undefined
        ? { skills: [...page.items] }
        : { skills: [...page.items], nextCursor: page.nextCursor };
    },

    async get(rawUri: string) {
      const canonical = canonicalizeSkillUri(rawUri);

      if (!canonical) return undefined;

      const authority = classifyUriAuthority(canonical);

      if (!authority) return undefined;

      const descriptors = await descriptorsForAuthority(authority);

      const desc = descriptors.get(canonical);

      if (!desc) {
        warnedFailures.delete(canonical);

        return undefined;
      }

      const loaded = await loadAndPublish(desc, true);

      return loaded?.skill;
    },

    async read(rawUri: string) {
      const canonical = canonicalizeSkillUri(rawUri);

      if (!canonical) return undefined;

      const loaded = await resolveLoadedForResource(canonical);

      if (!loaded) return undefined;

      return readVerifiedSkillFile(loaded, canonical);
    },

    async readDirectory(rawUri: string, { cursor }: { cursor?: string | undefined } = {}) {
      const canonical = canonicalizeSkillUri(rawUri);

      if (!canonical) return undefined;

      const loaded = await resolveLoadedForResource(canonical);

      if (!loaded) return undefined;

      const children = loaded.dirs.get(canonical);

      if (!children) return undefined;

      const page = paginateItems(children, cursor, (child: Resource) => child.uri, pageSize);

      return page.nextCursor === undefined
        ? { resources: [...page.items] }
        : { resources: [...page.items], nextCursor: page.nextCursor };
    },

    async listResources() {
      const loaded = await loadListed();

      return loaded.map((item) => item.manifestResource);
    },
  } satisfies SkillSource;

  const observeProject = async (projectDir: string) => {
    const canonical = await realpath(projectDir).catch(() => null);

    if (!canonical) return;

    if (options.allowedRoots.some((root) => isWithinCanonicalRoot(root, canonical))) {
      observedProjects.add(canonical);
    }
  };

  const invalidateProject = async (projectDir: string) => {
    const canonical = await realpath(projectDir).catch(() => projectDir);

    const prefix = `skill://active/${formatProjectSlug(canonical)}/`;

    for (const uri of publishedCache.keys()) {
      if (uri.startsWith(prefix)) publishedCache.delete(uri);
    }
  };

  const resolveServableVaultUri = async (
    repoKey: string,
    skillName: string,
    treeDigest: string,
  ) => {
    const desc = buildVaultSkillDescriptor(repoKey, skillName, treeDigest, options.env);

    const loaded = await loadDescriptor(desc, false);

    return loaded?.skill.uri;
  };

  const resolveProjectSkillUris = async (projectDir: string) => {
    await observeProject(projectDir);

    const project = await loadSingleProject(projectDir);

    const byEntryKey = new Map<string, string>();
    const byMemberId = new Map<string, string>();

    if (!project) return { byEntryKey, byMemberId };

    const vault = await readVaultLock(options.env).catch(() => null);

    const resolved = await resolveProjectEntries(project, vault, options.env);

    await mapWithConcurrency(resolved.entries, LOAD_CONCURRENCY, async (item) => {
      const loaded = await loadDescriptor(item.descriptor, false);

      if (!loaded) return;

      byEntryKey.set(item.lookupKey, loaded.skill.uri);

      if (item.memberId) byMemberId.set(item.memberId, loaded.skill.uri);
    });

    const extraMembers = [...resolved.memberDescriptors.entries()].filter(
      ([memberId]) => !byMemberId.has(memberId),
    );

    await mapWithConcurrency(extraMembers, LOAD_CONCURRENCY, async ([memberId, desc]) => {
      const loaded = await loadDescriptor(desc, false);

      if (loaded) byMemberId.set(memberId, loaded.skill.uri);
    });

    return { byEntryKey, byMemberId };
  };

  const extension = new SkillsExtension({
    source,
    baseUri: "skill://",
    cacheHint: { ttlMs: 0, cacheScope: "private" },
    onWarning: (warning) => warn(warning.path, warning.message),
  });

  return {
    source,
    extension,
    observeProject,
    invalidateProject,
    resolveServableVaultUri,
    resolveProjectSkillUris,
  } satisfies KaskSkillsService;
}
