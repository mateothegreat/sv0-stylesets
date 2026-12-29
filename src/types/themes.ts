import type { ClassValue } from "clsx";
import type { AccessibilityConfig } from "./accessibility";
import type { TokenRegistry, TokenResolutionContext } from "./tokens";

/**
 * Theme configuration supporting tokens and accessibility
 */
export type ThemeConfig = {
  /** Theme identifier */
  id: string;
  /** Theme display name */
  name: string;
  /** Design tokens for this theme */
  tokens?: TokenRegistry;
  /** Accessibility configuration */
  accessibility?: AccessibilityConfig;
  /** Base CSS classes for the theme */
  base?: ClassValue;
  /** Whether this theme supports dark mode */
  darkMode?: boolean;
  /** CSS variables to set when theme is active */
  cssVariables?: Record<string, string>;
};

/**
 * Structural view of a ThemeManager: every public method of the `ThemeManager` class. Declared here
 * (not imported from `../themes`) so `types/` never depends on the runtime module that depends on
 * it. The `ThemeManager` class satisfies this interface structurally.
 */
export interface ThemeManagerLike {
  /** Register a theme under its `id`. */
  registerTheme(theme: ThemeConfig): void;
  /** Look up a registered theme by id. */
  getTheme(id: string): ThemeConfig | undefined;
  /** All registered themes. */
  getAllThemes(): ThemeConfig[];
  /** Activate a theme by id; `undefined` clears the active theme. */
  setActiveTheme(themeId?: string): boolean;
  /** Currently active theme, if any. */
  getActiveTheme(): ThemeConfig | undefined;
  /** Update user preferences used for token resolution. */
  setPreferences(preferences: NonNullable<TokenResolutionContext["preferences"]>): void;
  /** Current token resolution context. */
  getContext(): TokenResolutionContext;
  /** Resolve a token reference against the active theme and context. */
  resolveToken(reference: string): string;
  /** Theme-aware resolver helpers. */
  createResolver(): {
    resolve: (reference: string) => string;
    hasTokens: (value: string) => boolean;
    replaceTokens: (value: string) => string;
  };
  /** Compose several registered themes into a new registered theme. */
  composeAndRegister(newId: string, newName: string, ...themeIds: string[]): ThemeConfig | null;
}

/**
 * Extract theme IDs from a themes configuration object
 * @example
 * ```typescript
 * const themes = { light: {...}, dark: {...} } as const;
 * type ThemeIds = ExtractThemeIds<typeof themes>; // 'light' | 'dark'
 * ```
 */
export type ExtractThemeIds<T extends Record<string, unknown>> = keyof T & string;

/**
 * Extract theme IDs from a ThemeManager instance
 * This requires the themes to be passed as a const array with explicit theme configs
 * @example
 * ```typescript
 * const themeConfigs = [
 *   { id: 'light', name: 'Light' },
 *   { id: 'dark', name: 'Dark' }
 * ] as const;
 * type ThemeIds = ExtractThemeIdsFromArray<typeof themeConfigs>; // 'light' | 'dark'
 * ```
 */
export type ExtractThemeIdsFromArray<T extends ReadonlyArray<ThemeConfig>> = T[number]["id"];
