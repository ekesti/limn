import {
  codeLang,
  cs,
  esc,
  interp,
  p,
  regexLiteral,
  rule,
  sigilIdent,
  strSpec,
} from "../dsl/index.ts";

const hxEsc = esc.backslash("hex2", "u4", "uBrace");

export default codeLang({
  name: "haxe",
  aliases: ["hx"],
  group: "app",
  extensions: ["hx"],
  rules: [
    rule(
      p
        .seq(
          "#",
          p.choice("elseif", "error", "else", "end", "if"),
          p.notLook(p.char(cs.identCont)),
        )
        .emit("kwd"),
    ),
    sigilIdent("@:", { emit: "kwd" }),
    sigilIdent("@", { emit: "kwd" }),
    regexLiteral("gimsu", { prefix: "~" }),
  ],
  words: {
    keywords:
      "abstract break case cast catch class continue default do dynamic else enum extends extern final for function if implements import in inline interface macro new operator overload override package private public return static switch this throw try typedef untyped using var while",
    types:
      "Any Array Bool Class Dynamic Enum Float Int Iterable Iterator Map Null Single String UInt Void",
    constants: "true false null",
    typeAfter: "class interface enum abstract new implements extends",
    typeAliasAfter: "typedef",
    typePathSep: ".",
    typeAfterArrow: true,
    funcAfter: "function",
    paramTypes: "colon-return",
    varAfter: "var final",
    varTyped: true,
    camelType: true,
    genericCall: "<>",
  },
  comments: { line: "//", block: ["/*", "*/"] },
  strings: [
    strSpec('"').multiline().escape(hxEsc),
    strSpec("'")
      .multiline()
      .interp(interp.dollar("${"))
      .escLits("$$")
      .escape(hxEsc),
  ],
});
