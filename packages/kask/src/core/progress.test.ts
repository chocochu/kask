import { describe, expect, test } from "bun:test";
import { stripVTControlCharacters } from "node:util";

import { withTerminalIO } from "@crustjs/progress";

import {
  emitProgressNote,
  enterProgressScope,
  reportProgress,
  runProgress,
  runProgressGroup,
  runStep,
  sanitizeProgressTarget,
  setProgressMessage,
  withProgressScope,
} from "./progress";

const INTERACTIVE_ENV = { TERM: "xterm-256color" } as const;

function createBufferSink(isTTY: boolean, columns = 100, onWrite?: (text: string) => void) {
  let raw = "";

  return {
    sink: {
      isTTY,
      columns,
      write(text: string) {
        raw += text;

        onWrite?.(text);
      },
    },
    raw: () => raw,
    plain: () => stripVTControlCharacters(raw),
  };
}

describe("ambient Crust progress helpers", () => {
  test("renders live spinner phase updates, nested restoration, custom outcomes, and errors", async () => {
    const out = createBufferSink(true);

    const value = await withProgressScope(
      { enabled: true, sink: out.sink, env: INTERACTIVE_ENV },
      () =>
        runStep(
          "Fetching demo/skills",
          async () => {
            reportProgress("resolving ref");

            await runStep("extracting skills", async () => {
              reportProgress("discovering skills");
            });

            reportProgress("finalizing");

            return 42;
          },
          { done: (n) => `Fetched demo/skills (${n})` },
        ),
    );

    expect(value).toBe(42);
    expect(out.plain()).toContain("Fetching demo/skills · resolving ref");
    expect(out.plain()).toContain("Fetching demo/skills · extracting skills");
    expect(out.plain()).toContain("Fetching demo/skills · discovering skills");
    expect(out.plain()).toContain("Fetching demo/skills · finalizing");
    expect(out.plain()).toContain("✓ Fetched demo/skills (42)");

    const warnOut = createBufferSink(true);

    await withProgressScope({ enabled: true, sink: warnOut.sink, env: INTERACTIVE_ENV }, () =>
      runStep(
        "Verifying trees",
        async () => {
          setProgressMessage("Checking vault trees");

          return { issues: 2 };
        },
        {
          done: (res) => ({
            outcome: "error",
            message: `Checked vault trees · ${res.issues} issues`,
          }),
        },
      ),
    );

    expect(warnOut.plain()).toContain("✗ Checked vault trees · 2 issues");

    const failOut = createBufferSink(true);

    const failErr = await withProgressScope(
      { enabled: true, sink: failOut.sink, env: INTERACTIVE_ENV },
      () =>
        runStep("Failing task", async () => {
          reportProgress("boom step");

          throw new Error("boom");
        }),
    ).catch((err: unknown) => err);

    expect(failErr).toBeInstanceOf(Error);
    expect((failErr as Error).message).toBe("boom");
    expect(failOut.plain()).toContain("✗ Failing task · boom step");
  });

  test("suppresses delayed spinners for fast tasks and renders them once the delay elapses", async () => {
    const fastOut = createBufferSink(true);

    const fastValue = await withProgressScope(
      { enabled: true, sink: fastOut.sink, env: INTERACTIVE_ENV },
      () => runStep("Reading config", async () => "ok", { delayMs: 5_000, done: "Read config" }),
    );

    expect(fastValue).toBe("ok");
    expect(fastOut.raw()).toBe("");

    const rendered = Promise.withResolvers<void>();
    const slowOut = createBufferSink(true, 100, () => rendered.resolve());

    await withProgressScope({ enabled: true, sink: slowOut.sink, env: INTERACTIVE_ENV }, () =>
      runStep(
        "Slow search",
        async () => {
          await rendered.promise;

          return "done";
        },
        { delayMs: 1, done: "Searched skills" },
      ),
    );

    expect(slowOut.plain()).toContain("Slow search");
    expect(slowOut.plain()).toContain("✓ Searched skills");
  });

  test("renders determinate progress, blames exact failing concurrent worker, and supports progressGroup", async () => {
    const seqOut = createBufferSink(true);

    await withProgressScope({ enabled: true, sink: seqOut.sink, env: INTERACTIVE_ENV }, () =>
      runProgress(
        3,
        "Verifying skills",
        async (tracker) => {
          await tracker.track("Verifying alpha", async () => {});

          await tracker.track("Verifying beta", async () => {
            reportProgress("hashing");
          });

          await tracker.track("Verifying gamma", async () => {});
        },
        "Verified skills",
      ),
    );

    expect(seqOut.plain()).toContain("Verifying alpha (0/3)");
    expect(seqOut.plain()).toContain("Verifying beta · hashing (1/3)");
    expect(seqOut.plain()).toContain("✓ Verified skills (3/3)");

    const singleOut = createBufferSink(true);

    await withProgressScope({ enabled: true, sink: singleOut.sink, env: INTERACTIVE_ENV }, () =>
      runProgress(
        1,
        "Only one",
        async (tracker) => {
          await tracker.track("Working on solo", async () => {});
        },
        "Finished solo",
      ),
    );

    expect(singleOut.plain()).toContain("✓ Finished solo");
    expect(singleOut.plain()).not.toContain("(1/1)");

    const batchOut = createBufferSink(true);
    const gateA = Promise.withResolvers<void>();
    const startedA = Promise.withResolvers<void>();
    const startedB = Promise.withResolvers<void>();

    const batchErr = await withProgressScope(
      { enabled: true, sink: batchOut.sink, env: INTERACTIVE_ENV },
      () =>
        runProgress(
          2,
          "Checking repos",
          async (tracker) => {
            const pA = tracker.track("Checking org/slow", async () => {
              startedA.resolve();

              await gateA.promise;
            });

            const pB = tracker.track("Checking org/failing", async () => {
              startedB.resolve();

              await startedA.promise;

              throw new Error("remote failed");
            });

            await Promise.all([startedA.promise, startedB.promise]);

            try {
              await Promise.all([pA, pB]);
            } finally {
              gateA.resolve();

              await pA.catch(() => {});
            }
          },
          "Checked repositories",
        ),
    ).catch((err: unknown) => err);

    expect(batchErr).toBeInstanceOf(Error);
    expect((batchErr as Error).message).toBe("remote failed");
    expect(batchOut.plain()).toContain("Checking org/slow (+1 active) (0/2)");
    expect(batchOut.plain()).toContain("✗ Checking org/failing (1/2)");
    expect(batchOut.plain()).not.toContain("✗ Checking org/slow");

    const groupOut = createBufferSink(true);

    await withProgressScope({ enabled: true, sink: groupOut.sink, env: INTERACTIVE_ENV }, () =>
      runProgressGroup(
        2,
        "Fetching sources",
        async (group) => {
          await Promise.all([
            group.runItem(
              { total: 2, label: "Fetching org/one", doneLabel: "Fetched org/one" },
              async (ctl) => {
                reportProgress("fetching git objects");

                ctl.advance();

                ctl.advance();
              },
            ),
            group.runItem(
              { total: 1, label: "Fetching org/two", doneLabel: "Fetched org/two" },
              async (ctl) => {
                ctl.advance();
              },
            ),
          ]);
        },
        "Fetched sources",
      ),
    );

    expect(groupOut.plain()).toContain("✓ Fetched org/one (2/2)");
    expect(groupOut.plain()).toContain("✓ Fetched org/two (1/1)");
  });

  test("redacts URL secrets, sanitizes ANSI sequences, isolates from ambient stdout, and enforces suppression", async () => {
    const ansiOut = createBufferSink(true);
    const payload = "\x1b[31mevil\x1b[0m\r\nnext";
    const secretUrl = "https://user:super-secret@github.com/org/private.git?token=topsecret#frag";

    await withProgressScope({ enabled: true, sink: ansiOut.sink, env: INTERACTIVE_ENV }, () =>
      runStep(
        `Fetching ${payload} from ${secretUrl}`,
        async () => {
          reportProgress(secretUrl);
        },
        { done: `Fetched ${payload}` },
      ),
    );

    expect(ansiOut.raw()).not.toContain("\x1b[31mevil");
    expect(ansiOut.plain()).toContain("\\x1b[31mevil\\x1b[0m\\r\\nnext");
    expect(ansiOut.plain()).not.toContain("super-secret");
    expect(ansiOut.plain()).not.toContain("topsecret");
    expect(ansiOut.plain()).not.toContain("frag");
    expect(ansiOut.plain()).toContain("https://github.com/org/private.git");

    expect(sanitizeProgressTarget(secretUrl)).toBe("org/private");
    expect(sanitizeProgressTarget("git@gitlab.com:acme/skills.git")).toBe("gitlab.com/acme/skills");

    expect(sanitizeProgressTarget("github.com/vercel-labs/agent-skills")).toBe(
      "vercel-labs/agent-skills",
    );

    const stdoutSink = createBufferSink(true);
    const stderrSink = createBufferSink(true);

    await withTerminalIO({ output: stdoutSink.sink }, () =>
      withProgressScope({ enabled: true, sink: stderrSink.sink, env: INTERACTIVE_ENV }, () =>
        runStep("Isolated write", async () => {
          emitProgressNote("ignored while active");
        }),
      ),
    );

    expect(stdoutSink.raw()).toBe("");
    expect(stderrSink.plain()).toContain("✓ Isolated write");
    expect(stderrSink.plain()).not.toContain("ignored while active");

    const noteOut = createBufferSink(true);

    withProgressScope({ enabled: true, sink: noteOut.sink, env: INTERACTIVE_ENV }, () => {
      emitProgressNote("Next pass in 60s");
    });

    expect(noteOut.plain()).toBe("Next pass in 60s\n");

    const nonTty = createBufferSink(false);
    const disabled = createBufferSink(true);
    const nestedDisabled = createBufferSink(true);
    const ciSink = createBufferSink(true);
    const dumbSink = createBufferSink(true);

    await withProgressScope({ enabled: true, sink: nonTty.sink, env: INTERACTIVE_ENV }, () =>
      runStep("Hidden non-TTY", async () => {}),
    );

    await withProgressScope({ enabled: false, sink: disabled.sink, env: INTERACTIVE_ENV }, () =>
      runStep("Hidden disabled", async () => {}),
    );

    await withProgressScope(
      { enabled: true, sink: nestedDisabled.sink, env: INTERACTIVE_ENV },
      () => withProgressScope({ enabled: false }, () => runStep("Hidden nested", async () => {})),
    );

    await withProgressScope({ enabled: true, sink: ciSink.sink, env: { CI: "1" } }, () =>
      runStep("Hidden in CI", async () => {}),
    );

    await withProgressScope({ enabled: true, sink: dumbSink.sink, env: { TERM: "dumb" } }, () =>
      runStep("Hidden in dumb term", async () => {}),
    );

    await runStep("Outside scope", async () => {});

    expect(nonTty.raw()).toBe("");
    expect(disabled.raw()).toBe("");
    expect(nestedDisabled.raw()).toBe("");
    expect(ciSink.raw()).toBe("");
    expect(dumbSink.raw()).toBe("");

    const enteredOut = createBufferSink(true);

    const runWithEnter = async () => {
      const restore = enterProgressScope({
        enabled: true,
        sink: enteredOut.sink,
        env: INTERACTIVE_ENV,
      });

      try {
        await Promise.resolve();

        emitProgressNote("inside entered scope");
      } finally {
        restore();
      }
    };

    await runWithEnter();

    emitProgressNote("outside entered scope");

    expect(enteredOut.plain()).toBe("inside entered scope\n");
  });
});
