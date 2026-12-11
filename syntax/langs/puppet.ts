import {
  codeLang,
  cs,
  esc,
  interp,
  lit,
  p,
  sigil,
  strSpec,
} from "../dsl/index.ts";

export default codeLang({
  name: "puppet",
  group: "data",
  extensions: ["epp"],
  rules: [
    sigil("$", {
      start: cs.identCont.union(":"),
      cont: cs.identCont.union(":"),
      emit: "var",
    }),
    lit("::", "punct"),
  ],
  words: {
    keywords:
      "and application attr case class consumes default define else elsif function if import in inherits node or plan private produces site type unless",
    types:
      "Any Array Boolean Callable CatalogEntry Class Collection Data Default Enum Float Hash Integer Iterable Iterator NotUndef Numeric Optional Pattern Regexp Resource Runtime Scalar Sensitive String Struct Tuple Type Undef Variant",
    constants: "true false undef",
    typeAfter: "class define inherits",
    typePathSep: "::",
    funcAfter: "function",
    checks: [
      {
        when: "onFallback",
        match: p.lit("=>"),
        emit: "prop",
      },
    ],
  },
  comments: { line: "#", block: ["/*", "*/"] },
  strings: [
    strSpec('"')
      .multiline()
      .escape(esc.backslash("u4", "uBrace"))
      .interp(interp.dollar("${")),
    strSpec("'").multiline().escape(esc.backslash()),
  ],
});
