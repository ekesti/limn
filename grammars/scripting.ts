import {
  CCBit,
  commentEol,
  type LangSpec,
  lit,
  type ModeDef,
  numberRule,
  quoted,
  type RuleDef,
  tr,
  word,
} from "../compiler/ir.ts";
import { codeLang, escapeRule, prefixed } from "../compiler/wrappers.ts";

const PY_KEYWORDS =
  "and as assert async await break case class continue def del elif else except finally for from global if import in is lambda match nonlocal not or pass raise return try while with yield";
const PY_TYPES =
  "bool bytearray bytes complex dict float frozenset int list memoryview object range set slice str tuple type";
const PY_CONSTS = "True False None Ellipsis NotImplemented";

function buildPythonLang(): LangSpec {
  const fPrefixes = ["f", "F", "fr", "fR", "Fr", "FR", "rf", "rF", "Rf", "RF"];
  const rawPrefixes = [
    "r",
    "R",
    "rb",
    "rB",
    "Rb",
    "RB",
    "br",
    "bR",
    "Br",
    "BR",
  ];
  const escPrefixes = ["b", "B", "u", "U"];

  const prefixRules: RuleDef[] = [];
  for (const p of fPrefixes) {
    const raw = p.includes("r") || p.includes("R");
    prefixRules.push(
      lit([`${p}"""`], "str", tr.push(raw ? "fstr_d3r" : "fstr_d3e")),
      lit([`${p}'''`], "str", tr.push(raw ? "fstr_s3r" : "fstr_s3e")),
      lit([`${p}"`], "str", tr.push(raw ? "fstr_d1r" : "fstr_d1e")),
      lit([`${p}'`], "str", tr.push(raw ? "fstr_s1r" : "fstr_s1e")),
    );
  }
  for (const p of rawPrefixes) {
    prefixRules.push(
      quoted('"', { prefix: p, triple: true, raw: true, multiline: true, emit: "str" }),
      quoted("'", { prefix: p, triple: true, raw: true, multiline: true, emit: "str" }),
      quoted('"', { prefix: p, raw: true, emit: "str" }),
      quoted("'", { prefix: p, raw: true, emit: "str" }),
    );
  }
  for (const p of escPrefixes) {
    prefixRules.push(
      quoted('"', { prefix: p, triple: true, escapes: true, multiline: true, emit: "str" }),
      quoted("'", { prefix: p, triple: true, escapes: true, multiline: true, emit: "str" }),
      quoted('"', { prefix: p, escapes: true, emit: "str" }),
      quoted("'", { prefix: p, escapes: true, emit: "str" }),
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
    lit(["+", "-", "*", "/", "%", "&", "|", "^", "~", "!", "=", "<", ">", "?"], "oper"),
  ];

  const fstrMode = (
    name: string,
    quote: '"' | "'",
    triple: boolean,
    escapes: boolean,
  ): ModeDef => {
    const close = triple ? quote + quote + quote : quote;
    const rules: RuleDef[] = [
      lit([close], "str", tr.pop()),
      lit(["{{", "}}"], "esc"),
      lit(["{"], "kwd", tr.push("expr")),
    ];
    if (escapes) {
      rules.push(escapeRule("\\", "esc"));
    }
    return {
      name,
      defaultKind: "str",
      newlineTrans: triple ? undefined : tr.pop(),
      rules,
    };
  };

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
      {
        groups: [
          ["kwd", PY_KEYWORDS],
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
      {
        name: "expr",
        skipSpaces: true,
        rules: [
          lit(["{"], "punct", tr.push("nestedBrace")),
          lit(["}"], "kwd", tr.pop()),
          ...sharedCodeRules,
          lit(["(", ")", "[", "]", ",", ";", ":"], "punct"),
        ],
      },
      {
        name: "nestedBrace",
        skipSpaces: true,
        rules: [
          lit(["{"], "punct", tr.push("nestedBrace")),
          lit(["}"], "punct", tr.pop()),
          ...sharedCodeRules,
          lit(["(", ")", "[", "]", ",", ";", ":"], "punct"),
        ],
      },
      {
        name: "afterDot",
        skipSpaces: true,
        defaultTrans: tr.popReconsume(),
        rules: [
          word(CCBit.IdentStart, CCBit.IdentCont, {
            callParenSpaces: true,
            trans: tr.pop(),
          }),
        ],
      },
      {
        name: "typeExpect",
        skipSpaces: true,
        defaultTrans: tr.popReconsume(),
        rules: [
          word(CCBit.IdentStart, CCBit.IdentCont, {
            table: 1,
            fallbackKind: "type",
            trans: tr.pop(),
          }),
        ],
      },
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

export const SCRIPTING_LANGS: readonly LangSpec[] = [
  buildPythonLang(),
  codeLang({
    name: "rb",
    aliases: ["ruby"],
    group: "scripting",
    extensions: ["rb"],
    rubyRules: true,
    keywords:
      "BEGIN END alias and begin break case class def defined? do else elsif end ensure false for if in module next nil not or redo rescue retry return self super then true undef unless until when while yield require require_relative attr_reader attr_writer attr_accessor include extend prepend raise",
    constants: "true false nil self __FILE__ __LINE__ __ENCODING__",
    typeAfterKeywords: "class module",
    lineComments: ["#"],
    quotes: "\"'",
    multilineQuotes: "\"'",
    rawQuotes: "'",
    stringEscapes: true,
    interpolation: { kind: "hashBrace", quotes: '"' },
    identContExtra: "?!",
    prefixIdent: { prefixes: "$@", contExtra: "?!" },
  }),
  codeLang({
    name: "lua",
    group: "scripting",
    extensions: ["lua"],
    luaLongBrackets: true,
    keywords:
      "and break do else elseif end for function goto if in local not or repeat return then until while",
    constants: "true false nil",
    lineComments: ["--"],
    quotes: "\"'",
    stringEscapes: true,
  }),
  codeLang({
    name: "nix",
    group: "scripting",
    extensions: ["nix"],
    nixRules: true,
    keywords: "assert else if import in inherit let or rec then with",
    constants: "true false null",
    lineComments: ["#"],
    blockComment: ["/*", "*/"],
    quotes: '"',
    multilineQuotes: '"',
    stringEscapes: true,
    interpolation: { kind: "dollarBrace", quotes: '"' },
    identContExtra: "-'",
  }),
  codeLang({
    name: "r",
    group: "scripting",
    extensions: ["r"],
    keywords:
      "break else for function if in next repeat return while library require source stop warning message",
    types:
      "character complex data.frame factor integer list logical matrix numeric vector",
    constants:
      "TRUE FALSE NULL NA NaN Inf NA_integer_ NA_real_ NA_complex_ NA_character_",
    lineComments: ["#"],
    quotes: "\"'",
    multilineQuotes: "\"'",
    stringEscapes: true,
  }),
];
