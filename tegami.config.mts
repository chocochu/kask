#!/usr/bin/env node
import { spawn } from "node:child_process";

import { PackagePublishTask, tegami } from "tegami";
import type {
  PackagePublishTaskResult,
  PublishTaskRunContext,
  TegamiPlugin,
  WorkspacePackage,
} from "tegami";
import { runCli } from "tegami/cli";
import { github } from "tegami/plugins/github";
import { NpmPackage } from "tegami/providers/npm";

function isCrustPackage(pkg: WorkspacePackage): pkg is NpmPackage {
  return pkg instanceof NpmPackage && "crust" in pkg.manifest;
}

function runProcess(command: string, args: string[], cwd: string, inheritStdio = false) {
  return new Promise<{ exitCode: number; stdout: string; stderr: string }>((resolve, reject) => {
    const child = spawn(command, args, {
      cwd,
      stdio: inheritStdio ? "inherit" : ["ignore", "pipe", "pipe"],
    });

    let stdout = "";
    let stderr = "";

    child.stdout?.on("data", (chunk: Buffer) => {
      stdout += chunk.toString("utf8");
    });

    child.stderr?.on("data", (chunk: Buffer) => {
      stderr += chunk.toString("utf8");
    });

    child.on("error", reject);

    child.on("close", (code) => {
      resolve({ exitCode: code ?? 1, stdout, stderr });
    });
  });
}

async function isNpmVersionPublished(name: string, version: string, registry: string) {
  const result = await runProcess(
    "npm",
    ["view", `${name}@${version}`, "version", "--registry", registry],
    process.cwd(),
  );

  return result.exitCode === 0 && result.stdout.trim() === version;
}

class CrustPublishTask extends PackagePublishTask<NpmPackage> {
  async publish({ plan }: PublishTaskRunContext) {
    const pkg = this.pkg;

    if (!pkg.version) {
      return { type: "skipped" } satisfies PackagePublishTaskResult;
    }

    const { distTag, markLatest } = plan.packages.get(pkg.id)?.npm ?? {};
    const registry = pkg.getRegistry(pkg.name);

    if (await isNpmVersionPublished(pkg.name, pkg.version, registry)) {
      return { type: "skipped" } satisfies PackagePublishTaskResult;
    }

    const buildRes = await runProcess("bun", ["run", "build"], pkg.path, true);

    if (buildRes.exitCode !== 0) {
      throw new Error(`Failed to build ${pkg.name}@${pkg.version} (exit ${buildRes.exitCode}).`);
    }

    const publintRes = await runProcess("bun", ["run", "publint"], pkg.path, true);

    if (publintRes.exitCode !== 0) {
      throw new Error(
        `publint failed for ${pkg.name}@${pkg.version} (exit ${publintRes.exitCode}).`,
      );
    }

    const publishArgs = ["crust", "publish", "--registry", registry];

    if (distTag) {
      publishArgs.push("--tag", distTag);
    }

    const publishRes = await runProcess("bunx", publishArgs, pkg.path, true);

    if (publishRes.exitCode !== 0) {
      throw new Error(
        `Failed to publish ${pkg.name}@${pkg.version} via crust publish (exit ${publishRes.exitCode}).`,
      );
    }

    if (markLatest && distTag && distTag !== "latest") {
      const tagRes = await runProcess(
        "npm",
        ["dist-tag", "add", `${pkg.name}@${pkg.version}`, "latest", "--registry", registry],
        pkg.path,
        true,
      );

      if (tagRes.exitCode !== 0) {
        throw new Error(
          `Failed to mark ${pkg.name}@${pkg.version} as latest (exit ${tagRes.exitCode}).`,
        );
      }
    }

    return { type: "published" } satisfies PackagePublishTaskResult;
  }

  override async status() {
    const pkg = this.pkg;

    if (!pkg.version) return undefined;

    const registry = pkg.getRegistry(pkg.name);

    if (!(await isNpmVersionPublished(pkg.name, pkg.version, registry))) {
      return "pending" as const;
    }

    return undefined;
  }
}

function crustPublishPlugin() {
  return {
    name: "crust-publish",
    enforce: "pre",
    init() {
      const npmPlugin = this.plugins.find((plugin) => plugin.name === "npm");

      if (!npmPlugin || !npmPlugin.publishTasks) return;

      const delegate = { ...npmPlugin };

      npmPlugin.publishTasks = async function wrappedPublishTasks(opts) {
        const created = await delegate.publishTasks?.call(this, opts);

        if (!created) return created;

        const list = Array.isArray(created) ? created : [created];

        return list.filter(
          (task) => !(task instanceof PackagePublishTask && isCrustPackage(task.pkg)),
        );
      };
    },
    publishPreflight({ pkg }) {
      if (!isCrustPackage(pkg)) return undefined;

      return {
        shouldPublish: pkg.version !== undefined,
      };
    },
    publishTasks({ plan }) {
      return plan
        .getPackagesToPublish()
        .filter(isCrustPackage)
        .map((pkg) => new CrustPublishTask(pkg));
    },
  } satisfies TegamiPlugin;
}

const paper = tegami({
  npm: {
    client: "bun",
    trustedPublish: {
      provider: "github",
      workflow: "publish.yml",
    },
  },
  plugins: [
    crustPublishPlugin(),
    github({
      repo: "chocochu/kask",
      versionPr: {
        base: "main",
      },
    }),
  ],
});

await runCli(paper);
