import {
  afterDotMode,
  CCBit,
  CODE_OPER,
  commentEol,
  interpStringMode,
  type LangSpec,
  lit,
  type ModeDef,
  nestedExprModes,
  numberRule,
  prefixed,
  quoted,
  type RuleDef,
  tr,
  typeExpectMode,
  word,
} from "../tools/compiler/dsl/index.ts";

const PY_KEYWORDS =
  "and as assert async await break case class continue def del elif else except finally for from global if import in is lambda match nonlocal not or pass raise return try while with yield";
const PY_TYPES =
  "bool bytearray bytes complex dict float frozenset int list memoryview object range set slice str tuple type";
const PY_CONSTS = "True False None Ellipsis NotImplemented";

function buildPythonLang(): LangSpec {
  const fPrefixes = ["f", "fr", "rf"] as const;
  const rawPrefixes = ["r", "rb", "br"] as const;
  const escPrefixes = ["b", "u"] as const;

  const prefixRules: RuleDef[] = [];
  for (const p of fPrefixes) {
    const raw = p.includes("r");
    prefixRules.push(
      lit([`${p}"""`], "str", tr.push(raw ? "fstr_d3r" : "fstr_d3e"), { caseInsensitive: true }),
      lit([`${p}'''`], "str", tr.push(raw ? "fstr_s3r" : "fstr_s3e"), { caseInsensitive: true }),
      lit([`${p}"`], "str", tr.push(raw ? "fstr_d1r" : "fstr_d1e"), { caseInsensitive: true }),
      lit([`${p}'`], "str", tr.push(raw ? "fstr_s1r" : "fstr_s1e"), { caseInsensitive: true }),
    );
  }
  for (const p of rawPrefixes) {
    prefixRules.push(
      quoted('"', { prefix: p, prefixFold: true, triple: true, raw: true, multiline: true, emit: "str" }),
      quoted("'", { prefix: p, prefixFold: true, triple: true, raw: true, multiline: true, emit: "str" }),
      quoted('"', { prefix: p, prefixFold: true, raw: true, emit: "str" }),
      quoted("'", { prefix: p, prefixFold: true, raw: true, emit: "str" }),
    );
  }
  for (const p of escPrefixes) {
    prefixRules.push(
      quoted('"', { prefix: p, prefixFold: true, triple: true, escapes: true, multiline: true, emit: "str" }),
      quoted("'", { prefix: p, prefixFold: true, triple: true, escapes: true, multiline: true, emit: "str" }),
      quoted('"', { prefix: p, prefixFold: true, escapes: true, emit: "str" }),
      quoted("'", { prefix: p, prefixFold: true, escapes: true, emit: "str" }),
    );
  }

  const sharedCodeRules: RuleDef[] = [
    commentEol(["#"], { emitTodo: true }),
    ...prefixRules,
    quoted('"', { triple: true, escapes: true, multiline: true, emit: "str" }),
    quoted("'", { triple: true, escapes: true, multiline: true, emit: "str" }),
    quoted('"', { escapes: true, emit: "str" }),
    quoted("'", { escapes: true, emit: "str" }),
    prefixed("@", CCBit.IdentStart, CCBit.IdentCont, { emit: "var" }),
    lit(["->"], "oper", tr.push("typeExpect")),
    numberRule({ dotLeading: true }),
    lit(["...", ".."], "punct"),
    lit(["."], "punct", tr.push("afterDot")),
    numberRule(),
    word(CCBit.IdentStart, CCBit.IdentCont, {
      table: 0,
      callParenSpaces: true,
      wordTrans: [{ word: "class", trans: tr.push("typeExpect") }],
    }),
    lit(CODE_OPER, "oper"),
  ];

  const fstrMode = (
    name: string,
    quote: '"' | "'",
    triple: boolean,
    escapes: boolean,
  ): ModeDef =>
    interpStringMode({
      name,
      close: triple ? quote + quote + quote : quote,
      multiline: triple,
      exprOpener: "{",
      exprMode: "expr",
      escLits: ["{{", "}}"],
      backslashEscapes: escapes,
    });

  const exprBodyRules: RuleDef[] = [
    ...sharedCodeRules,
    lit(["(", ")", "[", "]", ",", ";", ":"], "punct"),
  ];

  return {
    name: "py",
    aliases: ["python", "python3"],
    group: "scripting",
    extensions: ["py"],
    tables: [
      {
        groups: [
          ["kwd", PY_KEYWORDS],
          ["type", PY_TYPES],
          ["const", PY_CONSTS],
        ],
      },
    ],
    modes: [
      {
        name: "root",
        skipSpaces: true,
        rules: [
          ...sharedCodeRules,
          lit(["{", "}", "(", ")", "[", "]", ",", ";", ":"], "punct"),
        ],
      },
      ...nestedExprModes({
        open: "{",
        close: "}",
        exprName: "expr",
        nestedName: "nestedBrace",
        rules: exprBodyRules,
      }),
      afterDotMode(),
      typeExpectMode(),
      fstrMode("fstr_d1e", '"', false, true),
      fstrMode("fstr_d1r", '"', false, false),
      fstrMode("fstr_s1e", "'", false, true),
      fstrMode("fstr_s1r", "'", false, false),
      fstrMode("fstr_d3e", '"', true, true),
      fstrMode("fstr_d3r", '"', true, false),
      fstrMode("fstr_s3e", "'", true, true),
      fstrMode("fstr_s3r", "'", true, false),
    ],
  };
}

const pyLang: LangSpec = buildPythonLang();

export default pyLang;
