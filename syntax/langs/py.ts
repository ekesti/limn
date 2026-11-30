import {
  CODE_OPER,
  defineLang,
  ident,
  lineComment,
  lit,
  number,
  sigilIdent,
  string,
  type SyntaxRule,
  words,
} from "../dsl/index.ts";

const pyTable = words({
  kwd: "and as assert async await break case class continue def del elif else except finally for from global if import in is lambda match nonlocal not or pass raise return try while with yield",
  type: "bool bytearray bytes complex dict float frozenset int list memoryview object range set slice str tuple type",
  const: "True False None Ellipsis NotImplemented",
});

export default defineLang(
  {
    name: "py",
    aliases: ["python", "python3"],
    group: "scripting",
    extensions: ["py"],
  },
  (g) => {
    const root = g.mode("root");
    const expr = g.mode("expr");
    const nestedBrace = g.mode("nestedBrace");
    const afterDot = g.afterDot();
    const typeExpect = g.typeExpect({ table: pyTable });

    const fstr = (
      name: string,
      quote: '"' | "'",
      triple: boolean,
      escapes: boolean,
    ) =>
      g.interpString(name, {
        close: triple ? quote + quote + quote : quote,
        multiline: triple,
        exprOpener: "{",
        exprMode: expr,
        escLits: ["{{", "}}"],
        backslashEscapes: escapes,
      });

    const fstrD1E = fstr("fstr_d1e", '"', false, true);
    const fstrD1R = fstr("fstr_d1r", '"', false, false);
    const fstrS1E = fstr("fstr_s1e", "'", false, true);
    const fstrS1R = fstr("fstr_s1r", "'", false, false);
    const fstrD3E = fstr("fstr_d3e", '"', true, true);
    const fstrD3R = fstr("fstr_d3r", '"', true, false);
    const fstrS3E = fstr("fstr_s3e", "'", true, true);
    const fstrS3R = fstr("fstr_s3r", "'", true, false);

    const prefixRules: SyntaxRule[] = [];
    for (const pfx of ["f", "fr", "rf"] as const) {
      const raw = pfx.includes("r");
      prefixRules.push(
        lit(`${pfx}"""`, "str", {
          foldCase: true,
          trans: g.push(raw ? fstrD3R : fstrD3E),
        }),
        lit(`${pfx}'''`, "str", {
          foldCase: true,
          trans: g.push(raw ? fstrS3R : fstrS3E),
        }),
        lit(`${pfx}"`, "str", {
          foldCase: true,
          trans: g.push(raw ? fstrD1R : fstrD1E),
        }),
        lit(`${pfx}'`, "str", {
          foldCase: true,
          trans: g.push(raw ? fstrS1R : fstrS1E),
        }),
      );
    }
    for (const pfx of ["r", "rb", "br"] as const) {
      prefixRules.push(
        string('"', { prefix: { text: pfx, fold: true }, triple: true, escape: "none", multiline: true }),
        string("'", { prefix: { text: pfx, fold: true }, triple: true, escape: "none", multiline: true }),
        string('"', { prefix: { text: pfx, fold: true }, escape: "none" }),
        string("'", { prefix: { text: pfx, fold: true }, escape: "none" }),
      );
    }
    for (const pfx of ["b", "u"] as const) {
      prefixRules.push(
        string('"', { prefix: { text: pfx, fold: true }, triple: true, escape: "backslash", multiline: true }),
        string("'", { prefix: { text: pfx, fold: true }, triple: true, escape: "backslash", multiline: true }),
        string('"', { prefix: { text: pfx, fold: true }, escape: "backslash" }),
        string("'", { prefix: { text: pfx, fold: true }, escape: "backslash" }),
      );
    }

    const sharedCodeRules: SyntaxRule[] = [
      lineComment("#"),
      ...prefixRules,
      string('"', { triple: true, escape: "backslash", multiline: true }),
      string("'", { triple: true, escape: "backslash", multiline: true }),
      string('"', { escape: "backslash" }),
      string("'", { escape: "backslash" }),
      sigilIdent("@", { emit: "var" }),
      lit("@", "oper"),
      lit("->", "oper", { trans: g.push(typeExpect) }),
      number({ dotLeading: true }),
      lit(["...", ".."], "punct"),
      lit(".", "punct", { trans: g.push(afterDot) }),
      number(),
      ident({
        table: pyTable,
        callParen: true,
        wordTrans: [{ word: "class", trans: g.push(typeExpect) }],
      }),
      lit(CODE_OPER, "oper"),
    ];

    root
      .skipSpaces()
      .rules(
        ...sharedCodeRules,
        lit(["{", "}", "(", ")", "[", "]", ",", ";", ":"], "punct"),
      );

    const exprBodyRules: SyntaxRule[] = [
      ...sharedCodeRules,
      lit(["(", ")", "[", "]", ",", ";", ":"], "punct"),
    ];

    expr
      .skipSpaces()
      .rules(
        lit("{", "punct", { trans: g.push(nestedBrace) }),
        lit("}", "kwd", { trans: g.pop() }),
        ...exprBodyRules,
      );

    nestedBrace
      .skipSpaces()
      .rules(
        lit("{", "punct", { trans: g.push(nestedBrace) }),
        lit("}", "punct", { trans: g.pop() }),
        ...exprBodyRules,
      );
  },
);
