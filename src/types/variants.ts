import type { ClassValue } from "clsx";

/**
 * Variant definition - can be either an object with named options or a single string value
 */
export type VariantDefinition = Record<string | number, ClassValue> | ClassValue;

/**
 * Recursive nested variant definition
 * A variant can be:
 * - A leaf variant: Record<string, ClassValue> or ClassValue
 * - A nested variant: Record<string, NestedVariantDefinition>
 */
export type NestedVariantDefinition =
  | ClassValue
  | Record<string | number, ClassValue>
  // An index signature, not `Record`, so that the alias may refer to itself.
  | { [key: string]: NestedVariantDefinition };

/* -------------------------------------------------------------------------------------------------
 * Shared internal helpers. Every variant type below classifies a group through `VariantKind`, so
 * the nested/leaf rule lives in one place.
 * ----------------------------------------------------------------------------------------------- */

/**
 * Map the literal keys `"true"` / `"false"` to `boolean`, leave every other key unchanged.
 */
type NormalizeBoolean<T> = T extends "true" | "false" ? boolean : T;

/**
 * True when `T` is an object value that can be a group member (a plain object, not an array).
 */
type IsGroupValue<T> = T extends readonly unknown[] ? false : T extends Record<string, unknown> ? true : false;

/**
 * True when every value of the (non-empty) record `T` is a group.
 */
type AllValuesAreGroups<T> = false extends { [K in keyof T]-?: IsGroupValue<T[K]> }[keyof T]
  ? false
  : true;

/**
 * Nested-variant rule, shared with the runtime `isNestedVariant` in `stylesets.ts`:
 * - an empty object is NOT nested
 * - an object is nested only when ALL of its values are groups (objects), none are ClassValue leaves
 */
type IsNestedVariant<T> = T extends Record<string, unknown>
  ? [keyof T] extends [never]
    ? false
    : AllValuesAreGroups<T>
  : false;

/**
 * True for the `any` type. `any` still reaches these helpers when a StyleSet is typed as
 * `EnhancedStylerConfig<any, any>`, so each helper maps it to a broad type instead of a guess.
 */
type IsAny<X> = 0 extends 1 & X ? true : false;

/**
 * Discriminant for a variant value:
 * - `"flag"`: ClassValue leaf (string, array, boolean, ...): truthy switch
 * - `"options"`: object of named options (leaf dictionary)
 * - `"nested"`: object of variant groups
 * - `"any"`: `any`, classified by nothing
 * - `"invalid"`: not a variant value
 */
type VariantKind<X> = IsAny<X> extends true
  ? "any"
  : [X] extends [readonly unknown[] | string | number | boolean | null | undefined]
    ? "flag"
    : [X] extends [Record<string, unknown>]
      ? IsNestedVariant<X> extends true
        ? "nested"
        : "options"
      : "invalid";

/* -------------------------------------------------------------------------------------------------
 * Public variant types
 * ----------------------------------------------------------------------------------------------- */

/**
 * Selection value for a single variant group (used by `VariantSelection`).
 */
type SelectionOf<X> = VariantKind<X> extends "nested"
  ? VariantSelection<X>
  : VariantKind<X> extends "options"
    ? NormalizeBoolean<keyof X> | null
    : VariantKind<X> extends "flag"
      ? boolean | null
      : VariantKind<X> extends "any"
        ? boolean | PropertyKey | null
        : never;

/**
 * Variant selection type helper. Supports both object-style variants (with named options) and
 * string-style variants (truthy flags), as well as nested variants.
 */
export type VariantSelection<V> = V extends Record<string, unknown>
  ? { [K in keyof V]?: SelectionOf<V[K]> }
  : never;

/**
 * Selection value for a single variant group (used by `VariantSelectionObject`).
 */
type SelectionObjectOf<X> = VariantKind<X> extends "nested"
  ? VariantSelectionObject<X>
  : VariantKind<X> extends "options"
    ? NormalizeBoolean<keyof X>
    : VariantKind<X> extends "flag"
      ? boolean
      : VariantKind<X> extends "any"
        ? boolean | PropertyKey
        : never;

/**
 * Helper type to create variant selection objects that allow selecting specific values
 *
 * @example
 * ```typescript
 * // For nested variants:
 * const obj: VariantSelectionObject<{ heading: { colors: {...}, spacing: {...} } }> = {
 *   heading: { colors: "muted" }
 * }
 * ```
 */
export type VariantSelectionObject<V> = V extends Record<string, unknown>
  ? { [K in keyof V]?: SelectionObjectOf<V[K]> }
  : never;

/**
 * Callable selector for a single variant group (used by `VariantSelector`).
 */
type SelectorOf<T> = VariantKind<T> extends "nested"
  ? { [K in keyof T]: SelectorOf<T[K]> }
  : VariantKind<T> extends "options"
    ? (value: NormalizeBoolean<keyof T>) => string
    : VariantKind<T> extends "flag"
      ? (value?: boolean) => string
      : VariantKind<T> extends "any"
        ? (value?: boolean | PropertyKey) => string
        : never;

/**
 * Convert a variant definition to a selector function signature
 *
 * For object-style variants (with named options): { primary: '...', secondary: '...' } => (value:
 * 'primary' | 'secondary') => string
 *
 * For string-style variants (truthy flags): 'ring-2 ring-blue-500' => (value?: boolean) => string
 *
 * For nested variants: { colors: {...}, spacing: {...} } => { colors: VariantSelector<...>, spacing: VariantSelector<...> }
 */
export type VariantSelector<T> = T extends unknown ? SelectorOf<T> : never;

/**
 * Map all variants to selector functions
 *
 * @example
 *
 * ```typescript
 * const button = createStyleSet({
 *   variants: {
 *     intent: { primary: '...', secondary: '...' },
 *     size: { sm: '...', md: '...', lg: '...' },
 *     focus: 'ring-2 ring-blue-500'
 *   }
 * });
 *
 * // button.variants.intent('primary') => '...'
 * // button.variants.size('md') => '...'
 * // button.variants.focus(true) => 'ring-2 ring-blue-500'
 * // button.variants.focus(false) => ''
 *
 * // String selectors:
 * // button.variants.select('intent.primary', 'size.md', 'focus') => combined classes
 *
 * // Object selectors:
 * // button.variants.select({ intent: 'primary', size: 'md' }) => combined classes
 *
 * // Mixed selectors:
 * // button.variants.select({ intent: 'primary' }, 'size.md', 'focus') => combined classes
 * ```
 */
export type VariantSelectors<V> = V extends Record<string, unknown>
  ? {
      [K in keyof V]: VariantSelector<V[K]>;
    } & {
      select: (...selectors: (string | VariantSelectionObject<V>)[]) => string;
    }
  : {};

/**
 * Value type for a single variant group (used by `VariantProps`).
 */
type VariantValueOf<X> = VariantKind<X> extends "flag"
  ? boolean | null | undefined
  : VariantKind<X> extends "nested"
    ? { [K in keyof X]?: VariantValueOf<X[K]> }
    : VariantKind<X> extends "options"
      ? NormalizeBoolean<keyof X> | null | undefined
      : VariantKind<X> extends "any"
        ? boolean | PropertyKey | null | undefined
        : never;

/**
 * Extract variant props from styler config or instance
 *
 * @example
 *
 * ```typescript
 * const button = createStyleSet({
 *   variants: {
 *     intent: { primary: '...', secondary: '...' },
 *     size: { sm: '...', md: '...', lg: '...' },
 *     focus: 'ring-2 ring-blue-500' // String variant (truthy flag)
 *   }
 * });
 *
 * // Extract from config
 * type ButtonConfig = typeof button;
 * type ButtonVariants = VariantProps<ButtonConfig>;
 * // Result: {
 * //   intent?: 'primary' | 'secondary' | null;
 * //   size?: 'sm' | 'md' | 'lg' | null;
 * //   focus?: boolean | null;
 * // }
 *
 * // Or extract directly from instance
 * type ButtonVariants = VariantProps<typeof button>;
 * ```
 */
export type VariantProps<T> = T extends (props?: infer P, ...rest: never[]) => string
  ? Omit<P, "class" | "className" | "theme" | "accessibility">
  : T extends { variants?: infer V }
    ? V extends Record<string, unknown>
      ? { [K in keyof V]?: VariantValueOf<V[K]> }
      : {}
    : never;

/**
 * Variant config of a StyleSet type, read from the type-only `__variants` phantom. Config types
 * such as `typeof button` have no runtime `variants` object of this shape, so the phantom is the
 * only source.
 */
type VariantsOf<T> = T extends { __variants?: infer V } ? V : never;

/** Option names of one variant group: the keys of an object group, never for a flag. */
type OptionKeysOf<G> = G extends Record<string, unknown> ? keyof G : never;

/**
 * Infer variant keys from a StyleSet config
 *
 * @example
 *
 * ```typescript
 * const button = createStyleSet({
 *   variants: {
 *     intent: { primary: '...', secondary: '...' },
 *     size: { sm: '...', md: '...', lg: '...' },
 *   }
 * });
 *
 * type IntentVariant = InferVariantKeys<typeof button, 'intent'>;
 * // Result: 'primary' | 'secondary'
 * ```
 */
export type InferVariantKeys<T, K extends string> = K extends keyof VariantsOf<T>
  ? OptionKeysOf<VariantsOf<T>[K]>
  : never;

/**
 * Infer all variant names from a StyleSet config
 *
 * @example
 *
 * ```typescript
 * const button = createStyleSet({
 *   variants: {
 *     intent: { primary: '...', secondary: '...' },
 *     size: { sm: '...', md: '...', lg: '...' },
 *   }
 * });
 *
 * type VariantNames = InferVariantNames<typeof button>;
 * // Result: 'intent' | 'size'
 * ```
 */
export type InferVariantNames<T> = VariantsOf<T> extends infer V
  ? V extends Record<string, unknown>
    ? keyof V
    : never
  : never;

/**
 * Infer recipe names from a StyleSet config
 *
 * @example
 *
 * ```typescript
 * const layout = createStyleSet({
 *   recipes: {
 *     container: '...',
 *     card: '...',
 *     title: '...',
 *   }
 * });
 *
 * type RecipeNames = InferRecipeNames<typeof layout>;
 * // Result: 'container' | 'card' | 'title'
 * ```
 */
export type InferRecipeNames<T> = T extends { __recipes?: infer R }
  ? R extends Record<string, ClassValue>
    ? keyof R
    : never
  : never;

/**
 * Helper type to extract only the variant props from a full props type
 *
 * @example
 *
 * ```typescript
 * type Props = { label?: string; spacing?: "sm" | "lg"; class?: string };
 * type OnlyVariants = ExtractVariantProps<Props, typeof groupStyleSet>;
 * // Result: { spacing?: "sm" | "lg" | null }
 * ```
 */
export type ExtractVariantProps<TProps, TStyleSet> = Pick<
  TProps,
  Extract<keyof TProps, keyof VariantProps<TStyleSet>>
>;

/**
 * Helper type to extract non-variant props from a full props type
 *
 * @example
 *
 * ```typescript
 * type Props = { label?: string; spacing?: "sm" | "lg"; class?: string };
 * type NonVariants = ExtractNonVariantProps<Props, typeof groupStyleSet>;
 * // Result: { label?: string; class?: string }
 * ```
 */
export type ExtractNonVariantProps<TProps, TStyleSet> = Omit<TProps, keyof VariantProps<TStyleSet>>;
