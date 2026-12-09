export function normalizeCliArgv(argv: ReadonlyArray<string>) {
  const out: string[] = [];
  let afterDoubleDash = false;

  for (let i = 0; i < argv.length; i++) {
    const token = argv[i];

    if (token === undefined) continue;

    if (afterDoubleDash) {
      out.push(token);

      continue;
    }

    if (token === "--") {
      afterDoubleDash = true;

      out.push(token);

      continue;
    }

    if (token.startsWith("--pack=")) {
      const strategy = token.slice("--pack=".length);

      out.push("--pack", "--pack-strategy", strategy);

      continue;
    }

    if (token === "--pack") {
      const next = argv[i + 1];

      if (next === "generate" || next === "upstream") {
        out.push("--pack", "--pack-strategy", next);

        i++;

        continue;
      }
    }

    if (token === "--shell") {
      const next = argv[i + 1];

      if (!next || next.startsWith("-")) {
        out.push("--shell", "auto");

        continue;
      }
    }

    out.push(token);
  }

  return out;
}
