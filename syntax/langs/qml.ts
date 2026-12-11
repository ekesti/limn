import {
  codeLang,
  cs,
  esc,
  interp,
  p,
  rule,
  strSpec,
} from "../dsl/index.ts";

const qmlEsc = esc.backslash("hex2", "u4", "uBrace");

export default codeLang({
  name: "qml",
  group: "app",
  extensions: ["qml"],
  rules: [
    rule(
      p.seq(
        p.lit("default").emit("kwd"),
        p.look(p.seq(p.span(cs.ws), ":", p.notLook(":"))),
      ),
      { atLineStart: true },
    ),
    rule(
      p.seq(
        p.seq(p.char(cs.upper), p.span(cs.identCont)).emit("type"),
        p.look(p.limit(64, p.seq(p.span(cs.allWs), "{"))),
      ),
      { prevNot: cs.identCont },
    ),
  ],
  words: {
    keywords:
      "import pragma property readonly required default alias signal enum component function var let const if else for while do switch case break continue return try catch finally throw new typeof instanceof in of async await as on",
    types:
      "bool color date double enumeration font int list matrix4x4 point quaternion real rect size string url variant vector2d vector3d vector4d",
    constants: "true false null undefined",
    typeAfter: "enum component new property",
    typeModifiers: "readonly required default",
    typeParams: "<>",
    typePathSep: ".",
    funcAfter: "function signal",
    paramTypes: "colon-return",
    varAfter: "var let const",
    checks: [
      {
        when: "beforeTable",
        match: p.seq(":", p.notLook(":")),
        emit: "prop",
        noSpace: true,
      },
    ],
  },
  comments: { line: "//", block: ["/*", "*/"] },
  strings: [
    strSpec('"', "'").escape(qmlEsc),
    strSpec("`").multiline().interp(interp.expr("${")).escape(qmlEsc),
  ],
});
