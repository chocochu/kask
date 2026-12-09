import { z } from "zod";
import { KaskError } from "./core/errors";

export const AgentModeSchema = z.enum(["auto", "pinned"]);

export const TrustModeSchema = z.enum(["open", "warn", "strict"]);

export const WholeRepoModeSchema = z.enum(["router", "flat"]);

export const RouterStrategySchema = z.enum(["generate", "upstream"]);

export const ActivationModeSchema = z.enum(["flat", "manual", "router"]);

export const DeliveryModeSchema = z.enum(["symlink", "copy"]);

const KaskAgentsConfigSchema = z.object({
  mode: AgentModeSchema,
  pinned: z.array(z.string()),
  disabled: z.array(z.string()),
});

const KaskTrustConfigSchema = z.object({
  mode: TrustModeSchema,
  hosts: z.array(z.string()),
  orgs: z.array(z.string()),
  repos: z.array(z.string()),
});

const KaskDefaultsConfigSchema = z.object({
  wholeRepoMode: WholeRepoModeSchema,
  routerStrategy: RouterStrategySchema,
  copy: z.boolean(),
  gitExclude: z.boolean(),
});

export const KaskConfigSchema = z.object({
  version: z.literal(1),
  vaultDir: z.string().min(1),
  agents: KaskAgentsConfigSchema,
  trust: KaskTrustConfigSchema,
  presets: z.record(z.string(), z.array(z.string())),
  defaults: KaskDefaultsConfigSchema,
});

export const PartialKaskConfigSchema = z.object({
  version: z.literal(1).optional(),
  vaultDir: z.string().optional(),
  agents: KaskAgentsConfigSchema.partial().optional(),
  trust: KaskTrustConfigSchema.partial().optional(),
  presets: z.record(z.string(), z.array(z.string())).optional(),
  defaults: KaskDefaultsConfigSchema.partial().optional(),
});

export const VaultSkillRecordSchema = z.object({
  name: z.string().min(1),
  sourcePath: z.string(),
  commitSha: z.string(),
  treeDigest: z.string().min(1),
  description: z.string(),
  hasScripts: z.boolean(),
  hasNativeInvocationFeatures: z.boolean(),
  installedAt: z.string(),
  updatedAt: z.string(),
  tags: z.array(z.string()).exactOptional(),
});

export const VaultRepoRecordSchema = z.object({
  source: z.string(),
  sourceType: z.enum(["git", "local"]).exactOptional(),
  host: z.string(),
  owner: z.string(),
  repo: z.string(),
  ref: z.string(),
  selection: z.union([z.literal("all"), z.array(z.string())]),
  detectedRouter: z.string().nullable().exactOptional(),
  availableSkills: z.array(z.string()),
  skills: z.record(z.string(), VaultSkillRecordSchema),
});

export const VaultLockSchema = z.object({
  version: z.literal(1),
  repos: z.record(z.string(), VaultRepoRecordSchema),
});

export const SkillSourceMetaSchema = z.object({
  type: z.enum(["git", "local"]),
  locator: z.string(),
  host: z.string(),
  owner: z.string(),
  repo: z.string(),
  ref: z.string(),
  commitSha: z.string().exactOptional(),
  sourcePath: z.string().exactOptional(),
});

export const ProjectSkillEntrySchema = z.object({
  id: z.string().min(1),
  publicName: z.string().min(1),
  kind: z.literal("skill"),
  mode: z.enum(["flat", "manual"]),
  delivery: DeliveryModeSchema,
  source: SkillSourceMetaSchema.extend({
    commitSha: z.string(),
    sourcePath: z.string(),
  }),
  treeDigest: z.string().min(1),
});

export const PackMemberRecordSchema = z.object({
  name: z.string().min(1),
  sourcePath: z.string(),
  commitSha: z.string(),
  treeDigest: z.string().min(1),
  promoted: z.boolean(),
  description: z.string().exactOptional(),
});

export const ProjectPackEntrySchema = z.object({
  id: z.string().min(1),
  publicName: z.string().min(1),
  kind: z.literal("pack"),
  mode: z.literal("router"),
  routerStrategy: RouterStrategySchema,
  upstreamRouterSkill: z.string().nullable(),
  delivery: DeliveryModeSchema,
  members: z.array(PackMemberRecordSchema),
  source: SkillSourceMetaSchema,
  projectionDigest: z.string().exactOptional(),
});

export const ProjectLockEntrySchema = z.discriminatedUnion("kind", [
  ProjectSkillEntrySchema,
  ProjectPackEntrySchema,
]);

export const ProjectLockSchema = z.object({
  version: z.literal(1),
  projectionVersion: z.literal(1),
  entries: z.array(ProjectLockEntrySchema),
});

export const ManagedPathRecordSchema = z.object({
  entryId: z.string().min(1),
  kind: z.enum(["symlink", "copy", "projection"]),
  target: z.string().exactOptional(),
  treeDigest: z.string().exactOptional(),
  adapter: z.string().exactOptional(),
  createdDirs: z.array(z.string()).exactOptional(),
});

export const ProjectStateSchema = z.object({
  version: z.literal(1),
  managed: z.record(z.string(), ManagedPathRecordSchema),
});

export const KnownProjectsRegistrySchema = z.object({
  version: z.literal(1),
  projects: z.array(z.string()),
});

export type AgentMode = z.infer<typeof AgentModeSchema>;

export type TrustMode = z.infer<typeof TrustModeSchema>;

export type WholeRepoMode = z.infer<typeof WholeRepoModeSchema>;

export type RouterStrategy = z.infer<typeof RouterStrategySchema>;

export type ActivationMode = z.infer<typeof ActivationModeSchema>;

export type DeliveryMode = z.infer<typeof DeliveryModeSchema>;

export type KaskConfig = z.infer<typeof KaskConfigSchema>;

export type VaultSkillRecord = z.infer<typeof VaultSkillRecordSchema>;

export type VaultRepoRecord = z.infer<typeof VaultRepoRecordSchema>;

export type VaultLock = z.infer<typeof VaultLockSchema>;

export type SkillSourceMeta = z.infer<typeof SkillSourceMetaSchema>;

export type ProjectSkillEntry = z.infer<typeof ProjectSkillEntrySchema>;

export type PackMemberRecord = z.infer<typeof PackMemberRecordSchema>;

export type ProjectPackEntry = z.infer<typeof ProjectPackEntrySchema>;

export type ProjectLockEntry = z.infer<typeof ProjectLockEntrySchema>;

export type ProjectLock = z.infer<typeof ProjectLockSchema>;

export type ManagedPathRecord = z.infer<typeof ManagedPathRecordSchema>;

export type ProjectState = z.infer<typeof ProjectStateSchema>;

export type KnownProjectsRegistry = z.infer<typeof KnownProjectsRegistrySchema>;

function formatZodIssues(issues: ReadonlyArray<z.core.$ZodIssue>) {
  return issues
    .slice(0, 5)
    .map((issue) => {
      const path = issue.path.length > 0 ? `${issue.path.join(".")}: ` : "";

      return `${path}${issue.message}`;
    })
    .join("; ");
}

export function validateWithSchema<T>(
  schema: z.ZodType<T>,
  value: unknown,
  label: string,
  filePath: string,
) {
  const result = schema.safeParse(value);

  if (!result.success) {
    throw new KaskError(
      "INVALID_SCHEMA",
      `Invalid ${label} at "${filePath}": ${formatZodIssues(result.error.issues)}`,
      {
        details: {
          path: filePath,
          issues: result.error.issues.map((i) => ({
            path: i.path.join("."),
            message: i.message,
          })),
        },
      },
    );
  }

  return result.data;
}

export function parsePersistedJson<T>(
  schema: z.ZodType<T>,
  raw: string,
  label: string,
  filePath: string,
) {
  let parsed: unknown;

  try {
    parsed = JSON.parse(raw);
  } catch (err) {
    const detail = err instanceof Error ? err.message : String(err);

    throw new KaskError(
      "INVALID_SCHEMA",
      `Malformed JSON in ${label} at "${filePath}": ${detail}`,
      {
        details: { path: filePath },
        cause: err,
      },
    );
  }

  return validateWithSchema(schema, parsed, label, filePath);
}
