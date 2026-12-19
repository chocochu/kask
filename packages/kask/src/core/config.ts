import { createStore, CrustStoreError, fileLock } from "@crustjs/store";

import { KaskConfigSchema, PartialKaskConfigSchema, validateWithSchema } from "../schemas";
import type { KaskConfig, RuntimeEnv } from "../types";
import { KaskError } from "./errors";
import { getConfigPath, getKaskHome } from "./paths";

export function defaultConfig(env: RuntimeEnv = process.env) {
  const config: KaskConfig = {
    version: 1,
    vaultDir: env.KASK_HOME ? getKaskHome(env) : "~/.kask",
    agents: {
      mode: "auto",
      pinned: [],
      disabled: [],
    },
    trust: {
      mode: "warn",
      hosts: ["github.com"],
      orgs: [],
      repos: [],
    },
    presets: {},
    defaults: {
      wholeRepoMode: "router",
      routerStrategy: "generate",
      copy: false,
      gitExclude: true,
    },
  };

  return config;
}

function mergeConfigWithDefaults(raw: unknown, env: RuntimeEnv) {
  const configPath = getConfigPath(env);
  const parsed = validateWithSchema(PartialKaskConfigSchema, raw, "config.json", configPath);
  const def = defaultConfig(env);

  const vaultDir =
    parsed.vaultDir && parsed.vaultDir.trim() !== "" ? parsed.vaultDir : def.vaultDir;

  const merged: KaskConfig = {
    version: 1,
    vaultDir,
    agents: {
      mode: parsed.agents?.mode ?? def.agents.mode,
      pinned: parsed.agents?.pinned ?? def.agents.pinned,
      disabled: parsed.agents?.disabled ?? def.agents.disabled,
    },
    trust: {
      mode: parsed.trust?.mode ?? def.trust.mode,
      hosts: parsed.trust?.hosts ?? def.trust.hosts,
      orgs: parsed.trust?.orgs ?? def.trust.orgs,
      repos: parsed.trust?.repos ?? def.trust.repos,
    },
    presets: parsed.presets ?? def.presets,
    defaults: {
      wholeRepoMode: parsed.defaults?.wholeRepoMode ?? def.defaults.wholeRepoMode,
      routerStrategy: parsed.defaults?.routerStrategy ?? def.defaults.routerStrategy,
      copy: parsed.defaults?.copy ?? def.defaults.copy,
      gitExclude: parsed.defaults?.gitExclude ?? def.defaults.gitExclude,
    },
  };

  return validateWithSchema(KaskConfigSchema, merged, "config.json", configPath);
}

function createConfigStore(env: RuntimeEnv) {
  return createStore({
    dirPath: getKaskHome(env),
    name: "config",
    lock: fileLock(),
    fields: {
      version: { raw: true },
      vaultDir: { raw: true },
      agents: { raw: true },
      trust: { raw: true },
      presets: { raw: true },
      defaults: { raw: true },
    },
  });
}

async function withConfigStore<T>(
  env: RuntimeEnv,
  run: (store: ReturnType<typeof createConfigStore>) => Promise<T>,
) {
  try {
    return await run(createConfigStore(env));
  } catch (error) {
    if (!(error instanceof CrustStoreError && error.is("PARSE"))) throw error;

    const configPath = getConfigPath(env);

    const summary =
      error.cause instanceof Error
        ? `Malformed JSON in config.json at "${configPath}": ${error.cause.message}.`
        : `Invalid config.json at "${configPath}": expected a JSON object.`;

    throw new KaskError("INVALID_SCHEMA", summary, {
      details: { path: configPath },
      hint: "Fix the JSON, or delete the file to reset all settings and presets to defaults.",
      cause: error,
    });
  }
}

export async function readConfig(env: RuntimeEnv = process.env) {
  const raw = await withConfigStore(env, (store) => store.read());

  return mergeConfigWithDefaults(raw, env);
}

export async function updateConfig(
  updater: (current: KaskConfig) => KaskConfig,
  env: RuntimeEnv = process.env,
) {
  const configPath = getConfigPath(env);
  let result!: KaskConfig;

  await withConfigStore(env, (store) =>
    store.update((raw) => {
      const current = mergeConfigWithDefaults(raw, env);

      result = validateWithSchema(KaskConfigSchema, updater(current), "config.json", configPath);

      return {
        version: result.version,
        vaultDir: result.vaultDir,
        agents: result.agents,
        trust: result.trust,
        presets: result.presets,
        defaults: result.defaults,
      };
    }),
  );

  return result;
}
