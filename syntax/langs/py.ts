import {
  codeLang,
  lit,
  sigilIdent,
  string,
  type SyntaxRule,
} from "../dsl/index.ts";

export default codeLang({
  name: "py",
  aliases: ["python", "python3"],
  group: "scripting",
  extensions: ["py"],
  interpExpr: "brace",
  extend: (g, { interpExpr }) => {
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
        exprMode: interpExpr,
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

    const rules: SyntaxRule[] = [];
    for (const pfx of ["f", "fr", "rf"] as const) {
      const raw = pfx.includes("r");
      rules.push(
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
      rules.push(
        string('"', { prefix: { text: pfx, fold: true }, triple: true, escape: "none", multiline: true }),
        string("'", { prefix: { text: pfx, fold: true }, triple: true, escape: "none", multiline: true }),
        string('"', { prefix: { text: pfx, fold: true }, escape: "none" }),
        string("'", { prefix: { text: pfx, fold: true }, escape: "none" }),
      );
    }
    for (const pfx of ["b", "u"] as const) {
      rules.push(
        string('"', { prefix: { text: pfx, fold: true }, triple: true, escape: "backslash", multiline: true }),
        string("'", { prefix: { text: pfx, fold: true }, triple: true, escape: "backslash", multiline: true }),
        string('"', { prefix: { text: pfx, fold: true }, escape: "backslash" }),
        string("'", { prefix: { text: pfx, fold: true }, escape: "backslash" }),
      );
    }
    return rules;
  },
  extraRules: [
    sigilIdent("@", { emit: "var" }),
    lit("@", "oper"),
  ],
  words: {
    keywords:
      "and as assert async await break case class continue def del elif else except finally for from global if import in is lambda match nonlocal not or pass raise return try while with yield",
    types:
      "bool bytearray bytes complex dict float frozenset int list memoryview object range set slice str tuple type",
    constants: "True False None Ellipsis NotImplemented",
    typeAfter: "class",
    typeAfterArrow: true,
  },
  comments: { line: "#" },
  strings: [
    { quote: '"', triple: true, escape: "backslash" },
    { quote: "'", triple: true, escape: "backslash" },
    { quote: '"', escape: "backslash" },
    { quote: "'", escape: "backslash" },
  ],
});
