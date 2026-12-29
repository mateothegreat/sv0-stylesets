import type { ClassValue } from "clsx";
import { clsx } from "clsx";
import { twMerge } from "tailwind-merge";
import type { TokenResolver } from "./tokens";
import type { AccessibilityConfig, TokenResolutionContext } from "./types";

/** Compiled rewrite table: exact class name -> replacement class string. */
type ClassRewriteTable = ReadonlyMap<string, string>;

/**
 * Compiled rewrite tables keyed by the source config object. Built once per
 * object instead of on every `enhance()` call. Replacing the object (via
 * `updateConfig`) yields a new table automatically; mutating the same object
 * in place is not picked up.
 */
const rewriteTableCache = new WeakMap<object, ClassRewriteTable>();

/**
 * Interactive base class names, matched as whole hyphen-separated segments
 * (`btn-primary` and `input-group` match; `unlink` does not).
 *
 * `select` is deliberately NOT a segment keyword: Tailwind's `select-none`,
 * `select-text`, `select-all` control text selection and are not interactive.
 * It is matched only as the whole base token `select` (see INTERACTIVE_CLASSES).
 */
const INTERACTIVE_SEGMENTS: ReadonlySet<string> = new Set([
  "button",
  "btn",
  "link",
  "input",
  "textarea",
  "checkbox",
  "radio",
  "switch",
  "toggle",
  "clickable"
]);

/**
 * Interactive utility classes matched as exact base tokens. `select` matches
 * only the bare token; `select-x` (including `select-none`) does not.
 */
const INTERACTIVE_CLASSES: ReadonlySet<string> = new Set(["cursor-pointer", "select"]);

/** Variant segments that mark a class as hover/active-state styling. */
const INTERACTIVE_VARIANT_PATTERN = /(^|-)(hover|active)$/;

/** Non-whitespace runs, used to visit each class token. */
const CLASS_TOKEN_PATTERN = /\S+/g;

/** Whitespace separators between class tokens. */
const WHITESPACE_PATTERN = /\s+/;

/** Build (or fetch cached) exact-match rewrite table for a config map. */
function getRewriteTable(source: Record<string, ClassValue>): ClassRewriteTable {
  const cached = rewriteTableCache.get(source);
  if (cached) {
    return cached;
  }

  const table = new Map<string, string>();
  for (const [original, replacement] of Object.entries(source)) {
    table.set(original, twMerge(clsx(replacement)));
  }
  rewriteTableCache.set(source, table);
  return table;
}

/**
 * Rewrite whole class tokens in one pass. A token matches when its base name
 * (after the last variant `:`) equals a key exactly, so `hover:animate-spin`
 * becomes `hover:animate-none` and `unanimate-spin` is left alone. Whitespace
 * between tokens is preserved.
 *
 * The original variant prefix (e.g. `hover:` or `dark:hover:`) is applied to
 * EVERY class in a multi-class replacement, so `hover:text-gray-400` with
 * `"text-gray-900 dark:text-white"` becomes `hover:text-gray-900 hover:dark:text-white`.
 * Empty pieces from the replacement are dropped.
 */
function rewriteClassTokens(classes: string, table: ClassRewriteTable): string {
  return classes.replace(CLASS_TOKEN_PATTERN, (token) => {
    const colon = token.lastIndexOf(":");
    const base = colon === -1 ? token : token.slice(colon + 1);
    const replacement = table.get(base);
    if (replacement === undefined) {
      return token;
    }
    const prefix = colon === -1 ? "" : token.slice(0, colon + 1);
    return replacement
      .split(WHITESPACE_PATTERN)
      .filter((part) => part !== "")
      .map((part) => prefix + part)
      .join(" ");
  });
}

/** True when a single class token is interactive. */
function isInteractiveToken(token: string): boolean {
  const segments = token.split(":");
  const base = segments[segments.length - 1] ?? "";

  if (segments.slice(0, -1).some((variant) => INTERACTIVE_VARIANT_PATTERN.test(variant))) {
    return true;
  }
  if (INTERACTIVE_CLASSES.has(base)) {
    return true;
  }
  return base.split("-").some((segment) => INTERACTIVE_SEGMENTS.has(segment));
}

/**
 * Accessibility enhancement utilities
 */
export class AccessibilityManager {
  private config: AccessibilityConfig;
  private preferences: NonNullable<TokenResolutionContext["preferences"]> = {};
  private tokenResolver?: TokenResolver | undefined;
  private context?: TokenResolutionContext;

  constructor(config: AccessibilityConfig = {}, tokenResolver?: TokenResolver) {
    this.config = config;
    this.tokenResolver = tokenResolver;

    // Auto-detect user preferences if in browser
    if (typeof window !== "undefined") {
      this.detectUserPreferences();
    }
  }

  /**
   * Update accessibility configuration
   */
  updateConfig(config: Partial<AccessibilityConfig>): void {
    this.config = { ...this.config, ...config };
  }

  /**
   * Set user preferences manually
   */
  setPreferences(preferences: Partial<NonNullable<TokenResolutionContext["preferences"]>>): void {
    this.preferences = { ...this.preferences, ...preferences };
  }

  /**
   * Set token resolution context
   */
  setContext(context: TokenResolutionContext): void {
    this.context = context;
  }

  /**
   * Get current user preferences
   */
  getPreferences(): NonNullable<TokenResolutionContext["preferences"]> {
    return this.preferences;
  }

  /**
   * Apply accessibility enhancements to classes
   */
  enhance(classes: ClassValue): string {
    let enhanced = twMerge(clsx(classes));

    // Apply focus ring enhancements
    enhanced = this.applyFocusRing(enhanced);

    // Apply reduced motion handling
    enhanced = this.applyReducedMotion(enhanced);

    // Apply high contrast adjustments
    enhanced = this.applyHighContrast(enhanced);

    return enhanced;
  }

  /**
   * Create focus ring classes for interactive elements
   */
  createFocusRing(variant?: string): string {
    if (!this.config.focusRing) {
      return "";
    }

    const { default: defaultRing, variants } = this.config.focusRing;

    let ringClasses: string;
    // Own-property check: a variant like "constructor" must not hit Object.prototype.
    if (variant && variants && Object.hasOwn(variants, variant)) {
      ringClasses = twMerge(clsx(variants[variant]));
    } else {
      ringClasses = twMerge(clsx(defaultRing)) || "";
    }

    // Resolve tokens if tokenResolver and context are available
    if (this.tokenResolver && this.context && ringClasses) {
      const resolved = this.tokenResolver.replaceTokens(ringClasses, this.context);
      ringClasses = resolved.value;
    }

    return twMerge(clsx(ringClasses));
  }

  /**
   * Create screen reader only classes
   */
  createScreenReaderOnly(): string {
    return this.config.screenReader?.srOnly
      ? twMerge(clsx(this.config.screenReader.srOnly))
      : "sr-only";
  }

  /**
   * Create focus-visible only classes
   */
  createFocusVisible(classes: ClassValue): string {
    const baseClasses = twMerge(clsx(classes));
    const focusVisible = this.config.screenReader?.focusVisible
      ? twMerge(clsx(this.config.screenReader.focusVisible))
      : "focus-visible:not-sr-only";

    return `${this.createScreenReaderOnly()} ${focusVisible} ${baseClasses}`;
  }

  /**
   * Check if reduced motion is preferred
   */
  prefersReducedMotion(): boolean {
    return this.preferences.reducedMotion ?? false;
  }

  /**
   * Check if high contrast is preferred
   */
  prefersHighContrast(): boolean {
    return this.preferences.highContrast ?? false;
  }

  private detectUserPreferences(): void {
    // Detect reduced motion preference
    if (window.matchMedia) {
      const reducedMotionQuery = window.matchMedia("(prefers-reduced-motion: reduce)");
      this.preferences.reducedMotion = reducedMotionQuery.matches;

      reducedMotionQuery.addEventListener("change", (e) => {
        this.preferences.reducedMotion = e.matches;
      });

      // Detect high contrast preference
      const highContrastQuery = window.matchMedia("(prefers-contrast: high)");
      this.preferences.highContrast = highContrastQuery.matches;

      highContrastQuery.addEventListener("change", (e) => {
        this.preferences.highContrast = e.matches;
      });

      // Detect color scheme preference
      const darkSchemeQuery = window.matchMedia("(prefers-color-scheme: dark)");
      this.preferences.colorScheme = darkSchemeQuery.matches ? "dark" : "light";

      darkSchemeQuery.addEventListener("change", (e) => {
        this.preferences.colorScheme = e.matches ? "dark" : "light";
      });
    }
  }

  private applyFocusRing(classes: string): string {
    if (!this.config.focusRing?.auto) {
      return classes;
    }

    // Add focus ring to interactive elements if not already present
    const hasFocus = /focus:/.test(classes);
    if (!hasFocus && this.isInteractiveClass(classes)) {
      const focusRing = this.createFocusRing();
      return twMerge(clsx(classes, focusRing));
    }

    return classes;
  }

  private applyReducedMotion(classes: string): string {
    if (!this.preferences.reducedMotion || !this.config.reducedMotion?.auto) {
      return classes;
    }

    // Replace animation classes with reduced motion alternatives
    const table = getRewriteTable(this.config.reducedMotion.replace);
    return rewriteClassTokens(classes, table);
  }

  private applyHighContrast(classes: string): string {
    if (!this.preferences.highContrast || !this.config.highContrast?.auto) {
      return classes;
    }

    // Apply high contrast color mappings
    const table = getRewriteTable(this.config.highContrast.colorMap);
    return rewriteClassTokens(classes, table);
  }

  private isInteractiveClass(classes: string): boolean {
    return classes
      .split(WHITESPACE_PATTERN)
      .some((token) => token !== "" && isInteractiveToken(token));
  }
}

/**
 * Focus ring presets for common UI patterns
 */
export const focusRingPresets = {
  default: "focus:ring-2 focus:ring-blue-500 focus:ring-offset-2",
  tight: "focus:ring-1 focus:ring-blue-500 focus:ring-offset-1",
  loose: "focus:ring-4 focus:ring-blue-500 focus:ring-offset-4",
  primary: "focus:ring-2 focus:ring-blue-500 focus:ring-offset-2",
  secondary: "focus:ring-2 focus:ring-gray-500 focus:ring-offset-2",
  success: "focus:ring-2 focus:ring-green-500 focus:ring-offset-2",
  warning: "focus:ring-2 focus:ring-yellow-500 focus:ring-offset-2",
  error: "focus:ring-2 focus:ring-red-500 focus:ring-offset-2",
  dark: "focus:ring-2 focus:ring-blue-400 focus:ring-offset-2 focus:ring-offset-gray-900",
  light: "focus:ring-2 focus:ring-blue-600 focus:ring-offset-2 focus:ring-offset-white"
};

/**
 * Reduced motion presets
 */
export const reducedMotionPresets = {
  animations: {
    "animate-spin": "animate-none",
    "animate-ping": "animate-none",
    "animate-pulse": "animate-none",
    "animate-bounce": "animate-none"
  },
  transitions: {
    "transition-all": "transition-none",
    "transition-colors": "transition-none",
    "transition-opacity": "transition-none",
    "transition-transform": "transition-none"
  },
  durations: {
    "duration-75": "duration-0",
    "duration-100": "duration-0",
    "duration-150": "duration-0",
    "duration-200": "duration-0",
    "duration-300": "duration-0",
    "duration-500": "duration-0",
    "duration-700": "duration-0",
    "duration-1000": "duration-0"
  }
};

/**
 * High contrast color mappings
 */
export const highContrastPresets = {
  text: {
    "text-gray-400": "text-gray-900 dark:text-white",
    "text-gray-500": "text-gray-900 dark:text-white",
    "text-gray-600": "text-gray-900 dark:text-white"
  },
  backgrounds: {
    "bg-gray-50": "bg-white dark:bg-black",
    "bg-gray-100": "bg-white dark:bg-black",
    "bg-gray-200": "bg-gray-100 dark:bg-gray-900"
  },
  borders: {
    "border-gray-200": "border-gray-400 dark:border-gray-600",
    "border-gray-300": "border-gray-500 dark:border-gray-500"
  }
};

/**
 * Create a complete accessibility configuration
 */
export function createAccessibilityConfig(options: {
  focusRing?: keyof typeof focusRingPresets | ClassValue;
  reducedMotion?: boolean;
  highContrast?: boolean;
}): AccessibilityConfig {
  const { focusRing = "default", reducedMotion = true, highContrast = true } = options;

  return {
    focusRing: {
      // Own-property check so names like "constructor" are treated as raw classes.
      default:
        typeof focusRing === "string" && Object.hasOwn(focusRingPresets, focusRing)
          ? focusRingPresets[focusRing as keyof typeof focusRingPresets]
          : (focusRing as ClassValue),
      auto: true,
      variants: focusRingPresets
    },
    ...(reducedMotion && {
      reducedMotion: {
        replace: {
          ...reducedMotionPresets.animations,
          ...reducedMotionPresets.transitions,
          ...reducedMotionPresets.durations
        },
        auto: true
      }
    }),
    ...(highContrast && {
      highContrast: {
        colorMap: {
          ...highContrastPresets.text,
          ...highContrastPresets.backgrounds,
          ...highContrastPresets.borders
        },
        auto: true
      }
    }),
    screenReader: {
      srOnly: "sr-only",
      focusVisible:
        "focus-visible:not-sr-only focus-visible:absolute focus-visible:left-1 focus-visible:top-1"
    }
  };
}

/**
 * Global accessibility manager
 */
export const globalAccessibilityManager = new AccessibilityManager(
  createAccessibilityConfig({ focusRing: "default" })
);
