import type { DesignToken, ResolvedToken, TokenRegistry, TokenResolutionContext } from "./types";

/** Matches a `{category.token}` reference; global, reset by `String.replace`. */
const TOKEN_REFERENCE_PATTERN = /\{([^}]+)\}/g;

/** Detects whether a string contains any `{...}` reference. */
const HAS_TOKEN_REFERENCE_PATTERN = /\{[^}]+\}/;

/** Reduced-motion rewrite rules, applied in order. */
const REDUCED_MOTION_RULES: ReadonlyArray<readonly [RegExp, string]> = [
  [/transition-\w+/g, "transition-none"],
  [/animate-\w+/g, ""],
  [/duration-\w+/g, "duration-0"]
];

/** High-contrast rewrite rules, applied in order. */
const HIGH_CONTRAST_RULES: ReadonlyArray<readonly [RegExp, string]> = [
  [/text-gray-\d+/g, "text-black dark:text-white"],
  [/bg-gray-\d+/g, "bg-white dark:bg-black"]
];

/** Own-property lookup that ignores inherited members such as `constructor`. */
function hasOwn(target: object, key: string): boolean {
  return Object.prototype.hasOwnProperty.call(target, key);
}

/** Length-prefixed encoding so separators inside values cannot collide. */
function encodeKeyPart(value: string | undefined): string {
  return value === undefined ? "-" : `${value.length}:${value}`;
}

/**
 * Token resolver with caching and runtime resolution support
 */
export class TokenResolver {
  private cache = new Map<string, ResolvedToken>();
  private registry: TokenRegistry = {};
  /**
   * Cache keys currently being resolved (the active resolution stack). Seeing
   * one again means a cycle such as `{c.a}` -> `"{c.a}"`.
   */
  private inFlight = new Set<string>();
  /** Count of cycle hits; results computed across a cycle are not cached. */
  private cycleHits = 0;

  constructor(initialTokens?: TokenRegistry) {
    if (initialTokens) {
      this.registry = { ...initialTokens };
    }
  }

  /**
   * Register additional tokens
   */
  register(category: string, tokens: Record<string, DesignToken>): void {
    const existing = hasOwn(this.registry, category) ? this.registry[category] : undefined;
    this.registry[category] = { ...existing, ...tokens };
    // Clear cache for this category
    this.clearCacheForCategory(category);
  }

  /**
   * Resolve a token reference to its final value.
   *
   * Cycles: a reference that is already being resolved higher up the stack
   * (e.g. `{c.a}` whose value is `"{c.a}"`, or `a -> b -> a`) is returned as
   * the original reference with `wasResolved: false` instead of recursing
   * forever. Results computed while a cycle was cut are not cached, so the
   * same token resolves normally when asked for outside the cycle.
   */
  resolve(reference: string, context: TokenResolutionContext = {}): ResolvedToken {
    const cacheKey = this.getCacheKey(reference, context);
    const cached = this.cache.get(cacheKey);

    if (cached) {
      return cached;
    }

    if (this.inFlight.has(cacheKey)) {
      this.cycleHits++;
      return { value: reference, wasResolved: false };
    }

    const hitsBefore = this.cycleHits;
    this.inFlight.add(cacheKey);
    let result: ResolvedToken;
    try {
      result = this.doResolve(reference, context);
    } finally {
      this.inFlight.delete(cacheKey);
    }

    if (this.cycleHits === hitsBefore) {
      this.cache.set(cacheKey, result);
    }

    return result;
  }

  /**
   * Resolve multiple token references
   */
  resolveMultiple(references: string[], context: TokenResolutionContext = {}): ResolvedToken[] {
    return references.map((ref) => this.resolve(ref, context));
  }

  /**
   * Check if a string contains token references
   */
  hasTokenReferences(value: string): boolean {
    return HAS_TOKEN_REFERENCE_PATTERN.test(value);
  }

  /**
   * Replace all token references in a string
   */
  replaceTokens(value: string, context: TokenResolutionContext = {}): ResolvedToken {
    if (!this.hasTokenReferences(value)) {
      return { value, wasResolved: false };
    }

    let wasResolved = false;

    // Single pass over every {category.token} reference. The callback form
    // inserts the value literally (no `$&`-style expansion) and replaces
    // every occurrence, not just the first.
    const resolved = value.replace(TOKEN_REFERENCE_PATTERN, (whole: string, tokenRef: string) => {
      const tokenResult = this.resolve(tokenRef, context);
      if (!tokenResult.wasResolved) {
        return whole;
      }
      wasResolved = true;
      return tokenResult.value;
    });

    return { value: resolved, wasResolved, tokenRef: wasResolved ? value : undefined };
  }

  /**
   * Clear the entire cache
   */
  clearCache(): void {
    this.cache.clear();
  }

  /**
   * Get all available tokens in a category
   */
  getTokens(category: string): Record<string, DesignToken> | undefined {
    return hasOwn(this.registry, category) ? this.registry[category] : undefined;
  }

  /**
   * Get all registered categories
   */
  getCategories(): string[] {
    return Object.keys(this.registry);
  }

  private doResolve(reference: string, context: TokenResolutionContext): ResolvedToken {
    // Handle direct token references like "color.primary"
    const parts = reference.split(".");

    if (parts.length < 2) {
      return { value: reference, wasResolved: false };
    }

    const [category, ...tokenPath] = parts;
    if (!hasOwn(this.registry, category)) {
      return { value: reference, wasResolved: false };
    }
    const categoryTokens: unknown = this.registry[category];

    if (!categoryTokens) {
      return { value: reference, wasResolved: false };
    }

    // Navigate through nested token structure using own properties only,
    // so references like {color.constructor} do not reach Object.prototype.
    let current: unknown = categoryTokens;
    for (const part of tokenPath) {
      if (current !== null && typeof current === "object" && hasOwn(current, part)) {
        current = (current as Record<string, unknown>)[part];
      } else {
        return { value: reference, wasResolved: false };
      }
    }

    if (!current) {
      return { value: reference, wasResolved: false };
    }

    // Handle string tokens
    if (typeof current === "string") {
      return this.resolveTokenValue(current, context, reference);
    }

    // Handle object tokens
    if (typeof current === "object" && hasOwn(current, "value")) {
      const tokenValue = (current as DesignToken & { value: unknown }).value;
      if (typeof tokenValue === "string") {
        return this.resolveTokenValue(tokenValue, context, reference);
      }
    }

    return { value: reference, wasResolved: false };
  }

  private resolveTokenValue(
    value: string,
    context: TokenResolutionContext,
    originalRef: string
  ): ResolvedToken {
    // Check if this value contains more token references
    if (this.hasTokenReferences(value)) {
      return this.replaceTokens(value, context);
    }

    // Apply contextual transformations
    let finalValue = value;

    // Handle accessibility preferences
    if (context.preferences) {
      finalValue = this.applyAccessibilityTransforms(finalValue, context.preferences);
    }

    return { value: finalValue, wasResolved: true, tokenRef: originalRef };
  }

  private applyAccessibilityTransforms(
    value: string,
    preferences: NonNullable<TokenResolutionContext["preferences"]>
  ): string {
    let result = value;

    // Handle reduced motion
    if (preferences.reducedMotion) {
      // Replace animation/transition classes with reduced motion alternatives
      for (const [pattern, replacement] of REDUCED_MOTION_RULES) {
        result = result.replace(pattern, replacement);
      }
    }

    // Handle high contrast
    if (preferences.highContrast) {
      // Enhance contrast for better visibility
      for (const [pattern, replacement] of HIGH_CONTRAST_RULES) {
        result = result.replace(pattern, replacement);
      }
    }

    return result.trim();
  }

  private getCacheKey(reference: string, context: TokenResolutionContext): string {
    // Only fields that affect resolution go into the key. Built by hand
    // instead of JSON.stringify on every resolve call.
    const prefs = context.preferences;
    const contextKey = [
      encodeKeyPart(context.theme?.id),
      encodeKeyPart(context.breakpoint),
      prefs === undefined ? "-" : "+",
      encodeKeyPart(prefs?.reducedMotion === undefined ? undefined : String(prefs.reducedMotion)),
      encodeKeyPart(prefs?.highContrast === undefined ? undefined : String(prefs.highContrast)),
      encodeKeyPart(prefs?.colorScheme)
    ].join("|");
    return `${reference}|${contextKey}`;
  }

  private clearCacheForCategory(category: string): void {
    for (const [key] of this.cache) {
      if (key.startsWith(`${category}.`)) {
        this.cache.delete(key);
      }
    }
  }
}

/**
 * Global token resolver instance
 */
export const globalTokenResolver = new TokenResolver();

/**
 * Register tokens globally
 */
export function registerTokens(category: string, tokens: Record<string, DesignToken>): void {
  globalTokenResolver.register(category, tokens);
}

/**
 * Resolve a token reference using the global resolver
 */
export function resolveToken(reference: string, context?: TokenResolutionContext): ResolvedToken {
  return globalTokenResolver.resolve(reference, context);
}
