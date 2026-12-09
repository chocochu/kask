import landminesAll from "@interfere/landmines/configs/all.json" with { type: "json" };
import { defineConfig, type OxlintConfig } from "oxlint";

export default defineConfig({
  extends: [landminesAll as OxlintConfig],
  plugins: ["typescript", "unicorn", "oxc"],
  options: {
    typeAware: true,
    typeCheck: true,
  },
  ignorePatterns: ["dist/**", ".crust/**", ".crust.lock/**", "**/node_modules/**", "apps/docs/**"],
  rules: {
    "no-unused-vars": ["warn", { argsIgnorePattern: "^_", varsIgnorePattern: "^_" }],
    "typescript/no-floating-promises": "error",
    "typescript/no-misused-promises": "error",
    "typescript/await-thenable": "error",
    "typescript/no-unnecessary-type-assertion": "warn",

    "landmines/max-exports-per-module": "off",
    "landmines/package-scripts": ["error", { names: ["check", "knip", "publint", "tegami"] }],
  },
});
