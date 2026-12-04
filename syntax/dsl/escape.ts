import { VMEscFlag } from "../../tools/compiler/ir.ts";

export type EscapeFeature = "hex2" | "u4" | "u8" | "uBrace" | "oct3";

const ESC_FEATURE_BIT: Readonly<Record<EscapeFeature, number>> = {
  hex2: VMEscFlag.Hex2,
  u4: VMEscFlag.U4,
  u8: VMEscFlag.U8,
  uBrace: VMEscFlag.UBrace,
  oct3: VMEscFlag.Oct3,
};

/** Declarative string/character escape specification shared by `string()`, `interpString()`, and `p.escape()`. */
export type EscapeSpec =
  | { readonly k: "none" }
  | { readonly k: "doubled" }
  | { readonly k: "skip" }
  | { readonly k: "backslash"; readonly flags: number };

export type BackslashEscapeSpec = Extract<EscapeSpec, { readonly k: "backslash" }>;

/** Orthogonal string escape constructors (`esc.none`, `esc.doubled`, `esc.skip`, `esc.backslash(...)`). */
export const esc = {
  none: { k: "none" } as const satisfies EscapeSpec,
  doubled: { k: "doubled" } as const satisfies EscapeSpec,
  skip: { k: "skip" } as const satisfies EscapeSpec,
  backslash: (...features: readonly EscapeFeature[]): BackslashEscapeSpec => {
    let flags = 0;
    for (const f of features) flags |= ESC_FEATURE_BIT[f];
    return { k: "backslash", flags };
  },
} as const;
