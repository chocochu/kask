import { lstat, readdir, readlink } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { getProjectSkillsDir, getScopeRoot, getTreeDir } from "../core/paths";
import { validateSkillDirectory } from "../core/spec";
import { hasTree, verifyTree } from "../core/store";
import { readVaultLock } from "../vault/catalog";
import {
  checkDestinationOwnership,
  makeStateKey,
  readProjectLock,
  readProjectState,
  resolveStateKeyPath,
} from "./io";
import type { RuntimeEnv } from "../types";

export interface DoctorIssue {
  severity: "error" | "warning";
  category: "spec" | "dangling-link" | "ownership" | "store" | "drift";
  path?: string;
  message: string;
}

export interface DoctorReport {
  ok: boolean;
  scopeRoot: string;
  issues: DoctorIssue[];
  summary: {
    errors: number;
    warnings: number;
    checkedSkills: number;
    checkedLinks: number;
  };
}

export async function runDoctor(options?: {
  projectDir?: string | undefined;
  global?: boolean | undefined;
  env?: RuntimeEnv | undefined;
}) {
  const env = options?.env ?? process.env;
  const globalScope = options?.global ?? false;
  const scopeRoot = getScopeRoot(options?.projectDir, globalScope, env);
  const issues: DoctorIssue[] = [];
  let checkedSkills = 0;
  let checkedLinks = 0;

  const vault = await readVaultLock(env);

  const lock = await readProjectLock(scopeRoot);

  const state = await readProjectState(scopeRoot);

  for (const [repoKey, repoRec] of Object.entries(vault.repos)) {
    for (const skill of Object.values(repoRec.skills)) {
      checkedSkills++;

      const treeDir = getTreeDir(skill.treeDigest, env);

      const verified = await verifyTree(skill.treeDigest, env);

      if (!verified.ok) {
        issues.push({
          severity: "error",
          category: "store",
          path: treeDir,
          message: `Vault skill "${repoKey}#${skill.name}": ${verified.reason}`,
        });

        continue;
      }

      const spec = await validateSkillDirectory(treeDir, {
        expectedName: skill.name,
        checkDirNameMatch: false,
      });

      if (!spec.valid) {
        issues.push({
          severity: "error",
          category: "spec",
          path: treeDir,
          message: `Vault skill "${repoKey}#${skill.name}" failed spec validation: ${spec.errors.join("; ")}`,
        });
      }
    }
  }

  for (const [stateKey] of Object.entries(state.managed)) {
    checkedLinks++;

    const absPath = resolveStateKeyPath(scopeRoot, stateKey);

    const conflict = await checkDestinationOwnership(absPath, stateKey, state);

    if (conflict) {
      issues.push({
        severity: "error",
        category: "ownership",
        path: stateKey,
        message: conflict.reason,
      });

      continue;
    }

    const st = await lstat(absPath).catch(() => null);

    if (!st) {
      issues.push({
        severity: "error",
        category: "drift",
        path: stateKey,
        message: `Managed path "${stateKey}" is recorded in .kask-state.json but missing on disk.`,
      });

      continue;
    }

    if (st.isSymbolicLink()) {
      const target = await readlink(absPath);

      const resolvedTarget = resolve(dirname(absPath), target);

      const targetExists = await lstat(resolvedTarget)
        .then(() => true)
        .catch(() => false);

      if (!targetExists) {
        issues.push({
          severity: "error",
          category: "dangling-link",
          path: stateKey,
          message: `Dangling symlink at "${stateKey}" -> "${target}".`,
        });
      }
    }
  }

  const projectSkillsDir = getProjectSkillsDir(scopeRoot);

  const diskSkills = await readdir(projectSkillsDir).catch(() => [] as string[]);

  for (const name of diskSkills) {
    if (name.startsWith(".")) continue;

    const absPath = join(projectSkillsDir, name);
    const key = makeStateKey(scopeRoot, absPath);

    const st = await lstat(absPath).catch(() => null);

    if (!st) continue;

    if (st.isSymbolicLink()) {
      const target = await readlink(absPath);

      const resolvedTarget = resolve(dirname(absPath), target);

      const exists = await lstat(resolvedTarget)
        .then(() => true)
        .catch(() => false);

      if (!exists) {
        if (!state.managed[key]) {
          issues.push({
            severity: "warning",
            category: "dangling-link",
            path: key,
            message: `Unmanaged dangling symlink at "${key}" -> "${target}".`,
          });
        }

        continue;
      }
    }

    const spec = await validateSkillDirectory(absPath, {
      expectedName: name,
      checkDirNameMatch: true,
    });

    if (!spec.valid) {
      const isManaged = Boolean(state.managed[key]);

      issues.push({
        severity: isManaged ? "error" : "warning",
        category: "spec",
        path: key,
        message: isManaged
          ? `Active skill "${key}" failed Agent Skills spec check: ${spec.errors.join("; ")}`
          : `[external] Unmanaged skill "${key}" failed Agent Skills spec check: ${spec.errors.join("; ")}`,
      });
    }
  }

  if (lock) {
    for (const entry of lock.entries) {
      const key = makeStateKey(scopeRoot, join(projectSkillsDir, entry.publicName));

      if (!state.managed[key]) {
        issues.push({
          severity: "warning",
          category: "drift",
          path: key,
          message: `Lockfile entry "${entry.publicName}" is not materialized on disk. Run \`kask install\`.`,
        });
      }

      if (entry.kind === "skill") {
        if (!(await hasTree(entry.treeDigest, env))) {
          issues.push({
            severity: "error",
            category: "store",
            path: key,
            message: `Pinned tree ${entry.treeDigest} for "${entry.publicName}" is missing from ~/.kask/store/trees/. Run \`kask install\`.`,
          });
        }

        const [repoKey, skillName] = entry.id.split("#");

        const vaultSkill =
          repoKey && skillName ? vault.repos[repoKey]?.skills[skillName] : undefined;

        if (vaultSkill && vaultSkill.treeDigest !== entry.treeDigest) {
          issues.push({
            severity: "warning",
            category: "drift",
            path: key,
            message: `Active skill "${entry.publicName}" is pinned to ${entry.treeDigest.slice(0, 19)} while vault has ${vaultSkill.treeDigest.slice(0, 19)}. Run \`kask upgrade\` to update.`,
          });
        }
      } else {
        for (const m of entry.members) {
          if (!(await hasTree(m.treeDigest, env))) {
            issues.push({
              severity: "error",
              category: "store",
              path: key,
              message: `Pinned member tree ${m.treeDigest} for "${entry.publicName}/${m.name}" is missing from store.`,
            });
          }
        }
      }
    }
  }

  const errors = issues.filter((i) => i.severity === "error").length;
  const warnings = issues.filter((i) => i.severity === "warning").length;

  return {
    ok: errors === 0,
    scopeRoot,
    issues,
    summary: {
      errors,
      warnings,
      checkedSkills,
      checkedLinks,
    },
  } satisfies DoctorReport;
}
