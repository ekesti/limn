import { KIND_COUNT, KIND_NAMES } from "./token.js";

/** Indicates whether a Theme targets light or dark backgrounds. */
export type ColorScheme = "light" | "dark";

/** Bitmask of font style modifiers applied to a token kind. */
export const FontStyle = {
  None: 0,
  Bold: 1 << 0,
  Italic: 1 << 1,
  Underline: 1 << 2,
} as const;

export type FontStyle = number;

/** Semantic token keys accepted by `defineTheme` and `extendTheme`. */
export type ThemeTokenKey =
  | "kwd"
  | "type"
  | "const"
  | "num"
  | "str"
  | "esc"
  | "cmnt"
  | "func"
  | "var"
  | "prop"
  | "oper"
  | "punct"
  | "section"
  | "ins"
  | "del"
  | "err";

/** A token color string or an object combining color and font style flags. */
export interface TokenStyleSpec {
  readonly color?: string;
  readonly bold?: boolean;
  readonly italic?: boolean;
  readonly underline?: boolean;
}

/** Semantic token definitions keyed by short token name (e.g. `{ kwd: { color: "#ff00aa", bold: true } }`). */
export type TokenColorMap = Partial<
  Readonly<Record<ThemeTokenKey, string | TokenStyleSpec>>
>;

/** Color palette and per-token font styles for syntax highlighting. */
export interface Theme {
  readonly name: string;
  readonly scheme: ColorScheme;
  readonly bg: string;
  readonly fg: string;
  readonly numbers: string;
  readonly tokens: readonly string[];
  /** Optional 17-entry `FontStyle` bitmask array indexed by `TokenKind`. */
  readonly styles?: readonly number[];
}

/** Input accepted by `defineTheme`. */
export interface ThemeInput {
  readonly name: string;
  readonly scheme: ColorScheme;
  readonly bg: string;
  readonly fg: string;
  readonly numbers?: string;
  readonly tokens: TokenColorMap;
}

/** Partial overrides accepted by `extendTheme`. */
export interface ThemeOverrides {
  readonly name?: string;
  readonly scheme?: ColorScheme;
  readonly bg?: string;
  readonly fg?: string;
  readonly numbers?: string;
  readonly tokens?: TokenColorMap;
}

function applyStyleSpec(baseBits: number, spec: TokenStyleSpec): number {
  let bits = baseBits;
  if (spec.bold !== undefined) {
    bits = spec.bold ? bits | FontStyle.Bold : bits & ~FontStyle.Bold;
  }
  if (spec.italic !== undefined) {
    bits = spec.italic ? bits | FontStyle.Italic : bits & ~FontStyle.Italic;
  }
  if (spec.underline !== undefined) {
    bits = spec.underline
      ? bits | FontStyle.Underline
      : bits & ~FontStyle.Underline;
  }
  return bits;
}

/** Creates a custom `Theme` from semantic token keys instead of positional indices. */
export function defineTheme(input: ThemeInput): Theme {
  const tokens = new Array<string>(KIND_COUNT).fill("");
  const styles = new Array<number>(KIND_COUNT).fill(0);
  let hasStyles = false;
  for (let k = 1; k < KIND_COUNT; k++) {
    const key = KIND_NAMES[k] as ThemeTokenKey;
    const entry = input.tokens[key];
    if (entry === undefined) continue;
    if (typeof entry === "string") {
      tokens[k] = entry;
    } else {
      if (entry.color !== undefined) tokens[k] = entry.color;
      const bits = applyStyleSpec(0, entry);
      if (bits !== 0) {
        styles[k] = bits;
        hasStyles = true;
      }
    }
  }
  return hasStyles
    ? {
        name: input.name,
        scheme: input.scheme,
        bg: input.bg,
        fg: input.fg,
        numbers: input.numbers ?? "",
        tokens,
        styles,
      }
    : {
        name: input.name,
        scheme: input.scheme,
        bg: input.bg,
        fg: input.fg,
        numbers: input.numbers ?? "",
        tokens,
      };
}

/** Derives a new `Theme` by overriding selected metadata, token colors, or styles on `base`. */
export function extendTheme(base: Theme, overrides: ThemeOverrides): Theme {
  const tokens = [...base.tokens];
  while (tokens.length < KIND_COUNT) tokens.push("");
  const styles = base.styles
    ? [...base.styles]
    : new Array<number>(KIND_COUNT).fill(0);
  while (styles.length < KIND_COUNT) styles.push(0);

  if (overrides.tokens !== undefined) {
    for (let k = 1; k < KIND_COUNT; k++) {
      const key = KIND_NAMES[k] as ThemeTokenKey;
      const entry = overrides.tokens[key];
      if (entry === undefined) continue;
      if (typeof entry === "string") {
        tokens[k] = entry;
      } else {
        if (entry.color !== undefined) tokens[k] = entry.color;
        styles[k] = applyStyleSpec(styles[k]!, entry);
      }
    }
  }

  const hasStyles = styles.some((b) => b !== 0);
  return hasStyles
    ? {
        name: overrides.name ?? base.name,
        scheme: overrides.scheme ?? base.scheme,
        bg: overrides.bg ?? base.bg,
        fg: overrides.fg ?? base.fg,
        numbers: overrides.numbers ?? base.numbers,
        tokens,
        styles,
      }
    : {
        name: overrides.name ?? base.name,
        scheme: overrides.scheme ?? base.scheme,
        bg: overrides.bg ?? base.bg,
        fg: overrides.fg ?? base.fg,
        numbers: overrides.numbers ?? base.numbers,
        tokens,
      };
}

export * from "./generated/themes.js";
