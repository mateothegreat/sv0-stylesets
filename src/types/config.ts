import type { ClassValue } from "clsx";
import type { AccessibilityConfig } from "./accessibility";
import type { ThemeManagerLike } from "./themes";
import type { TokenRegistry } from "./tokens";
import type { VariantSelection } from "./variants";

/**
 * Config options shared by a StyleSet and its theme overrides. Excludes `themes`, so the
 * override type below cannot nest themes.
 */
type StylerOptions<V, R> = {
  /** Base classes */
  base?: ClassValue;
  /** Component variants */
  variants?: V;
  /** Compound variants */
  compoundVariants?: (V extends Record<string, unknown>
    ? Partial<VariantSelection<V>> & { class: ClassValue }
    : never)[];
  /** Default variant selections */
  defaultVariants?: VariantSelection<V>;
  /** Static class recipes */
  recipes?: R;
  /** Design tokens to use */
  tokens?: TokenRegistry;
  /** Accessibility enhancements */
  accessibility?: AccessibilityConfig;
  /**
   * Optional ThemeManager instance to share across multiple StyleSets. When provided, this StyleSet
   * will use the provided ThemeManager instead of creating its own. This allows for centralized
   * theme management and avoids theme duplication.
   *
   * @example
   *
   * ```typescript
   * // Create global ThemeManager once
   * const globalThemeManager = new ThemeManager([lightTheme, darkTheme]);
   *
   * // Share across multiple StyleSets
   * const button = createStyleSet({
   *   variants: { ... },
   *   themeManager: globalThemeManager
   * });
   *
   * const card = createStyleSet({
   *   variants: { ... },
   *   themeManager: globalThemeManager
   * });
   * ```
   */
  themeManager?: ThemeManagerLike;
};

/**
 * Partial config applied on top of the base config for one theme.
 */
export type ThemeOverride<V, R> = Partial<StylerOptions<V, R>>;

/**
 * Theme overrides keyed by theme id. This is the single declaration of a StyleSet's `themes`
 * option: `EnhancedStylerConfig` and `createStyleSet` both take it from here.
 */
export type ThemeOverrides<V, R> = Record<string, ThemeOverride<V, R>>;

/**
 * Recipe accessors added to a StyleSet instance, one per known recipe key. A wide recipe type
 * (`Record<string, …>`, or no recipes at all) has no known keys, so it adds no accessors.
 *
 * @typeParam R - Recipe map type (`recipes` config).
 * @typeParam Selector - Type of each accessor, e.g. `RecipeSelector`.
 */
export type RecipeAccessors<R, Selector> = R extends Record<string, ClassValue>
  ? string extends keyof R
    ? {}
    : Record<keyof R, Selector>
  : {};

/**
 * Enhanced styler configuration with theme support
 *
 * @typeParam T - Theme overrides map. Defaults to `ThemeOverrides<V, R>`. `createStyleSet` infers
 * it from the `themes` object, so the theme ids become the StyleSet's `theme` prop type.
 */
export type EnhancedStylerConfig<V, R, T extends ThemeOverrides<V, R> = ThemeOverrides<V, R>> =
  StylerOptions<V, R> & {
    /** Theme-specific overrides, keyed by theme id */
    themes?: T;
  };
