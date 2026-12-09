import { readdir, readFile, stat } from "node:fs/promises";
import { join, resolve } from "node:path";
import { parse as parseToml } from "smol-toml";

export interface DetectedSignal {
  signal: string;
  source: string;
  weight: number;
}

const NPM_PACKAGE_SIGNAL_MAP: Record<string, string[]> = {
  react: ["react", "frontend"],
  "react-dom": ["react", "frontend"],
  next: ["nextjs", "next", "react"],
  vue: ["vue", "frontend"],
  nuxt: ["nuxt", "vue"],
  svelte: ["svelte", "frontend"],
  "@sveltejs/kit": ["sveltekit", "svelte"],
  astro: ["astro", "frontend"],
  "solid-js": ["solid", "solidjs"],
  tailwindcss: ["tailwind", "tailwindcss", "css"],
  "framer-motion": ["motion", "animate", "animation", "framer-motion"],
  motion: ["motion", "animate", "animation"],
  gsap: ["gsap", "animate", "animation"],
  typescript: ["typescript", "ts"],
  vite: ["vite"],
  vitest: ["vitest", "testing"],
  jest: ["jest", "testing"],
  playwright: ["playwright", "e2e", "testing"],
  "@playwright/test": ["playwright", "e2e", "testing"],
  cypress: ["cypress", "e2e", "testing"],
  prisma: ["prisma", "database", "sql"],
  "@prisma/client": ["prisma", "database"],
  "drizzle-orm": ["drizzle", "database", "sql"],
  hono: ["hono", "api"],
  express: ["express", "node"],
  fastify: ["fastify", "node"],
  "@trpc/server": ["trpc", "typescript"],
  graphql: ["graphql"],
  stripe: ["stripe", "payments"],
  "@supabase/supabase-js": ["supabase", "postgres"],
  firebase: ["firebase"],
  electron: ["electron", "desktop"],
  expo: ["expo", "react-native", "mobile"],
  "react-native": ["react-native", "mobile"],
  remotion: ["remotion", "video"],
  zod: ["zod", "validation"],
  three: ["threejs", "three", "webgl", "3d"],
  "@sentry/nextjs": ["sentry", "observability"],
  "@sentry/node": ["sentry", "observability"],
  "@sentry/react": ["sentry", "observability"],
  "@crustjs/core": ["crust", "crustjs", "cli"],
};

async function fileExists(p: string) {
  try {
    const st = await stat(p);

    return st.isFile();
  } catch {
    return false;
  }
}

async function dirExists(p: string) {
  try {
    const st = await stat(p);

    return st.isDirectory();
  } catch {
    return false;
  }
}

function addSignal(
  map: Map<string, DetectedSignal>,
  rawSignal: string,
  source: string,
  weight = 10,
) {
  const signal = rawSignal.trim().toLowerCase();

  if (!signal || signal.length < 2) return;

  const prev = map.get(signal);

  if (!prev || weight > prev.weight) {
    map.set(signal, { signal, source, weight });
  }
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function extractCargoCrateNames(raw: string) {
  const crates = new Set<string>();
  const parsed = parseToml(raw);

  const collectKeys = (table: unknown) => {
    if (!isPlainRecord(table)) return;

    for (const key of Object.keys(table)) {
      crates.add(key.toLowerCase());
    }
  };

  collectKeys(parsed.dependencies);

  collectKeys(parsed["dev-dependencies"]);

  collectKeys(parsed["build-dependencies"]);

  if (isPlainRecord(parsed.workspace)) {
    collectKeys(parsed.workspace.dependencies);
  }

  if (isPlainRecord(parsed.target)) {
    for (const targetTable of Object.values(parsed.target)) {
      if (!isPlainRecord(targetTable)) continue;

      collectKeys(targetTable.dependencies);

      collectKeys(targetTable["dev-dependencies"]);

      collectKeys(targetTable["build-dependencies"]);
    }
  }

  return crates;
}

function normalizePythonPackageName(spec: string) {
  const match = /^([A-Za-z0-9_.-]+)/.exec(spec.trim());

  return match?.[1] ? match[1].toLowerCase().replaceAll("_", "-") : "";
}

function extractPyprojectPackages(raw: string) {
  const pkgs = new Set<string>();
  const parsed = parseToml(raw);

  const collectArray = (list: unknown) => {
    if (!Array.isArray(list)) return;

    for (const item of list) {
      if (typeof item !== "string") continue;

      const name = normalizePythonPackageName(item);

      if (name) pkgs.add(name);
    }
  };

  const collectTableKeys = (table: unknown) => {
    if (!isPlainRecord(table)) return;

    for (const key of Object.keys(table)) {
      const name = normalizePythonPackageName(key);

      if (name && name !== "python") pkgs.add(name);
    }
  };

  if (isPlainRecord(parsed.project)) {
    collectArray(parsed.project.dependencies);

    if (isPlainRecord(parsed.project["optional-dependencies"])) {
      for (const group of Object.values(parsed.project["optional-dependencies"])) {
        collectArray(group);
      }
    }
  }

  if (isPlainRecord(parsed["dependency-groups"])) {
    for (const group of Object.values(parsed["dependency-groups"])) {
      collectArray(group);
    }
  }

  if (isPlainRecord(parsed.tool)) {
    if (isPlainRecord(parsed.tool.poetry)) {
      collectTableKeys(parsed.tool.poetry.dependencies);

      collectTableKeys(parsed.tool.poetry["dev-dependencies"]);

      if (isPlainRecord(parsed.tool.poetry.group)) {
        for (const group of Object.values(parsed.tool.poetry.group)) {
          if (isPlainRecord(group)) {
            collectTableKeys(group.dependencies);
          }
        }
      }
    }

    if (parsed.tool.ruff) pkgs.add("ruff");

    if (parsed.tool.uv) pkgs.add("uv");

    if (parsed.tool.pytest) pkgs.add("pytest");
  }

  return pkgs;
}

function extractRequirementsPackages(raw: string) {
  const pkgs = new Set<string>();

  for (const rawLine of raw.split(/\r?\n/)) {
    const line = rawLine.replace(/#.*$/, "").trim();

    if (!line || line.startsWith("-")) continue;

    const name = normalizePythonPackageName(line);

    if (name) pkgs.add(name);
  }

  return pkgs;
}

export async function detectProjectSignals(projectDir: string) {
  const absDir = resolve(projectDir);
  const signals = new Map<string, DetectedSignal>();

  const pkgPath = join(absDir, "package.json");

  if (await fileExists(pkgPath)) {
    addSignal(signals, "javascript", "package.json", 6);

    addSignal(signals, "node", "package.json", 6);

    try {
      const pkg = JSON.parse(await readFile(pkgPath, "utf8")) as {
        dependencies?: Record<string, string>;
        devDependencies?: Record<string, string>;
        peerDependencies?: Record<string, string>;
        packageManager?: string;
      };

      const allDeps = [
        ...Object.keys(pkg.dependencies ?? {}),
        ...Object.keys(pkg.devDependencies ?? {}),
        ...Object.keys(pkg.peerDependencies ?? {}),
      ];

      for (const dep of allDeps) {
        const mapped = NPM_PACKAGE_SIGNAL_MAP[dep];

        if (mapped) {
          for (const sig of mapped) {
            addSignal(signals, sig, `package.json:${dep}`, 18);
          }
        }

        if (dep.startsWith("@radix-ui/")) {
          addSignal(signals, "shadcn", `package.json:${dep}`, 14);

          addSignal(signals, "radix", `package.json:${dep}`, 14);
        }

        if (dep.startsWith("@tanstack/")) {
          addSignal(signals, "tanstack", `package.json:${dep}`, 16);
        }

        if (dep.startsWith("@vercel/") || dep === "vercel") {
          addSignal(signals, "vercel", `package.json:${dep}`, 16);
        }

        if (dep.startsWith("@ai-sdk/") || dep === "ai") {
          addSignal(signals, "ai-sdk", `package.json:${dep}`, 16);
        }

        const baseName = dep.startsWith("@") ? (dep.split("/")[1] ?? dep) : dep;

        if (baseName.length >= 3 && !baseName.startsWith("types")) {
          addSignal(signals, baseName, `package.json:${dep}`, 12);
        }
      }

      if (typeof pkg.packageManager === "string") {
        const pm = pkg.packageManager.split("@")[0];

        if (pm) addSignal(signals, pm, "package.json:packageManager", 8);
      }
    } catch {
      // WARNING: malformed package.json is ignored during heuristic stack scanning
    }
  }

  const cargoPath = join(absDir, "Cargo.toml");

  if (await fileExists(cargoPath)) {
    addSignal(signals, "rust", "Cargo.toml", 20);

    addSignal(signals, "cargo", "Cargo.toml", 12);

    try {
      const content = await readFile(cargoPath, "utf8");

      const crates = extractCargoCrateNames(content);

      const knownCrates = [
        "tokio",
        "axum",
        "actix-web",
        "serde",
        "tauri",
        "ratatui",
        "clap",
        "sqlx",
        "diesel",
        "bevy",
        "wasm-bindgen",
        "leptos",
      ];

      for (const crate of knownCrates) {
        if (crates.has(crate)) {
          addSignal(signals, crate, `Cargo.toml:${crate}`, 18);
        }
      }
    } catch {
      // WARNING: malformed or unreadable Cargo.toml is skipped
    }
  }

  const pyprojectPath = join(absDir, "pyproject.toml");
  const reqsPath = join(absDir, "requirements.txt");

  if ((await fileExists(pyprojectPath)) || (await fileExists(reqsPath))) {
    addSignal(
      signals,
      "python",
      (await fileExists(pyprojectPath)) ? "pyproject.toml" : "requirements.txt",
      20,
    );

    const detectedPyPackages = new Set<string>();

    if (await fileExists(pyprojectPath)) {
      try {
        const raw = await readFile(pyprojectPath, "utf8");

        for (const pkg of extractPyprojectPackages(raw)) {
          detectedPyPackages.add(pkg);
        }
      } catch {
        // WARNING: malformed pyproject.toml is skipped
      }
    }

    if (await fileExists(reqsPath)) {
      const raw = await readFile(reqsPath, "utf8").catch(() => "");

      for (const pkg of extractRequirementsPackages(raw)) {
        detectedPyPackages.add(pkg);
      }
    }

    const knownPy = [
      "fastapi",
      "django",
      "flask",
      "pytest",
      "pydantic",
      "sqlalchemy",
      "torch",
      "pytorch",
      "pandas",
      "polars",
      "ruff",
      "uv",
      "langchain",
      "anthropic",
      "openai",
    ];

    for (const pkg of knownPy) {
      if (detectedPyPackages.has(pkg)) {
        addSignal(signals, pkg, `python:${pkg}`, 18);
      }
    }
  }

  const goModPath = join(absDir, "go.mod");

  if (await fileExists(goModPath)) {
    addSignal(signals, "go", "go.mod", 20);

    addSignal(signals, "golang", "go.mod", 20);

    try {
      const content = (await readFile(goModPath, "utf8")).toLowerCase();

      for (const mod of ["gin", "echo", "fiber", "cobra", "gorm", "sqlc", "bubbletea"]) {
        if (content.includes(mod)) {
          addSignal(signals, mod, `go.mod:${mod}`, 16);
        }
      }
    } catch {
      // WARNING: unreadable go.mod is skipped
    }
  }

  if (await fileExists(join(absDir, "Gemfile"))) {
    addSignal(signals, "ruby", "Gemfile", 18);

    const gemfile = await readFile(join(absDir, "Gemfile"), "utf8").catch(() => "");

    if (/\brails\b/.test(gemfile)) addSignal(signals, "rails", "Gemfile", 18);
  }

  if (await fileExists(join(absDir, "composer.json"))) {
    addSignal(signals, "php", "composer.json", 18);

    const comp = await readFile(join(absDir, "composer.json"), "utf8").catch(() => "");

    if (comp.includes("laravel")) addSignal(signals, "laravel", "composer.json", 18);
  }

  if (await fileExists(join(absDir, "Package.swift"))) {
    addSignal(signals, "swift", "Package.swift", 20);

    addSignal(signals, "ios", "Package.swift", 14);

    addSignal(signals, "macos", "Package.swift", 14);
  }

  const entries = await readdir(absDir).catch(() => [] as string[]);

  for (const name of entries) {
    if (name === "tsconfig.json") addSignal(signals, "typescript", name, 14);

    if (name.startsWith("next.config.")) addSignal(signals, "nextjs", name, 18);

    if (name.startsWith("vite.config.")) addSignal(signals, "vite", name, 14);

    if (name.startsWith("tailwind.config.")) addSignal(signals, "tailwind", name, 16);

    if (name === "Dockerfile" || name.startsWith("docker-compose.")) {
      addSignal(signals, "docker", name, 16);
    }

    if (name === "bun.lock" || name === "bun.lockb" || name === "bunfig.toml") {
      addSignal(signals, "bun", name, 14);
    }

    if (name === "pnpm-lock.yaml") addSignal(signals, "pnpm", name, 10);

    if (name === "components.json") addSignal(signals, "shadcn", name, 16);

    if (name.endsWith(".tf")) addSignal(signals, "terraform", name, 18);

    if (name.endsWith(".xcodeproj") || name.endsWith(".xcworkspace")) {
      addSignal(signals, "swift", name, 16);

      addSignal(signals, "ios", name, 16);
    }
  }

  if (await dirExists(join(absDir, ".github", "workflows"))) {
    addSignal(signals, "github-actions", ".github/workflows", 14);
  }

  if (await fileExists(join(absDir, "prisma", "schema.prisma"))) {
    addSignal(signals, "prisma", "prisma/schema.prisma", 18);
  }

  if (await dirExists(join(absDir, "supabase"))) {
    addSignal(signals, "supabase", "supabase/", 18);
  }

  return [...signals.values()].sort(
    (a, b) => b.weight - a.weight || a.signal.localeCompare(b.signal),
  );
}
