import { readdir, readFile, stat } from "node:fs/promises";
import { join, resolve } from "node:path";
import { parse as parseToml } from "smol-toml";
import { addSignal, scanNpmProjectSignals, type DetectedSignal } from "./npm-signals";

export type { DetectedSignal };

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

  await scanNpmProjectSignals(absDir, signals);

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

      const goModuleSignals: ReadonlyArray<{ signal: string; pattern: RegExp }> = [
        { signal: "gin", pattern: /\bgithub\.com\/gin-gonic\/gin\b/ },
        { signal: "echo", pattern: /\bgithub\.com\/labstack\/echo\b/ },
        { signal: "fiber", pattern: /\bgithub\.com\/gofiber\/fiber\b/ },
        { signal: "cobra", pattern: /\bgithub\.com\/spf13\/cobra\b/ },
        { signal: "gorm", pattern: /\bgorm\.io\/gorm\b/ },
        {
          signal: "sqlc",
          pattern: /\b(?:github\.com\/sqlc-dev\/sqlc|github\.com\/kyleconroy\/sqlc)\b/,
        },
        { signal: "bubbletea", pattern: /\bgithub\.com\/charmbracelet\/bubbletea\b/ },
      ];

      for (const item of goModuleSignals) {
        if (item.pattern.test(content)) {
          addSignal(signals, item.signal, `go.mod:${item.signal}`, 16);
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
