import eslintPluginBetterTailwindcss from "eslint-plugin-better-tailwindcss";
import { default as svelte } from "eslint-plugin-svelte";
import { defineConfig } from "eslint/config";
import globals from "globals";
import ts from "typescript-eslint";

export default defineConfig(
  // Build output, deps and demo app are not linted.
  { ignores: ["dist", "node_modules", ".svelte-kit", "demo", "coverage"] },
  ts.configs.recommended,
  svelte.configs.recommended,
  eslintPluginBetterTailwindcss.configs.recommended,
  {
    languageOptions: {
      parserOptions: {
        // Keep this consistent for TypeScript and Svelte files to avoid project reloads.
        extraFileExtensions: [".svelte"]
      },
      globals: {
        ...globals.browser,
        // for Sveltekit in non-SPA mode
        ...globals.node
      }
    }
  },
  {
    files: ["**/*.svelte", "**/*.svelte.ts", "**/*.svelte.js"],
    // See more details at: https://typescript-eslint.io/packages/parser/
    languageOptions: {
      parserOptions: {
        projectService: true,
        parser: ts.parser
      }
    }
  },
  {
    rules: {
      // Override or add rule settings here, such as:
      // 'svelte/rule-name': 'error'
    }
  }
);
