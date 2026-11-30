/** Indicates whether a Theme targets light or dark backgrounds. */
export type ColorScheme = "light" | "dark";

/** Color palette for syntax highlighting. */
export interface Theme {
  readonly name: string;
  readonly scheme: ColorScheme;
  readonly bg: string;
  readonly fg: string;
  readonly numbers: string;
  readonly tokens: readonly string[];
}

export * from "./generated/themes.js";
