export type EscapeFeature = "hex2" | "u4" | "u8" | "uBrace" | "oct3";

/** Declarative string/character escape specification shared by `string()`, `interpString()`, and `p.escape()`. */
export type EscapeSpec =
  | { readonly k: "none" }
  | { readonly k: "doubled" }
  | { readonly k: "skip" }
  | { readonly k: "backslash"; readonly features: readonly EscapeFeature[] };

export type BackslashEscapeSpec = Extract<EscapeSpec, { readonly k: "backslash" }>;

/** Orthogonal string escape constructors (`esc.none`, `esc.doubled`, `esc.skip`, `esc.backslash(...)`). */
export const esc = {
  none: { k: "none" } as const satisfies EscapeSpec,
  doubled: { k: "doubled" } as const satisfies EscapeSpec,
  skip: { k: "skip" } as const satisfies EscapeSpec,
  backslash: (...features: readonly EscapeFeature[]): BackslashEscapeSpec => ({
    k: "backslash",
    features,
  }),
} as const;
