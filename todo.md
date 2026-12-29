# @sv0/stylesets — review todo

Source: review of `packages/stylesets` (antipatterns, wrong impls, bad practices) vs `typescript-advanced` and `typescript-advanced-types` skills.

Baseline: `tsc -p tsconfig.test.json` = 46 errors. `vitest run --project ts` = 27 failed / 456 tests, 19 typecheck errors.

## Runtime bugs

- [x] 1. `ThemeManager.setActiveTheme(undefined)` returns `false`, never clears `activeTheme`. Reset branch in `createStyleSet` is a no-op. (`src/themes.ts`)
- [x] 2. Shared `externalThemeManager` is global state. `theme` prop mutated it, so every StyleSet sharing it (plus `select()` and recipe getters) read another component's theme. Now per-call theme is looked up via `getTheme`, tokens come from a per-theme resolver, and `select()`/recipes/`variants.select` use the instance's default theme. Shared manager no longer mutated per call. (`src/stylesets.ts`)
- [x] 3. `withTheme()` returns a new StyleSet sharing the same ThemeManager, base token resolver and accessibility manager, with the theme as its default. `withAccessibility()` returns a new StyleSet and no longer mutates the original. Both documented in JSDoc. Unknown theme id on `withTheme` falls back to no theme. (`src/stylesets.ts`)
- [x] 4. `TokenResolver.doResolve` uses `part in current`, so `{color.constructor}` resolves to `Object.prototype.constructor`. Use own-property check (`Object.hasOwn`). (`src/tokens.ts`)
- [x] 5. `AccessibilityManager.applyReducedMotion` / `applyHighContrast` build `new RegExp` from unescaped keys. Class names with `[ ] . /` break or mismatch. Escape or match on split tokens. (`src/accessibility.ts`)
- [x] 6. `isInteractiveClass` substring match: `"link"` hits `unlink`, `"select"` hits `selected`. Use token match. (`src/accessibility.ts`)
- [x] 7. `TokenResolver.replaceTokens` uses `String.replace(match[0])`, which replaces only first occurrence per match. Make replacement global-safe. (`src/tokens.ts`)

## Type bugs

- [x] 8. No `recipes` → any property accepted on instance (`createStyleSet({variants:{...}}).whatever` compiles). `R` defaults to `{}`/`never` and branch on `string extends keyof R`. (`src/stylesets.ts`, `src/types/config.ts`) — types side done; runtime verified by probe (unknown props rejected, recipe keys typed, theme ids typed).
- [ ] 9. Nested detection differs type vs runtime. `IsNestedVariant<{}>` → `true`; runtime `isNestedVariant({})` → `false`. Leaf whose values are clsx dictionaries (`{ 'ring-2': true }`) classified as nested at both levels. Align both (consider explicit discriminant). (`src/types/variants.ts`, `src/stylesets.ts`) — types and runtime empty-object case now agree (both not nested); runtime verified, dict-leaf open (discriminant not added this pass).
- [x] 10. `ThemeManager` constructor and `composeTheme` take mutable `ThemeConfig[]`; `as const` readonly tuples fail. Accept `readonly ThemeConfig[]`. Fixes `theme-types.test.ts:162,198`, `theme-types.example.ts:127`. (`src/themes.ts`)
- [x] 11. `themes` declared twice: `EnhancedStylerConfig.themes?: Record<…>` and `createStyleSet<T>(config & { themes?: T })`. Single source now: `createStyleSet(config: EnhancedStylerConfig<V,R,T>)`, `& { themes?: T }` dropped. (`src/types/config.ts`, `src/stylesets.ts`)
- [x] 12. `StylerProps<T>` duplicates `VariantProps` with different signature (no `...rest`). Now an alias: `StylerProps<T> = VariantProps<T>` (kept because `docs/guides/migration.md` uses it). (`src/stylesets.ts`, `src/types/variants.ts`)
- [x] 13. Import breakage: `themes.svelte.test.ts:6` imports `EnhancedStylerConfig` from `./types/themes` (lives in `config.ts`); `type-inference.test.ts:4-7` imports `InferRecipeNames`, `VariantProps`, etc. from `./types/themes` (live in `variants.ts`). Fix imports. (test files)
- [x] 14. `types/config.ts` imports type `ThemeManager` from `../themes`, which imports `types` → cycle. Move type or invert dependency. (`src/types/config.ts`, `src/themes.ts`)
- [x] 15. `theme-types.example.ts:336` export conflicts with `AppTheme`. Resolve duplicate export. (`src/theme-types.example.ts`)

## Dead / scratch code shipped

- [x] 16. `src/bad.ts` references undefined `styleSet` (2 tsc errors). `package.json` `files: ["src"]` ships scratch files (`bad.ts`, `debug.ts`, `example-*.ts`, `test-*.ts`, `*-test.ts`, `theme-types.example.ts`). Move examples out of `src/` and exclude from publish. (`src/bad.ts`, `package.json`)
- [x] 17. `types/variants.ts`: JSDoc for `VariantSelection` sits above `NormalizeBoolean` (misplaced). Large commented-out `VariantProps`/`VariantValue` block. Near-duplicate `VariantSelection`/`VariantValue`/`VariantSelectionObject`/`VariantSelector` each re-derive `IsNestedVariant`. Clean up and share helpers. (`src/types/variants.ts`)
- [x] 18. Stale `@ts-expect-error` directives: `variant-props-test.ts` lines 49, 55, 90, 95; `test-variant-types.ts:46`. Remove or make valid. (test files)
- [x] 19. Broken examples: `example-usage.ts:16` imports nonexistent `createEnhancedStyleSet`; `example-component-usage.ts:189,198` uses `VariantProps` without import. (examples)

## Code smells

- [x] 20. `any` everywhere: `createVariantSelectors(variants: any)`, `flattenVariantProps(props: any)`, `flatVariants as any` ×3, `instance.variants as any`, `as any` in `deepMerge`. (`src/stylesets.ts`, `src/themes.ts`) — stylesets.ts: all `any` replaced by `unknown` + guards, except the `createStyleSet` `V extends Record<string, any>` constraint (kept: `unknown` made omitted `variants` resolve props to `never`). themes.ts done. Still `any` outside scope: `src/types/tokens.ts:46`, `src/types/config.ts:17`.
- [x] 21. `extractVariantProps`: four `as unknown as K` casts, `for…in` walks inherited keys. Now `Object.entries` + `isVariantKey` predicate. Two `as` remain on the return object (`Partial<Pick>` → `Pick`). (`src/stylesets.ts`)
- [ ] 22. Token + a11y + `twMerge` tail duplicated in `instance`, `select`, `RecipeSelector#processClasses`, variant `select`. Extract shared `finalize()`. `select` ignores per-call `accessibility` prop. (`src/stylesets.ts`) — `finalize()` extracted and used by all four paths; per-call `accessibility` honored on the instance. OPEN: `select()` and `variants.select()` take no props object, so per-call a11y is not feasible without an API change.
- [x] 23. `variants.select` string branch ~100 lines of nested `if`s with three parsers for `a.b.c` / `a.b.value` / `a`. Replaced with one path resolver `selectByPath`. Existing variant-select tests pass unchanged. (`src/stylesets.ts`)
- [x] 24. Hot path cost: `new RegExp` per call in accessibility, `JSON.stringify` cache key per token resolve. Hoist/cache. (`src/accessibility.ts`, `src/tokens.ts`)

## Skill compliance (cross-cutting)

- [ ] 25. `typescript-advanced`: `unknown` over `any`; type guards over assertions; typecheck gate green; compile-time tests only in owning suite; readonly intent preserved; no elaborate abstraction for one call site.
- [ ] 26. `typescript-advanced-types`: split deeply nested conditionals into named helpers; use discriminants instead of runtime shape guesses; types tested in gate; consistent `type` vs `interface` per repo convention. — types side done; runtime still uses shape guess `isNestedVariant` (open, item 9). Gate not green (see below).

## Gates

- [x] `npm run check` (tsc --noEmit, scope src/**) → 0 errors (verified exit 0)
- [ ] `npm test` (vitest ts + dom) → all green
