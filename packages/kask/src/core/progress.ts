import { AsyncLocalStorage } from "node:async_hooks";
import { writeSync } from "node:fs";
import { isatty } from "node:tty";
import { progress, progressGroup, spinner, type TerminalOutput } from "@crustjs/progress";
import { displayRepo, formatTerminalValue } from "./text";

interface ActiveSink {
  readonly getMessage: () => string;
  readonly setMessage: (message: string) => void;
  readonly setDetail: (detail: string) => void;
}

interface ProgressScope {
  readonly sink: TerminalOutput;
  readonly sigint: "exit" | false;
  readonly active: ActiveSink | null;
}

type ProgressOutcome =
  | string
  | {
      readonly outcome: "success" | "error";
      readonly message: string;
    };

type DoneResolver<T> = ProgressOutcome | ((result: T) => ProgressOutcome);

const URL_TOKEN_RE = /\b(?:https?|ssh):\/\/[^\s"'<>]+/gi;
const progressStorage = new AsyncLocalStorage<ProgressScope>();

function writeStderrRaw(text: string) {
  if (process.platform === "win32") {
    try {
      process.stderr.write(text);
    } catch {
      return;
    }

    return;
  }

  const buffer = Buffer.from(text, "utf8");
  let offset = 0;
  let retries = 0;

  while (offset < buffer.length) {
    try {
      offset += writeSync(2, buffer, offset);

      retries = 0;
    } catch (err) {
      if ((err as NodeJS.ErrnoException)?.code !== "EAGAIN" || ++retries > 64) return;
    }
  }
}

const defaultStderrSink: TerminalOutput = {
  get isTTY() {
    return isatty(2);
  },
  get columns() {
    return process.stderr.columns;
  },
  write: writeStderrRaw,
};

function isCiEnv(env: Readonly<Record<string, string | undefined>> = process.env) {
  const ci = env.CI;

  return Boolean(ci) && ci !== "0" && ci?.toLowerCase() !== "false";
}

function isDumbTerm(env: Readonly<Record<string, string | undefined>> = process.env) {
  return (env.TERM ?? "").trim().toLowerCase() === "dumb";
}

function redactUrl(raw: string) {
  const parsed = URL.parse(raw);

  if (!parsed) return raw;

  const cleanPath = parsed.pathname === "/" ? "" : parsed.pathname;

  return `${parsed.protocol}//${parsed.host}${cleanPath}`;
}

function sanitizeProgressText(text: string) {
  return formatTerminalValue(text.replace(URL_TOKEN_RE, redactUrl));
}

export function sanitizeProgressTarget(raw: string) {
  const trimmed = raw.trim();
  const parsed = URL.parse(trimmed);

  if (
    parsed &&
    (parsed.protocol === "http:" || parsed.protocol === "https:" || parsed.protocol === "ssh:")
  ) {
    const cleanPath = parsed.pathname.replace(/^\/+|\/+$/g, "").replace(/\.git$/i, "");

    return cleanPath ? displayRepo(`${parsed.host}/${cleanPath}`) : parsed.host;
  }

  const scpMatch = /^(?:[^@\s/]+@)([^:\s/]+):(.+)$/.exec(trimmed);

  if (scpMatch?.[1] && scpMatch[2]) {
    const cleanPath = scpMatch[2].replace(/^\/+|\/+$/g, "").replace(/\.git$/i, "");

    return displayRepo(`${scpMatch[1]}/${cleanPath}`);
  }

  return displayRepo(trimmed);
}

interface ProgressScopeOptions {
  readonly enabled: boolean;
  readonly sink?: TerminalOutput | undefined;
  readonly sigint?: "exit" | false | undefined;
  readonly env?: Readonly<Record<string, string | undefined>> | undefined;
}

function resolveProgressScope(options: ProgressScopeOptions) {
  if (!options.enabled) return undefined;

  const env = options.env ?? process.env;

  if (isCiEnv(env) || isDumbTerm(env)) return undefined;

  const hasCustomSink = options.sink !== undefined;
  const sink = options.sink ?? defaultStderrSink;

  if (sink.isTTY !== true) return undefined;

  const scope: ProgressScope = {
    sink,
    sigint: options.sigint ?? (hasCustomSink ? false : "exit"),
    active: null,
  };

  return scope;
}

export function withProgressScope<T>(options: ProgressScopeOptions, fn: () => T) {
  return progressStorage.run(resolveProgressScope(options) as unknown as ProgressScope, fn);
}

export function enterProgressScope(options: ProgressScopeOptions) {
  const previous = progressStorage.getStore();

  progressStorage.enterWith(resolveProgressScope(options) as unknown as ProgressScope);

  return () => {
    progressStorage.enterWith(previous as unknown as ProgressScope);
  };
}

export function reportProgress(detail: string) {
  progressStorage.getStore()?.active?.setDetail(detail);
}

export function setProgressMessage(message: string) {
  progressStorage.getStore()?.active?.setMessage(message);
}

export function emitProgressNote(message: string) {
  const scope = progressStorage.getStore();

  if (!scope || scope.active) return;

  scope.sink.write(`${sanitizeProgressText(message)}\n`);
}

function resolveOutcome<T>(done: DoneResolver<T> | undefined, result: T, fallback: string) {
  if (done === undefined) return { outcome: "success" as const, message: fallback };

  const resolved = typeof done === "function" ? done(result) : done;

  return typeof resolved === "string"
    ? { outcome: "success" as const, message: resolved }
    : resolved;
}

export async function runStep<T>(
  initialMessage: string,
  task: () => Promise<T>,
  options?: {
    done?: DoneResolver<T> | undefined;
    delayMs?: number | undefined;
  },
) {
  const scope = progressStorage.getStore();

  if (!scope) return task();

  if (scope.active) {
    const parent = scope.active;
    const prev = parent.getMessage();

    parent.setDetail(initialMessage);

    try {
      return await task();
    } finally {
      parent.setMessage(prev);
    }
  }

  let base = initialMessage;
  let current = initialMessage;
  let started = false;

  const handle = spinner({
    message: sanitizeProgressText(base),
    output: scope.sink,
    sigint: scope.sigint,
  });

  const delayMs = options?.delayMs ?? 0;
  let delayTimer: ReturnType<typeof setTimeout> | undefined;

  if (delayMs > 0) {
    delayTimer = setTimeout(() => {
      delayTimer = undefined;

      started = true;

      handle.start();

      if (current !== base) handle.updateMessage(sanitizeProgressText(current));
    }, delayMs);

    delayTimer.unref?.();
  } else {
    started = true;

    handle.start();
  }

  const active: ActiveSink = {
    getMessage: () => base,
    setMessage(next) {
      base = next;

      current = next;

      if (started) handle.updateMessage(sanitizeProgressText(next));
    },
    setDetail(detail) {
      current = `${base} · ${detail}`;

      if (started) handle.updateMessage(sanitizeProgressText(current));
    },
  };

  try {
    const result = await progressStorage.run({ ...scope, active }, task);

    if (delayTimer !== undefined) clearTimeout(delayTimer);

    if (started) {
      const final = resolveOutcome(options?.done, result, base);

      handle.stop(final.outcome, sanitizeProgressText(final.message));
    }

    return result;
  } catch (error) {
    if (delayTimer !== undefined) clearTimeout(delayTimer);

    if (started) handle.stop("error", sanitizeProgressText(current));

    throw error;
  }
}

export interface ProgressTracker {
  readonly track: <R>(label: string, fn: () => Promise<R>) => Promise<R>;
}

const NOOP_TRACKER: ProgressTracker = {
  track: (_label, fn) => fn(),
};

function formatInFlight(inFlight: ReadonlyMap<number, string>, fallback: string) {
  const first = inFlight.values().next().value;

  if (first === undefined) return fallback;

  return inFlight.size > 1 ? `${first} (+${inFlight.size - 1} active)` : first;
}

export async function runProgress<T>(
  total: number,
  initialMessage: string,
  task: (tracker: ProgressTracker) => Promise<T>,
  done?: DoneResolver<T>,
) {
  const scope = progressStorage.getStore();

  if (!scope || total <= 0) return task(NOOP_TRACKER);

  if (scope.active) {
    const parent = scope.active;
    const prev = parent.getMessage();

    parent.setDetail(initialMessage);

    try {
      return await task({
        track: async (label, fn) => {
          parent.setDetail(label);

          return fn();
        },
      });
    } finally {
      parent.setMessage(prev);
    }
  }

  if (total === 1) {
    return runStep(
      initialMessage,
      () =>
        task({
          track: async (label, fn) => {
            setProgressMessage(label);

            return fn();
          },
        }),
      { done },
    );
  }

  const inFlight = new Map<number, string>();
  let nextTrackId = 0;
  let firstFailureLabel: string | undefined;

  const handle = progress({
    total,
    message: sanitizeProgressText(initialMessage),
    output: scope.sink,
    sigint: scope.sigint,
  });

  handle.start();

  const repaint = () =>
    handle.advance(0, sanitizeProgressText(formatInFlight(inFlight, initialMessage)));

  const tracker: ProgressTracker = {
    async track(label, fn) {
      const id = ++nextTrackId;
      let current = label;

      inFlight.set(id, current);

      repaint();

      const active: ActiveSink = {
        getMessage: () => current,
        setMessage(next) {
          current = next;

          inFlight.set(id, current);

          repaint();
        },
        setDetail(detail) {
          inFlight.set(id, `${current} · ${detail}`);

          repaint();
        },
      };

      let succeeded = false;

      try {
        const res = await progressStorage.run({ ...scope, active }, fn);

        succeeded = true;

        return res;
      } catch (err) {
        firstFailureLabel ??= inFlight.get(id) ?? current;

        throw err;
      } finally {
        inFlight.delete(id);

        if (succeeded) {
          handle.advance(1, sanitizeProgressText(formatInFlight(inFlight, initialMessage)));
        }
      }
    },
  };

  try {
    const result = await task(tracker);

    const final = resolveOutcome(done, result, initialMessage);

    handle.stop(final.outcome, sanitizeProgressText(final.message));

    return result;
  } catch (error) {
    handle.stop("error", sanitizeProgressText(firstFailureLabel ?? initialMessage));

    throw error;
  }
}

export interface GroupItemController {
  readonly advance: () => void;
}

export interface GroupProgressRunner {
  readonly runItem: <R>(
    options: { total: number; label: string; doneLabel?: string },
    fn: (ctl: GroupItemController) => Promise<R>,
  ) => Promise<R>;
}

const NOOP_GROUP: GroupProgressRunner = {
  runItem: (_options, fn) => fn({ advance: () => {} }),
};

export async function runProgressGroup<T>(
  itemCount: number,
  fallbackMessage: string,
  task: (group: GroupProgressRunner) => Promise<T>,
  fallbackDone?: DoneResolver<T>,
) {
  const scope = progressStorage.getStore();

  if (!scope || itemCount <= 0) return task(NOOP_GROUP);

  if (scope.active || itemCount === 1 || itemCount > 6) {
    return runProgress(
      itemCount,
      fallbackMessage,
      (tracker) =>
        task({
          runItem: (opts, fn) => tracker.track(opts.label, () => fn({ advance: () => {} })),
        }),
      fallbackDone,
    );
  }

  const group = progressGroup({ output: scope.sink, sigint: scope.sigint });

  const runner: GroupProgressRunner = {
    async runItem(opts, fn) {
      const total = Math.max(1, opts.total);
      let current = opts.label;
      let count = 0;

      const handle = group.add({ total, message: sanitizeProgressText(current) });

      handle.start();

      const active: ActiveSink = {
        getMessage: () => current,
        setMessage(next) {
          current = next;

          handle.advance(0, sanitizeProgressText(current));
        },
        setDetail(detail) {
          handle.advance(0, sanitizeProgressText(`${current} · ${detail}`));
        },
      };

      const itemCtl: GroupItemController = {
        advance() {
          count += 1;

          handle.advance(1, sanitizeProgressText(current));
        },
      };

      try {
        const res = await progressStorage.run({ ...scope, active }, () => fn(itemCtl));

        if (count < total) handle.advance(total - count);

        handle.stop("success", sanitizeProgressText(opts.doneLabel ?? current));

        return res;
      } catch (error) {
        handle.stop("error");

        throw error;
      }
    },
  };

  return task(runner);
}
