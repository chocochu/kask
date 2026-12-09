import { readdir, readFile, realpath, stat } from "node:fs/promises";
import { isAbsolute, join, relative, resolve } from "node:path";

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

const GENERIC_DEP_STOPWORDS = new Set([
  "which",
  "core",
  "style",
  "store",
  "skills",
  "testing",
  "progress",
  "prompts",
  "extensions",
  "completion",
  "utils",
  "common",
  "shared",
  "types",
  "config",
  "client",
  "server",
  "runtime",
  "parser",
  "helper",
  "helpers",
  "index",
  "main",
  "build",
  "tools",
]);

interface PackageJsonLike {
  dependencies?: Record<string, string>;
  devDependencies?: Record<string, string>;
  peerDependencies?: Record<string, string>;
  packageManager?: string;
  workspaces?: string[] | { packages?: string[] };
}

export function addSignal(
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

async function isRegularFile(p: string) {
  try {
    const st = await stat(p);

    return st.isFile();
  } catch {
    return false;
  }
}

function collectPackageJsonSignals(
  signals: Map<string, DetectedSignal>,
  pkg: PackageJsonLike,
  sourceLabel: string,
) {
  const allDeps = [
    ...Object.keys(pkg.dependencies ?? {}),
    ...Object.keys(pkg.devDependencies ?? {}),
    ...Object.keys(pkg.peerDependencies ?? {}),
  ];

  for (const dep of allDeps) {
    const mapped = NPM_PACKAGE_SIGNAL_MAP[dep];

    if (mapped) {
      for (const sig of mapped) {
        addSignal(signals, sig, `${sourceLabel}:${dep}`, 18);
      }
    }

    if (dep.startsWith("@radix-ui/")) {
      addSignal(signals, "shadcn", `${sourceLabel}:${dep}`, 14);

      addSignal(signals, "radix", `${sourceLabel}:${dep}`, 14);
    }

    if (dep.startsWith("@tanstack/")) {
      addSignal(signals, "tanstack", `${sourceLabel}:${dep}`, 16);
    }

    if (dep.startsWith("@vercel/") || dep === "vercel") {
      addSignal(signals, "vercel", `${sourceLabel}:${dep}`, 16);
    }

    if (dep.startsWith("@ai-sdk/") || dep === "ai") {
      addSignal(signals, "ai-sdk", `${sourceLabel}:${dep}`, 16);
    }

    const baseName = dep.startsWith("@") ? (dep.split("/")[1] ?? dep) : dep;

    if (
      baseName.length >= 3 &&
      !baseName.startsWith("types") &&
      !GENERIC_DEP_STOPWORDS.has(baseName.toLowerCase())
    ) {
      addSignal(signals, baseName, `${sourceLabel}:${dep}`, 12);
    }
  }

  if (typeof pkg.packageManager === "string") {
    const pm = pkg.packageManager.split("@")[0];

    if (pm) addSignal(signals, pm, `${sourceLabel}:packageManager`, 8);
  }
}

function isInsideRoot(root: string, candidate: string) {
  const rel = relative(root, candidate);

  return rel === "" || (!rel.startsWith("..") && !isAbsolute(rel));
}

async function isCanonicalPathInsideRoot(canonicalRoot: string, candidate: string) {
  if (!isInsideRoot(canonicalRoot, resolve(candidate))) return false;

  const canonicalCandidate = await realpath(candidate).catch(() => null);

  if (!canonicalCandidate) return false;

  return isInsideRoot(canonicalRoot, canonicalCandidate);
}

async function scanWorkspacePackageJsons(
  absDir: string,
  workspaces: string[] | { packages?: string[] } | undefined,
  signals: Map<string, DetectedSignal>,
) {
  const canonicalRoot = await realpath(absDir).catch(() => resolve(absDir));

  const patterns = Array.isArray(workspaces)
    ? workspaces
    : Array.isArray(workspaces?.packages)
      ? workspaces.packages
      : [];

  for (const rawPattern of patterns) {
    if (typeof rawPattern !== "string" || rawPattern.startsWith("!")) continue;

    const cleaned = rawPattern.replace(/\/+$/, "");

    if (cleaned.endsWith("/*")) {
      const parent = resolve(absDir, cleaned.slice(0, -2));

      if (!(await isCanonicalPathInsideRoot(canonicalRoot, parent))) continue;

      const children = await readdir(parent, { withFileTypes: true }).catch(() => []);

      for (const child of children) {
        if (!child.isDirectory() || child.name.startsWith(".")) continue;

        const childPkgPath = join(parent, child.name, "package.json");

        if (!(await isCanonicalPathInsideRoot(canonicalRoot, childPkgPath))) continue;

        if (!(await isRegularFile(childPkgPath))) continue;

        try {
          const childPkg = JSON.parse(await readFile(childPkgPath, "utf8")) as PackageJsonLike;

          collectPackageJsonSignals(signals, childPkg, `${cleaned.slice(0, -2)}/${child.name}`);
        } catch {
          continue;
        }
      }
    } else if (!cleaned.includes("*")) {
      const childPkgPath = resolve(absDir, cleaned, "package.json");

      if (!(await isCanonicalPathInsideRoot(canonicalRoot, childPkgPath))) continue;

      if (!(await isRegularFile(childPkgPath))) continue;

      try {
        const childPkg = JSON.parse(await readFile(childPkgPath, "utf8")) as PackageJsonLike;

        collectPackageJsonSignals(signals, childPkg, cleaned);
      } catch {
        continue;
      }
    }
  }
}

export async function scanNpmProjectSignals(absDir: string, signals: Map<string, DetectedSignal>) {
  const pkgPath = join(absDir, "package.json");

  if (!(await isRegularFile(pkgPath))) return;

  addSignal(signals, "javascript", "package.json", 6);

  addSignal(signals, "node", "package.json", 6);

  try {
    const pkg = JSON.parse(await readFile(pkgPath, "utf8")) as PackageJsonLike;

    collectPackageJsonSignals(signals, pkg, "package.json");

    await scanWorkspacePackageJsons(absDir, pkg.workspaces, signals);
  } catch {
    // WARNING: malformed package.json is ignored during heuristic stack scanning
  }
}
