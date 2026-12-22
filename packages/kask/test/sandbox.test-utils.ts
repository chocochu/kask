import { spawn } from "node:child_process";
import { chmod, mkdir, mkdtemp, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { stripVTControlCharacters } from "node:util";

import { withTerminalIO } from "@crustjs/progress";
import { createPromptIO } from "@crustjs/prompts/testing";
import { type CapturedExecute, captureExecute, withEnv } from "crustjs/testing";
import type { InteractiveKey, InteractiveRun } from "crustjs/testing/interactive";

import { createApp, executeKask } from "../src/app";
import { normalizeCliArgv } from "../src/argv";

const CLI_SOURCE_ENTRY = fileURLToPath(new URL("../src/cli.ts", import.meta.url));

export interface TestSandbox {
  root: string;
  home: string;
  kaskHome: string;
  env: Record<string, string>;
  makeProject: (name: string, options?: { git?: boolean }) => Promise<string>;
  runCli: (
    argv: string[],
    options?: {
      cwd?: string;
      env?: Record<string, string | undefined>;
      stdin?: string;
      signal?: AbortSignal;
      onStdoutChunk?: (chunk: string) => void;
    },
  ) => Promise<Awaited<ReturnType<typeof captureExecute>>>;
  runInteractiveCli: (
    argv: string[],
    options?: { cwd?: string; env?: Record<string, string | undefined> },
  ) => InteractiveRun;
  runSubprocessCli: (
    argv: string[],
    options?: {
      killOnStdout?: { text: string; signalName: "SIGINT" | "SIGTERM" };
      cwd?: string;
      env?: Record<string, string | undefined>;
    },
  ) => Promise<{
    stdout: string;
    stderr: string;
    exitCode: number | null;
    signalCode: NodeJS.Signals | null;
  }>;
  cleanup: () => Promise<void>;
}

async function execGit(args: string[], cwd: string) {
  const proc = Bun.spawn(["git", ...args], {
    cwd,
    env: {
      ...process.env,
      GIT_AUTHOR_NAME: "kask-test",
      GIT_AUTHOR_EMAIL: "test@kask.local",
      GIT_COMMITTER_NAME: "kask-test",
      GIT_COMMITTER_EMAIL: "test@kask.local",
    },
    stdin: "ignore",
    stdout: "pipe",
    stderr: "pipe",
  });

  const [stdout, stderr, code] = await Promise.all([
    new Response(proc.stdout).text(),
    new Response(proc.stderr).text(),
    proc.exited,
  ]);

  if (code !== 0) {
    throw new Error(`git ${args.join(" ")} failed (${code}): ${stderr || stdout}`);
  }

  return stdout.trim();
}

export async function createTestSandbox() {
  const root = await mkdtemp(join(tmpdir(), "kask-test-"));

  const home = join(root, "home");
  const kaskHome = join(root, "kask-home");
  const binDir = join(root, "empty-bin");
  const tempDir = join(root, "tmp");

  await mkdir(home, { recursive: true });

  await mkdir(kaskHome, { recursive: true });

  await mkdir(binDir, { recursive: true });

  await mkdir(tempDir, { recursive: true });

  const env: Record<string, string> = {
    HOME: home,
    KASK_HOME: kaskHome,
    PATH: process.env.PATH ?? "/usr/bin:/bin",
    NO_COLOR: "1",
    NO_UPDATE_NOTIFIER: "1",
    XDG_CONFIG_HOME: join(home, ".config"),
    CODEX_HOME: join(home, ".codex"),
    TMPDIR: tempDir,
  };

  async function makeProject(name: string, options?: { git?: boolean }) {
    const dir = join(root, "projects", name);

    await mkdir(dir, { recursive: true });

    if (options?.git) {
      await execGit(["init", "-b", "main"], dir);
    }

    return dir;
  }

  async function runCli(
    argv: string[],
    options?: {
      cwd?: string;
      env?: Record<string, string | undefined>;
      stdin?: string;
      signal?: AbortSignal;
      onStdoutChunk?: (chunk: string) => void;
    },
  ) {
    const app = createApp();
    const normalizedArgv = normalizeCliArgv(argv);
    const cwd = options?.cwd ?? root;

    const mergedEnv: Record<string, string | undefined> = {
      ...env,
      ...options?.env,
    };

    if (!options?.signal && !options?.onStdoutChunk) {
      return captureExecute(app, normalizedArgv, {
        cwd,
        env: mergedEnv,
        stdin: options?.stdin,
      });
    }

    const stdoutChunks: Buffer[] = [];
    const stderrChunks: Buffer[] = [];
    const input = options.stdin;

    const stdin = Object.assign(
      (async function* () {
        if (input !== undefined) yield input;
      })(),
      { isTTY: false },
    );

    const savedCwd = process.cwd();
    const savedExitCode = process.exitCode;

    return withEnv(mergedEnv, async () => {
      process.chdir(cwd);

      try {
        const exitCode = await executeKask(app, {
          argv: normalizedArgv,
          io: {
            stdin,
            stdout: {
              isTTY: false,
              write: (chunk: string | Uint8Array) => {
                const buf = Buffer.from(chunk);

                stdoutChunks.push(buf);

                options.onStdoutChunk?.(typeof chunk === "string" ? chunk : buf.toString("utf8"));
              },
            },
            stderr: {
              isTTY: false,
              write: (chunk: string | Uint8Array) => {
                stderrChunks.push(Buffer.from(chunk));
              },
            },
          },
          ...(options.signal ? { signal: options.signal } : {}),
        });

        const captured: CapturedExecute = {
          stdout: stripVTControlCharacters(Buffer.concat(stdoutChunks).toString("utf8")),
          stderr: stripVTControlCharacters(Buffer.concat(stderrChunks).toString("utf8")),
          exitCode,
        };

        return captured;
      } finally {
        process.chdir(savedCwd);

        process.exitCode = savedExitCode ?? 0;
      }
    });
  }

  function runInteractiveCli(
    argv: string[],
    options?: { cwd?: string; env?: Record<string, string | undefined> },
  ) {
    const app = createApp();
    const normalizedArgv = normalizeCliArgv(argv);
    const cwd = options?.cwd ?? root;

    const mergedEnv: Record<string, string | undefined> = {
      ...env,
      ...options?.env,
    };

    const harness = createPromptIO();
    const terminal = harness.io.output;
    const screenListeners = new Set<() => void>();

    const notifyScreen = () => {
      for (const listener of Array.from(screenListeners)) listener();
    };

    const origTerminalWrite = terminal.write.bind(terminal);

    terminal.write = (chunk: string) => {
      origTerminalWrite(chunk);

      notifyScreen();
    };

    const controller = new AbortController();
    const stdoutChunks: Buffer[] = [];
    const stderrChunks: Buffer[] = [];
    const stderrDecoder = new TextDecoder("utf-8", { ignoreBOM: true });

    const stdout = {
      write: (chunk: string | Uint8Array) => {
        stdoutChunks.push(Buffer.from(chunk));
      },
      isTTY: false,
    };

    const stderr = {
      write: (chunk: string | Uint8Array) => {
        stderrChunks.push(Buffer.from(chunk));

        terminal.write(
          typeof chunk === "string"
            ? stderrDecoder.decode() + chunk
            : stderrDecoder.decode(chunk, { stream: true }),
        );
      },
      isTTY: true,
      get columns() {
        return terminal.columns;
      },
    };

    const cancel = () =>
      controller.abort(
        Object.assign(new DOMException("Cancelled", "AbortError"), { cause: "SIGINT" }),
      );

    let exitCode: number | undefined;

    const done = (async () => {
      const savedCwd = process.cwd();
      const savedExitCode = process.exitCode;

      const code = await withEnv(mergedEnv, async () => {
        process.chdir(cwd);

        try {
          return await withTerminalIO(harness.io, () =>
            executeKask(app, {
              argv: normalizedArgv,
              io: {
                stdin: harness.io.input,
                stdout,
                stderr,
              },
              signal: controller.signal,
            }),
          );
        } finally {
          process.chdir(savedCwd);

          process.exitCode = savedExitCode ?? 0;
        }
      });

      const rest = stderrDecoder.decode();

      if (rest) terminal.write(rest);

      exitCode = code;

      notifyScreen();

      return {
        stdout: stripVTControlCharacters(Buffer.concat(stdoutChunks).toString("utf8")),
        stderr: stripVTControlCharacters(Buffer.concat(stderrChunks).toString("utf8")),
        exitCode: code,
      };
    })();

    const interactiveRun: InteractiveRun = {
      waitFor: (pattern: RegExp, timeoutMs = 5_000) => {
        const matcher = new RegExp(pattern.source, pattern.flags.replaceAll(/[gy]/g, ""));

        if (matcher.test(harness.screen())) return Promise.resolve();

        if (exitCode !== undefined) {
          return Promise.reject(
            new Error(
              `waitFor(${matcher}) never matched; the application already exited with code ${exitCode}. Screen:\n${harness.screen()}`,
            ),
          );
        }

        const deferred = Promise.withResolvers<void>();

        const cleanup = () => {
          screenListeners.delete(check);

          clearTimeout(timer);
        };

        const check = () => {
          if (matcher.test(harness.screen())) {
            cleanup();

            deferred.resolve();
          } else if (exitCode !== undefined) {
            cleanup();

            deferred.reject(
              new Error(
                `waitFor(${matcher}) never matched; the application already exited with code ${exitCode}. Screen:\n${harness.screen()}`,
              ),
            );
          }
        };

        const timer = globalThis.setTimeout(() => {
          cleanup();

          cancel();

          deferred.reject(
            new Error(
              `waitFor(${matcher}) timed out after ${timeoutMs}ms. Screen:\n${harness.screen()}`,
            ),
          );
        }, timeoutMs);

        screenListeners.add(check);

        return deferred.promise;
      },
      type: (text: string) => harness.type(text),
      keys: (...keys: Array<InteractiveKey>) => harness.keys(...keys),
      resize: (columns: number, rows: number) => harness.resize(columns, rows),
      cancel,
      screen: () => harness.screen(),
      stdout: () => stripVTControlCharacters(Buffer.concat(stdoutChunks).toString("utf8")),
      done,
    };

    return interactiveRun;
  }

  function runSubprocessCli(
    argv: string[],
    options?: {
      killOnStdout?: { text: string; signalName: "SIGINT" | "SIGTERM" };
      cwd?: string;
      env?: Record<string, string | undefined>;
    },
  ) {
    const mergedEnv: Record<string, string | undefined> = {
      ...process.env,
      ...env,
      ...options?.env,
    };

    const killOn = options?.killOnStdout;

    return new Promise<{
      stdout: string;
      stderr: string;
      exitCode: number | null;
      signalCode: NodeJS.Signals | null;
    }>((resolveRun, rejectRun) => {
      const child = spawn(process.execPath, [CLI_SOURCE_ENTRY, ...argv], {
        cwd: options?.cwd ?? root,
        env: mergedEnv,
        stdio: ["ignore", "pipe", "pipe"],
      });

      let stdout = "";
      let stderr = "";
      let signaled = false;

      child.stdout.on("data", (chunk: Buffer) => {
        stdout += chunk.toString("utf8");

        if (killOn && !signaled && stdout.includes(killOn.text)) {
          signaled = true;

          child.kill(killOn.signalName);
        }
      });

      child.stderr.on("data", (chunk: Buffer) => {
        stderr += chunk.toString("utf8");
      });

      child.on("error", rejectRun);

      child.on("close", (exitCode, signalCode) => {
        resolveRun({ stdout, stderr, exitCode, signalCode });
      });
    });
  }

  async function cleanup() {
    await rm(root, { recursive: true, force: true }).catch(() => {});
  }

  const sandbox: TestSandbox = {
    root,
    home,
    kaskHome,
    env,
    makeProject,
    runCli,
    runInteractiveCli,
    runSubprocessCli,
    cleanup,
  };

  return sandbox;
}

export interface FixtureFile {
  path: string;
  content: string | Uint8Array;
  executable?: boolean;
}

interface GitSkillRepoFixture {
  bareDir: string;
  workDir: string;
  defaultBranch: string;
  headSha: () => Promise<string>;
  commitFiles: (files: FixtureFile[], message: string) => Promise<string>;
  commitSymlink: (relPath: string, target: string, message: string) => Promise<string>;
  createAnnotatedTag: (tagName: string, message: string) => Promise<void>;
  createBranch: (branchName: string, startPoint?: string) => Promise<void>;
  removeFile: (relPath: string, message: string) => Promise<string>;
}

export async function createBareGitSkillRepo(
  sandboxRoot: string,
  name: string,
  initialFiles: FixtureFile[],
  options?: { defaultBranch?: string },
) {
  const defaultBranch = options?.defaultBranch ?? "main";
  const bareDir = join(sandboxRoot, "remotes", `${name}.git`);
  const workDir = join(sandboxRoot, "remotes", `${name}-work`);

  await mkdir(bareDir, { recursive: true });

  await mkdir(workDir, { recursive: true });

  await execGit(["init", "--bare", "-b", defaultBranch], bareDir);

  await execGit(["init", "-b", defaultBranch], workDir);

  await execGit(["remote", "add", "origin", bareDir], workDir);

  async function headSha() {
    return execGit(["rev-parse", "HEAD"], workDir);
  }

  async function commitFiles(files: FixtureFile[], message: string) {
    for (const f of files) {
      const full = join(workDir, f.path);

      await mkdir(dirname(full), { recursive: true });

      await writeFile(full, f.content);

      if (f.executable) {
        await chmod(full, 0o755);
      }
    }

    await execGit(["add", "-A"], workDir);

    await execGit(["commit", "-m", message], workDir);

    await execGit(["push", "-u", "origin", defaultBranch], workDir);

    await execGit(["update-server-info"], bareDir);

    return headSha();
  }

  async function commitSymlink(relPath: string, target: string, message: string) {
    const full = join(workDir, relPath);

    await mkdir(dirname(full), { recursive: true });

    await symlink(target, full);

    await execGit(["add", "-A"], workDir);

    await execGit(["commit", "-m", message], workDir);

    await execGit(["push", "origin", defaultBranch], workDir);

    await execGit(["update-server-info"], bareDir);

    return headSha();
  }

  async function createAnnotatedTag(tagName: string, message: string) {
    await execGit(["tag", "-a", tagName, "-m", message], workDir);

    await execGit(["push", "origin", tagName], workDir);

    await execGit(["update-server-info"], bareDir);
  }

  async function createBranch(branchName: string, startPoint?: string) {
    const args = startPoint
      ? ["branch", "-f", branchName, startPoint]
      : ["branch", "-f", branchName];

    await execGit(args, workDir);

    await execGit(["push", "origin", `refs/heads/${branchName}:refs/heads/${branchName}`], workDir);

    await execGit(["update-server-info"], bareDir);
  }

  async function removeFile(relPath: string, message: string) {
    await rm(join(workDir, relPath), { recursive: true, force: true });

    await execGit(["add", "-A"], workDir);

    await execGit(["commit", "-m", message], workDir);

    await execGit(["push", "origin", defaultBranch], workDir);

    await execGit(["update-server-info"], bareDir);

    return headSha();
  }

  await commitFiles(initialFiles, "initial commit");

  const fixture: GitSkillRepoFixture = {
    bareDir,
    workDir,
    defaultBranch,
    headSha,
    commitFiles,
    commitSymlink,
    createAnnotatedTag,
    createBranch,
    removeFile,
  };

  return fixture;
}

export async function createSyntheticLargeBareRepo(
  sandboxRoot: string,
  name: string,
  entryCount: number,
  blobBytes: number,
  options?: { dropFirstBlob?: boolean },
) {
  const bareDir = join(sandboxRoot, "remotes", `${name}.git`);

  await mkdir(bareDir, { recursive: true });

  await execGit(["init", "--bare", "-b", "main"], bareDir);

  const hashStdin = async (args: string[], input: string | Uint8Array) => {
    const proc = Bun.spawn(["git", ...args], {
      cwd: bareDir,
      env: {
        ...process.env,
        GIT_AUTHOR_NAME: "kask-test",
        GIT_AUTHOR_EMAIL: "test@kask.local",
        GIT_COMMITTER_NAME: "kask-test",
        GIT_COMMITTER_EMAIL: "test@kask.local",
      },
      stdin: new Blob([input]),
      stdout: "pipe",
      stderr: "pipe",
    });

    const [stdout, stderr, code] = await Promise.all([
      new Response(proc.stdout).text(),
      new Response(proc.stderr).text(),
      proc.exited,
    ]);

    if (code !== 0) {
      throw new Error(`git ${args.join(" ")} failed (${code}): ${stderr || stdout}`);
    }

    return stdout.trim();
  };

  const skillOid = await hashStdin(
    ["hash-object", "-w", "--stdin"],
    makeSkillMd("big", "Large synthetic skill"),
  );

  const blobOid = await hashStdin(["hash-object", "-w", "--stdin"], new Uint8Array(blobBytes));

  const lines = [`100644 blob ${skillOid}\tSKILL.md`];

  for (let i = 0; i < entryCount; i++) {
    lines.push(`100644 blob ${blobOid}\tf-${String(i).padStart(5, "0")}.bin`);
  }

  const skillTreeOid = await hashStdin(["mktree"], `${lines.join("\n")}\n`);

  const skillsTreeOid = await hashStdin(["mktree"], `040000 tree ${skillTreeOid}\tbig\n`);

  const rootTreeOid = await hashStdin(["mktree"], `040000 tree ${skillsTreeOid}\tskills\n`);

  const commitSha = await hashStdin(["commit-tree", rootTreeOid, "-m", "synthetic"], "");

  await execGit(["update-ref", "refs/heads/main", commitSha], bareDir);

  if (options?.dropFirstBlob) {
    await rm(join(bareDir, "objects", skillOid.slice(0, 2), skillOid.slice(2)), { force: true });
  }

  return { bareDir, commitSha };
}

export function makeSkillMd(
  name: string,
  description: string,
  body = `# ${name}\n\nFollow these guidelines.\n`,
  extraFrontmatter = "",
) {
  const extra = extraFrontmatter ? `\n${extraFrontmatter.trim()}` : "";

  return `---\nname: ${name}\ndescription: ${JSON.stringify(description)}${extra}\n---\n\n${body}`;
}
