export type KaskErrorCode =
  | "INVALID_REF"
  | "AMBIGUOUS_REF"
  | "NOT_FOUND"
  | "SPEC_INVALID"
  | "SECURITY_VIOLATION"
  | "TRUST_DENIED"
  | "OWNERSHIP_CONFLICT"
  | "COLLISION"
  | "FROZEN_LOCKFILE"
  | "DIGEST_MISMATCH"
  | "LOCK_TIMEOUT"
  | "FETCH_FAILED"
  | "BOUNDARY_VIOLATION"
  | "INVALID_ARGS"
  | "INVALID_SCHEMA"
  | "SELF_UPDATE_FAILED"
  | "UNINSTALL_FAILED";

export class KaskError extends Error {
  readonly code: KaskErrorCode;
  readonly details?: Record<string, unknown>;
  readonly summary: string;
  readonly hint?: string;
  readonly exitCode: number;

  constructor(
    code: KaskErrorCode,
    message: string,
    options?: {
      details?: Record<string, unknown>;
      hint?: string;
      exitCode?: number;
      cause?: unknown;
    },
  ) {
    super(
      options?.hint ? `${message}${message.includes("\n") ? "\n" : " "}${options.hint}` : message,
      options?.cause ? { cause: options.cause } : undefined,
    );

    this.name = "KaskError";
    this.code = code;
    this.summary = message;

    if (options?.details !== undefined) {
      this.details = options.details;
    }

    if (options?.hint) {
      this.hint = options.hint;
    }

    this.exitCode = options?.exitCode ?? 1;
  }
}

export function throwIfAborted(signal?: AbortSignal) {
  if (signal?.aborted) {
    throw signal.reason ?? new Error("Operation aborted.");
  }
}

export const VAULT_MISS_HINT =
  "Run `kask list` to see vault skills, or `kask add <owner>/<repo>` to fetch one.";

export const AMBIGUOUS_HINT = "Specify the full <owner>/<repo>#<skill> reference.";
