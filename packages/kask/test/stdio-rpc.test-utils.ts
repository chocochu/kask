export class StdioJsonRpcClient {
  private proc: ReturnType<typeof Bun.spawn>;
  private buffer = "";
  private pending = new Map<
    number,
    { resolve: (val: Record<string, unknown>) => void; reject: (err: Error) => void }
  >();
  private nextId = 1;
  readonly rawStdoutLines: string[] = [];
  readonly stderrChunks: string[] = [];
  readonly notifications: Array<Record<string, unknown>> = [];
  private notificationWaiters: Array<{
    method: string;
    resolve: (msg: Record<string, unknown>) => void;
    reject: (err: Error) => void;
  }> = [];

  constructor(cmd: string[], options: { cwd: string; env: Record<string, string> }) {
    this.proc = Bun.spawn(cmd, {
      cwd: options.cwd,
      env: options.env,
      stdin: "pipe",
      stdout: "pipe",
      stderr: "pipe",
    });

    void this.readLoop();

    void this.readStderr();
  }

  private async readStderr() {
    const stream = this.proc.stderr;

    if (!stream || typeof stream === "number") {
      return;
    }

    const reader = stream.getReader();
    const decoder = new TextDecoder();

    try {
      while (true) {
        const { value, done } = await reader.read();

        if (done) {
          break;
        }

        this.stderrChunks.push(decoder.decode(value, { stream: true }));
      }
    } catch {
      return;
    }
  }

  private async readLoop() {
    const stream = this.proc.stdout;

    if (!stream || typeof stream === "number") {
      return;
    }

    const reader = stream.getReader();
    const decoder = new TextDecoder();

    try {
      while (true) {
        const { value, done } = await reader.read();

        if (done) {
          break;
        }

        this.buffer += decoder.decode(value, { stream: true });

        let nl = this.buffer.indexOf("\n");

        while (nl !== -1) {
          const line = this.buffer.slice(0, nl).replace(/\r$/, "");

          this.buffer = this.buffer.slice(nl + 1);

          if (line.trim() !== "") {
            this.rawStdoutLines.push(line);

            const msg = JSON.parse(line) as Record<string, unknown>;

            if (typeof msg.id === "number") {
              const waiter = this.pending.get(msg.id);

              if (waiter) {
                this.pending.delete(msg.id);

                waiter.resolve(msg);
              }
            } else if (typeof msg.method === "string") {
              const idx = this.notificationWaiters.findIndex((w) => w.method === msg.method);

              if (idx !== -1) {
                const [waiter] = this.notificationWaiters.splice(idx, 1);

                waiter?.resolve(msg);
              } else {
                this.notifications.push(msg);
              }
            }
          }

          nl = this.buffer.indexOf("\n");
        }
      }
    } catch (err) {
      for (const waiter of this.pending.values()) {
        waiter.reject(err instanceof Error ? err : new Error(String(err)));
      }

      this.pending.clear();

      for (const waiter of this.notificationWaiters.splice(0)) {
        waiter.reject(err instanceof Error ? err : new Error(String(err)));
      }
    }
  }

  async request(method: string, params?: Record<string, unknown>) {
    const id = this.nextId++;

    const payload = JSON.stringify({
      jsonrpc: "2.0",
      id,
      method,
      ...(params !== undefined ? { params } : {}),
    });

    const promise = new Promise<Record<string, unknown>>((resolvePromise, rejectPromise) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);

        rejectPromise(
          new Error(
            `Timed out waiting for MCP response to ${method} (id=${id}). stderr: ${this.stderrChunks.join("")}`,
          ),
        );
      }, 15_000);

      this.pending.set(id, {
        resolve: (val) => {
          clearTimeout(timer);

          resolvePromise(val);
        },
        reject: (err) => {
          clearTimeout(timer);

          rejectPromise(err);
        },
      });
    });

    const stdin = this.proc.stdin;

    if (!stdin || typeof stdin === "number") {
      throw new Error("MCP subprocess stdin is not writable");
    }

    await stdin.write(payload + "\n");

    await stdin.flush();

    return promise;
  }

  async sendStreamingRequest(method: string, params?: Record<string, unknown>) {
    const id = this.nextId++;

    const payload = JSON.stringify({
      jsonrpc: "2.0",
      id,
      method,
      ...(params !== undefined ? { params } : {}),
    });

    const stdin = this.proc.stdin;

    if (!stdin || typeof stdin === "number") {
      throw new Error("MCP subprocess stdin is not writable");
    }

    await stdin.write(payload + "\n");

    await stdin.flush();

    return id;
  }

  async notify(method: string, params?: Record<string, unknown>) {
    const payload = JSON.stringify({
      jsonrpc: "2.0",
      method,
      ...(params !== undefined ? { params } : {}),
    });

    const stdin = this.proc.stdin;

    if (!stdin || typeof stdin === "number") {
      return;
    }

    await stdin.write(payload + "\n");

    await stdin.flush();
  }

  waitForNotification(method: string, timeoutMs = 5_000) {
    const existingIdx = this.notifications.findIndex((m) => m.method === method);

    if (existingIdx !== -1) {
      const [existing] = this.notifications.splice(existingIdx, 1);

      return Promise.resolve(existing!);
    }

    return new Promise<Record<string, unknown>>((resolvePromise, rejectPromise) => {
      const waiter = {
        method,
        resolve: (msg: Record<string, unknown>) => {
          clearTimeout(timer);

          resolvePromise(msg);
        },
        reject: (err: Error) => {
          clearTimeout(timer);

          rejectPromise(err);
        },
      };

      const timer = setTimeout(() => {
        const idx = this.notificationWaiters.indexOf(waiter);

        if (idx !== -1) this.notificationWaiters.splice(idx, 1);

        rejectPromise(
          new Error(
            `Timed out waiting for MCP notification ${method}. stderr: ${this.stderrChunks.join("")}`,
          ),
        );
      }, timeoutMs);

      this.notificationWaiters.push(waiter);
    });
  }

  signalAndWaitForExit(sig: NodeJS.Signals) {
    this.proc.kill(sig);

    return this.proc.exited;
  }

  async close() {
    const stdin = this.proc.stdin;

    if (stdin && typeof stdin !== "number") {
      await Promise.resolve(stdin.end()).catch(() => {});
    }

    try {
      this.proc.kill();
    } catch {
      return;
    }

    await this.proc.exited.catch(() => {});
  }
}
