import {
  codeLang,
  cs,
  esc,
  p,
  sigilIdent,
  strSpec,
} from "../dsl/index.ts";

export default codeLang({
  name: "wit",
  group: "data",
  extensions: ["wit"],
  dotLeadingNumber: false,
  rules: [
    sigilIdent("@", { cont: cs.hyphenIdent, emit: "kwd" }),
    sigilIdent("%", { cont: cs.hyphenIdent, emit: "var" }),
  ],
  words: {
    keywords:
      "as borrow constructor enum export flags from func future import include interface list option own package record resource result static stream tuple type use variant with world",
    types: "bool char f32 f64 s8 s16 s32 s64 string u8 u16 u32 u64",
    cont: cs.hyphenIdent,
    typeAfter: "record variant enum flags resource interface world",
    typeAliasAfter: "type",
    typeAfterArrow: "spaced",
    typeParams: "<>",
    checks: [
      {
        when: "onFallback",
        match: p.seq(":", p.char(cs.ws)),
        emit: "prop",
        noSpace: true,
      },
    ],
  },
  comments: { line: "//", block: ["/*", "*/"], nested: true },
  strings: [strSpec('"').escape(esc.backslash())],
});
