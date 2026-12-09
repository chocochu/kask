export type {
  ActivationMode,
  AgentMode,
  DeliveryMode,
  KaskConfig,
  KnownProjectsRegistry,
  ManagedPathRecord,
  PackMemberRecord,
  ProjectLock,
  ProjectLockEntry,
  ProjectPackEntry,
  ProjectSkillEntry,
  ProjectState,
  RouterStrategy,
  SkillSourceMeta,
  TrustMode,
  VaultLock,
  VaultRepoRecord,
  VaultSkillRecord,
  WholeRepoMode,
} from "./schemas";

export interface SkillFrontmatter {
  name: string;
  description: string;
  license?: string;
  compatibility?: string;
  metadata?: Record<string, unknown>;
  "allowed-tools"?: string;
  "disable-model-invocation"?: boolean;
  "user-invocable"?: boolean;
  context?: string;
  [key: string]: unknown;
}

export interface ParsedSkill {
  frontmatter: SkillFrontmatter;
  rawFrontmatter: string;
  body: string;
  raw: string;
  hasNativeInvocationFeatures: boolean;
  nativeInvocationReasons: string[];
}

export interface SpecValidationResult {
  valid: boolean;
  errors: string[];
  warnings: string[];
  parsed?: ParsedSkill;
  hasScripts: boolean;
}

export type PromptPickerType = "/" | "$" | "none";

export interface AgentCapability {
  id: string;
  name: string;
  universal: boolean;
  globalAdapter?: boolean;
  projectDir: string;
  globalDir: string | null;
  globalEnvVar?: string;
  globalEnvSubdir?: string;
  configDirEnvVar?: string;
  promptPicker: PromptPickerType;
  supportsDisableModelInvocation: boolean;
  supportsOpenAiYaml: boolean;
  supportsUserInvocable: boolean;
  discoveryBehavior: string;
  detectDirs: string[];
  detectBinaries?: string[];
  detectSettingsFiles?: string[];
  hooksSupported?: boolean;
  mcpSupported?: boolean;
}

export interface DetectedAgent {
  capability: AgentCapability;
  detected: boolean;
  reasons: string[];
  active: boolean;
  disabled: boolean;
  pinned: boolean;
}

export interface RuntimeEnv {
  HOME?: string;
  KASK_HOME?: string;
  PATH?: string;
  XDG_CONFIG_HOME?: string;
  CLAUDE_CONFIG_DIR?: string;
  GITHUB_TOKEN?: string;
  GH_TOKEN?: string;
  KASK_BYPASS?: string;
  KASK_MCP_ALLOWED_ROOTS?: string;
  [key: string]: string | undefined;
}
