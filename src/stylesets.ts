import { clsx, type ClassValue } from "clsx";
import { twMerge } from "tailwind-merge";
import { AccessibilityManager } from "./accessibility";
import { ThemeManager } from "./themes";
import { TokenResolver } from "./tokens";
import type {
  EnhancedStylerConfig as StylerConfig,
  RecipeAccessors,
  ThemeConfig,
  ThemeManagerLike,
  ThemeOverrides,
  TokenRegistry,
  TokenResolutionContext,
  VariantProps,
  VariantSelectors
} from "./types";

/** Recipe map as the StyleSet sees it: recipe name to classes, or no recipes at all. */
type RecipeMap = Record<string, ClassValue> | undefined;

/** Loose record used for flattened variant trees, where values are checked on use. */
type Dict = Record<string, unknown>;

/** Props accepted by a StyleSet call, before typing from the config is applied. */
type CallProps = Dict & {
  class?: ClassValue;
  className?: ClassValue;
  theme?: string;
  accessibility?: boolean;
};

/* -------------------------------------------------------------------------------------------------
 * Type guards. Runtime checks on untyped variant trees; nothing here asserts a type.
 * ----------------------------------------------------------------------------------------------- */

/** Narrows to a non-null, non-array object whose prototype is `Object.prototype`. */
function isPlainObject(value: unknown): value is Dict {
  return (
    value !== null &&
    typeof value === "object" &&
    !Array.isArray(value) &&
    Object.getPrototypeOf(value) === Object.prototype
  );
}

/** Narrows to a value clsx accepts (primitives, arrays, dictionaries, `null`, `undefined`). */
function isClassValue(value: unknown): value is ClassValue {
  const kind = typeof value;
  return (
    kind === "string" ||
    kind === "number" ||
    kind === "boolean" ||
    kind === "bigint" ||
    kind === "undefined" ||
    kind === "object"
  );
}

/** A flag variant: a string or array of classes, applied when the prop is truthy. */
function isFlagDefinition(definition: unknown): definition is string | ClassValue[] {
  return typeof definition === "string" || Array.isArray(definition);
}

/**
 * A nested variant group: a plain object whose values are all plain objects. An empty object is
 * not nested. Mirrors `IsNestedVariant` in `types/variants.ts`.
 */
function isNestedVariant(definition: unknown): definition is Dict {
  if (!isPlainObject(definition)) {
    return false;
  }
  const values = Object.values(definition);
  return values.length > 0 && values.every(isPlainObject);
}

/** Classes of one named option of an options-style variant, or `undefined` when absent. */
function optionClasses(definition: unknown, key: string): ClassValue {
  if (!isPlainObject(definition) || !Object.hasOwn(definition, key)) {
    return undefined;
  }
  const classes = definition[key];
  return isClassValue(classes) ? classes : undefined;
}

/* -------------------------------------------------------------------------------------------------
 * Flattening and defaults
 * ----------------------------------------------------------------------------------------------- */

/**
 * Flatten nested variant props into a flat structure for class calculation.
 * Example: `{ heading: { colors: "muted" } }` => `{ "heading.colors": "muted" }`
 */
function flattenVariantProps(props: Dict, prefix = ""): Dict {
  const result: Dict = {};
  for (const [key, value] of Object.entries(props)) {
    const fullKey = prefix ? `${prefix}.${key}` : key;
    if (isPlainObject(value)) {
      Object.assign(result, flattenVariantProps(value, fullKey));
    } else {
      result[fullKey] = value;
    }
  }
  return result;
}

/**
 * Flatten nested variant definitions into leaf definitions.
 * Example: `{ heading: { colors: { muted: "..." } } }` => `{ "heading.colors": { muted: "..." } }`
 */
function flattenVariantDefinitions(variants: Dict, prefix = ""): Dict {
  const result: Dict = {};
  for (const [key, value] of Object.entries(variants)) {
    const fullKey = prefix ? `${prefix}.${key}` : key;
    if (isNestedVariant(value)) {
      Object.assign(result, flattenVariantDefinitions(value, fullKey));
    } else {
      result[fullKey] = value;
    }
  }
  return result;
}

/**
 * Resolve the default classes for one flat variant path.
 * Priority: `defaultVariants` entry, then the `default` option, then nothing.
 */
function resolveVariantDefault(path: string, flatVariants: Dict, flatDefaults: Dict): ClassValue {
  if (!Object.hasOwn(flatVariants, path)) {
    return undefined;
  }
  const definition = flatVariants[path];
  if (!definition) {
    return undefined;
  }

  const defaultValue = Object.hasOwn(flatDefaults, path) ? flatDefaults[path] : undefined;
  if (defaultValue !== undefined && defaultValue !== null) {
    if (isFlagDefinition(definition)) {
      return defaultValue ? definition : undefined;
    }
    if (isPlainObject(definition)) {
      return optionClasses(definition, String(defaultValue));
    }
  }

  return optionClasses(definition, "default");
}

/* -------------------------------------------------------------------------------------------------
 * Variant selectors (`variants.intent('primary')`) and `variants.select(...)`
 * ----------------------------------------------------------------------------------------------- */

/** Classes for one leaf variant given a selected value. */
function selectLeaf(definition: unknown, value: unknown): string {
  if (isFlagDefinition(definition)) {
    return value ? clsx(definition) : "";
  }
  const classes = optionClasses(definition, String(value));
  return classes ? clsx(classes) : "";
}

/** Build the callable selector for every variant group, recursing into nested groups. */
function createVariantSelectors(variants: Dict): Dict {
  const selectors: Dict = {};
  for (const [key, definition] of Object.entries(variants)) {
    selectors[key] = isNestedVariant(definition)
      ? createVariantSelectors(definition)
      : (value?: unknown) => selectLeaf(definition, value);
  }
  return selectors;
}

/**
 * Classes for one `variants.select` string selector. Single resolver for all forms:
 * - `"group"` with children: the default of every child path.
 * - `"path"` exact leaf: `"parent.option"` picks that option, otherwise the leaf default.
 * - `"path.value"`: a flag path with value `"true"`, or an option of a dotted path.
 * - `"name"` top-level leaf: its default.
 */
function selectByPath(
  flatVariants: Dict,
  flatDefaults: Dict,
  selector: string
): ClassValue[] {
  const defaultOf = (path: string): ClassValue =>
    resolveVariantDefault(path, flatVariants, flatDefaults);

  const childPaths = Object.keys(flatVariants).filter((key) => key.startsWith(`${selector}.`));
  if (childPaths.length > 0) {
    return childPaths.map(defaultOf);
  }

  const dot = selector.lastIndexOf(".");

  if (Object.hasOwn(flatVariants, selector)) {
    if (dot > 0) {
      const parent = flatVariants[selector.slice(0, dot)];
      const last = selector.slice(dot + 1);
      if (isPlainObject(parent) && Object.hasOwn(parent, last)) {
        return [optionClasses(parent, last)];
      }
    }
    return [defaultOf(selector)];
  }

  if (dot < 0) {
    return [];
  }

  const path = selector.slice(0, dot);
  const value = selector.slice(dot + 1);
  if (!Object.hasOwn(flatVariants, path)) {
    return [];
  }
  const definition = flatVariants[path];
  if (isFlagDefinition(definition)) {
    return value === "true" ? [definition] : [];
  }
  if (isPlainObject(definition) && value && Object.hasOwn(definition, value)) {
    return [optionClasses(definition, value)];
  }
  return [];
}

/** Classes for one `variants.select` object selector, with defaults for unset siblings. */
function selectByObject(flatVariants: Dict, flatDefaults: Dict, selector: Dict): ClassValue[] {
  const flattened = flattenVariantProps(selector);
  const classes: ClassValue[] = [];
  const parentPaths = new Set<string>();

  for (const [path, value] of Object.entries(flattened)) {
    if (value === null || value === undefined || !Object.hasOwn(flatVariants, path)) {
      continue;
    }
    const dot = path.lastIndexOf(".");
    if (dot > 0) {
      parentPaths.add(path.slice(0, dot));
    }

    const definition = flatVariants[path];
    if (isFlagDefinition(definition)) {
      if (value) {
        classes.push(definition);
      }
    } else {
      classes.push(optionClasses(definition, String(value)));
    }
  }

  for (const parentPath of parentPaths) {
    const prefix = `${parentPath}.`;
    for (const key of Object.keys(flatVariants)) {
      if (key.startsWith(prefix) && !Object.hasOwn(flattened, key)) {
        classes.push(resolveVariantDefault(key, flatVariants, flatDefaults));
      }
    }
  }

  return classes;
}

/* -------------------------------------------------------------------------------------------------
 * Token + accessibility pipeline shared by every class path
 * ----------------------------------------------------------------------------------------------- */

/** Per-call rendering state: token resolver for the active theme, its context, and a11y. */
type Scope = {
  tokens: TokenResolver;
  context: TokenResolutionContext;
  a11y: AccessibilityManager;
};

/**
 * Shared tail of every class path: resolve `{category.token}` references, apply accessibility
 * rewrites when enabled, then merge conflicting Tailwind classes.
 */
function finalize(classes: ClassValue, scope: Scope, accessibility: boolean): string {
  const resolved = scope.tokens.replaceTokens(clsx(classes), scope.context).value;
  return twMerge(accessibility ? scope.a11y.enhance(resolved) : resolved);
}

/**
 * Accessor for one recipe. `with()` and `toString()` both render through `render`, so they share
 * the token and accessibility pipeline of the StyleSet that created them.
 */
class RecipeSelector {
  readonly #classValue: ClassValue;
  readonly #render: (classes: ClassValue) => string;

  constructor(classValue: ClassValue, render: (classes: ClassValue) => string) {
    this.#classValue = classValue;
    this.#render = render;
  }

  with(...overrides: ClassValue[]): string {
    return this.#render([this.#classValue, overrides]);
  }

  toString(): string {
    return this.#render(this.#classValue);
  }
}

/**
 * Names that a recipe cannot use: StyleSet members and type-only phantoms. A recipe with one of
 * these names would overwrite the member through `defineProperty`.
 */
const RESERVED_RECIPE_NAMES: ReadonlySet<string> = new Set([
  "select",
  "variants",
  "tokens",
  "accessibility",
  "themes",
  "withTheme",
  "withAccessibility",
  "__recipes",
  "__variants"
]);

/** Throws when a recipe name collides with a StyleSet member. */
function assertRecipeNames(recipes: Dict | undefined): void {
  if (!recipes) {
    return;
  }
  for (const name of Object.keys(recipes)) {
    if (RESERVED_RECIPE_NAMES.has(name)) {
      throw new Error(
        `createStyleSet: recipe name "${name}" is reserved. It would overwrite the StyleSet member of the same name. Rename the recipe.`
      );
    }
  }
}

/** A non-empty plain object whose values are all booleans: a clsx class dictionary. */
function isClassDictionary(value: unknown): boolean {
  if (!isPlainObject(value)) {
    return false;
  }
  const values = Object.values(value);
  return values.length > 0 && values.every((item) => typeof item === "boolean");
}

/**
 * Throws on class dictionaries that a nested group would swallow. A group whose values are all
 * plain objects is read as nested, so an option such as `{ primary: { 'ring-2': true } }` is
 * misread as a group and its classes are never applied. Recurses through nested groups.
 */
function assertVariantGroups(group: Dict, path: string): void {
  for (const [key, definition] of Object.entries(group)) {
    if (!isNestedVariant(definition)) {
      continue;
    }
    const fullKey = path ? `${path}.${key}` : key;
    for (const [optionKey, option] of Object.entries(definition)) {
      if (isClassDictionary(option)) {
        throw new Error(
          `createStyleSet: variant "${fullKey}" option "${optionKey}" is a class dictionary. ` +
            `"${fullKey}" has only object values, so it is read as a nested group and the classes are never applied. ` +
            `Use a class string or array for the option (e.g. "ring-2"), or add a string option so "${fullKey}" is a leaf.`
        );
      }
    }
    assertVariantGroups(definition, fullKey);
  }
}

/* -------------------------------------------------------------------------------------------------
 * StyleSet type and construction
 * ----------------------------------------------------------------------------------------------- */

export type StyleSet<
  V,
  R extends Record<string, ClassValue> | undefined,
  ThemeIds extends string = string
> = {
  (
    props?: VariantProps<StylerConfig<V, R>> & {
      class?: ClassValue;
      className?: ClassValue;
      theme?: ThemeIds;
      accessibility?: boolean;
    },
    ...rest: ClassValue[]
  ): string;

  variants: VariantSelectors<V>;
  select: (...keys: (keyof NonNullable<R> | ClassValue)[]) => string;
  tokens: TokenResolver;
  accessibility: AccessibilityManager;
  themes: ThemeManagerLike;
  /**
   * Returns a new StyleSet that shares this one's ThemeManager, base tokens, and accessibility
   * manager, with `themeId` as its default theme. Unknown ids fall back to no theme. Does not
   * change the shared ThemeManager's active theme.
   */
  withTheme: (themeId: ThemeIds) => StyleSet<V, R, ThemeIds>;
  /**
   * Returns a new StyleSet with accessibility enhancements on or off. Does not modify this
   * StyleSet.
   */
  withAccessibility: (enabled: boolean) => StyleSet<V, R, ThemeIds>;
} & RecipeAccessors<R, RecipeSelector> &
  TypeOnlyPhantoms<V, R>;

/**
 * Type-only phantoms on every StyleSet type. They are never set at runtime, so `instance.__recipes`
 * and `instance.__variants` are `undefined` in JavaScript. They exist so `InferRecipeNames` and
 * `InferVariantNames` / `InferVariantKeys` can read the config types from `typeof instance`.
 * `createStyleSet` rejects recipe and variant names that would collide with them.
 */
type TypeOnlyPhantoms<V, R> = { __variants?: V } & (R extends Record<string, ClassValue>
  ? { __recipes?: R }
  : Record<never, never>);

/**
 * State built once per `createStyleSet` call and shared by every StyleSet derived from it
 * (`withTheme`, `withAccessibility`). Nothing here depends on the active theme of a call.
 */
type Core<V, R extends RecipeMap> = {
  base: ClassValue;
  compoundVariants: StylerConfig<V, R>["compoundVariants"];
  recipes: Record<string, ClassValue> | undefined;
  flatVariants: Dict;
  flatDefaults: Dict;
  variantSelectors: Dict | undefined;
  baseTokens: TokenRegistry | undefined;
  /** Resolver for base tokens only (no theme). Exposed as `instance.tokens`. */
  baseResolver: TokenResolver;
  a11y: AccessibilityManager;
  themeManager: ThemeManagerLike;
  /** One resolver per theme object, holding base tokens overlaid with that theme's tokens. */
  resolvers: WeakMap<ThemeConfig, TokenResolver>;
};

/** Per-StyleSet settings: its default theme and whether a11y is on by default. */
type Options = {
  theme: ThemeConfig | undefined;
  accessibility: boolean;
};

/** Token resolver for a theme. Built from base tokens, cached per theme object. */
function resolverFor<V, R extends RecipeMap>(core: Core<V, R>, theme: ThemeConfig | undefined): TokenResolver {
  if (!theme?.tokens) {
    return core.baseResolver;
  }
  const cached = core.resolvers.get(theme);
  if (cached) {
    return cached;
  }
  const resolver = new TokenResolver(core.baseTokens);
  for (const [category, tokens] of Object.entries(theme.tokens)) {
    if (tokens) {
      resolver.register(category, tokens);
    }
  }
  core.resolvers.set(theme, resolver);
  return resolver;
}

/** Rendering scope for a theme, using the current accessibility preferences. */
function scopeFor<V, R extends RecipeMap>(core: Core<V, R>, theme: ThemeConfig | undefined): Scope {
  return {
    tokens: resolverFor(core, theme),
    context: { theme, preferences: core.a11y.getPreferences() },
    a11y: core.a11y
  };
}

/** Resolve a `select()` key: a recipe name becomes its classes, anything else passes through. */
function resolveSelectKey(recipes: Record<string, ClassValue> | undefined, key: unknown): ClassValue {
  if (typeof key === "string" && recipes && Object.hasOwn(recipes, key)) {
    return recipes[key];
  }
  return isClassValue(key) ? key : undefined;
}

/** Build one StyleSet instance over the shared `core`. */
function buildStyleSet<V, R extends RecipeMap, ThemeIds extends string>(
  core: Core<V, R>,
  options: Options
): StyleSet<V, R, ThemeIds> {
  const { flatVariants, flatDefaults } = core;

  const call = (props: CallProps = {}, ...rest: ClassValue[]): string => {
    const {
      class: classProp,
      className,
      theme,
      accessibility: a11yProp,
      ...variantProps
    } = props;

    // A per-call theme overrides the default. An unknown id resolves to no theme.
    const activeTheme = theme === undefined ? options.theme : core.themeManager.getTheme(theme);
    const scope = scopeFor(core, activeTheme);
    core.a11y.setContext(scope.context);

    // `null` overrides a default; `undefined` keeps it.
    const filtered = Object.fromEntries(
      Object.entries(flattenVariantProps(variantProps)).filter(([, value]) => value !== undefined)
    );
    const finalProps: Dict = { ...flatDefaults, ...filtered };

    const variantClasses = Object.keys(flatVariants).map((key) => {
      const value = finalProps[key];
      if (value === null || value === undefined) {
        return null;
      }
      const definition = flatVariants[key];
      if (isFlagDefinition(definition)) {
        return value ? definition : null;
      }
      return optionClasses(definition, String(value));
    });

    const compoundClasses = (core.compoundVariants ?? []).map((compound) => {
      const { class: compoundClass, ...conditions } = compound;
      const isMatch = Object.entries(flattenVariantProps(conditions)).every(([key, expected]) => {
        const actual = finalProps[key];
        const definition = Object.hasOwn(flatVariants, key) ? flatVariants[key] : undefined;
        // Flags match on truthiness; options match on strict equality.
        if (isFlagDefinition(definition) && definition) {
          return Boolean(actual) === Boolean(expected);
        }
        return actual === expected;
      });
      return isMatch ? compoundClass : null;
    });

    const combined = clsx(
      core.base,
      variantClasses,
      compoundClasses,
      classProp,
      className,
      ...rest
    );
    return finalize(combined, scope, a11yProp ?? options.accessibility);
  };

  const select = (...keys: (keyof R | ClassValue)[]): string => {
    const classValues = keys.map((key) => resolveSelectKey(core.recipes, key));
    return finalize(
      classValues,
      scopeFor(core, options.theme),
      options.accessibility
    );
  };

  const selectVariants = (...selectors: (string | Dict)[]): string => {
    const classValues: ClassValue[] = [];
    for (const selector of selectors) {
      classValues.push(
        ...(isPlainObject(selector)
          ? selectByObject(flatVariants, flatDefaults, selector)
          : selectByPath(flatVariants, flatDefaults, selector))
      );
    }
    return finalize(classValues, scopeFor(core, options.theme), options.accessibility);
  };

  const variants: Dict = core.variantSelectors
    ? { ...core.variantSelectors, select: selectVariants }
    : {};

  const instance = Object.assign(call, {
    variants,
    select,
    tokens: core.baseResolver,
    accessibility: core.a11y,
    themes: core.themeManager,
    withTheme: (themeId: ThemeIds) =>
      buildStyleSet<V, R, ThemeIds>(core, {
        theme: core.themeManager.getTheme(themeId),
        accessibility: options.accessibility
      }),
    withAccessibility: (enabled: boolean) =>
      buildStyleSet<V, R, ThemeIds>(core, { theme: options.theme, accessibility: enabled })
  });

  if (core.recipes) {
    const recipes = core.recipes;
    for (const name of Object.keys(recipes)) {
      Object.defineProperty(instance, name, {
        get: () =>
          new RecipeSelector(recipes[name], (classes) =>
            finalize(classes, scopeFor(core, options.theme), options.accessibility)
          ),
        enumerable: true
      });
    }
  }

  return instance as StyleSet<V, R, ThemeIds>;
}

/**
 * Create an enhanced StyleSet with token resolution, accessibility, and theming support.
 *
 * Theme overrides are given once, in `themes`. Their keys become the `theme` prop type. A `theme`
 * call prop applies to that call only and never changes the shared ThemeManager.
 *
 * Variant tree rules (checked at runtime; a violation throws):
 * - A variant object whose values are all plain objects is a nested group. Its leaves hold class
 *   strings or arrays, e.g. `{ colors: { muted: "text-gray-500" } }`.
 * - A variant object with any non-object value is a leaf of named options, e.g.
 *   `{ primary: "bg-blue-600", ghost: "bg-transparent" }`.
 * - A nested group may not hold a class dictionary (an object whose values are all booleans) as a
 *   direct child. `{ primary: { "ring-2": true } }` throws, because that object is read as a group.
 *   Write `{ primary: "ring-2" }` instead.
 * - A variant named `select` throws, since it would overwrite `variants.select`.
 * - A recipe whose name is a StyleSet member (`select`, `variants`, `tokens`, `accessibility`,
 *   `themes`, `withTheme`, `withAccessibility`, `__recipes`, `__variants`) throws.
 */
export function createStyleSet<
  // `any` here keeps an omitted `variants` typed as a permissive record. `unknown` would make
  // VariantProps resolve to `never` values.
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  V extends Record<string, any>,
  R extends Record<string, ClassValue> = Record<never, ClassValue>,
  T extends ThemeOverrides<V, R> = ThemeOverrides<V, R>
>(config: StylerConfig<V, R, T>): StyleSet<V, R, keyof T & string> {
  const {
    base,
    variants,
    compoundVariants,
    defaultVariants,
    recipes,
    tokens,
    accessibility,
    themes,
    themeManager: externalThemeManager
  } = config;

  assertRecipeNames(recipes);
  if (variants) {
    if (Object.hasOwn(variants, "select")) {
      throw new Error(
        'createStyleSet: variant name "select" is reserved. It would overwrite variants.select. Rename the variant.'
      );
    }
    assertVariantGroups(variants, "");
  }

  const themeManager: ThemeManagerLike = externalThemeManager ?? new ThemeManager();

  // Register each theme, merged with the base config.
  if (themes) {
    for (const [themeId, override] of Object.entries(themes)) {
      themeManager.registerTheme({
        id: themeId,
        name: themeId,
        tokens: { ...tokens, ...override.tokens },
        accessibility: { ...accessibility, ...override.accessibility },
        base: override.base || base
      });
    }
  }

  const baseResolver = new TokenResolver(tokens);

  const core: Core<V, R> = {
    base,
    compoundVariants,
    recipes,
    flatVariants: variants ? flattenVariantDefinitions(variants) : {},
    flatDefaults: defaultVariants ? flattenVariantProps(defaultVariants) : {},
    variantSelectors: variants ? createVariantSelectors(variants) : undefined,
    baseTokens: tokens,
    baseResolver,
    a11y: new AccessibilityManager(accessibility, baseResolver),
    themeManager,
    resolvers: new WeakMap()
  };

  return buildStyleSet<V, R, keyof T & string>(core, { theme: undefined, accessibility: true });
}

/**
 * Alias of `VariantProps`, kept for existing imports. Use `VariantProps` in new code.
 */
export type StylerProps<T> = VariantProps<T>;

/**
 * Helper function to extract variant props from a props object
 *
 * @example
 *
 * ```typescript
 * const groupStyleSet = createStyleSet({
 *   variants: {
 *     spacing: { default: '...', sm: '...', lg: '...' },
 *     padding: { none: '...', sm: '...', lg: '...' }
 *   }
 * });
 *
 * // In your component
 * const { label, ...rest } = $props();
 * const { variantProps, otherProps } = extractVariantProps(rest, ['spacing', 'padding']);
 *
 * // variantProps will have { spacing?: "default" | "sm" | "lg", padding?: "none" | "sm" | "lg" }
 * // otherProps will have everything else
 * ```
 */
export function extractVariantProps<T extends Record<string, unknown>, K extends keyof T & string>(
  props: T,
  variantKeys: readonly K[]
): {
  variantProps: Pick<T, K>;
  otherProps: Omit<T, K>;
} {
  const variantProps: Partial<Pick<T, K>> = {};
  const otherProps: Partial<Record<string, unknown>> = {};

  for (const [key, value] of Object.entries(props)) {
    if (isVariantKey(key, variantKeys)) {
      variantProps[key] = props[key];
    } else {
      otherProps[key] = value;
    }
  }

  return {
    variantProps: variantProps as Pick<T, K>,
    otherProps: otherProps as Omit<T, K>
  };
}

/** Narrows a string key to one of the variant keys. */
function isVariantKey<K extends string>(key: string, variantKeys: readonly K[]): key is K {
  return variantKeys.some((candidate) => candidate === key);
}
