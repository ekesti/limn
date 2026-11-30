import {
  CCBit,
  CODE_OPER,
  codeLang,
  commentEol,
  escapeRule,
  identWord,
  type LangSpec,
  lit,
  type ModeDef,
  numberRule,
  pat,
  patRule,
  prefixed,
  prefixIdent,
  quoted,
  regexRule,
  type RuleDef,
  tr,
  type TransSpec,
  word,
  type WordTransDef,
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
            table: 0,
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

const RUBY_EXPR_KWDS = [
  "return",
  "when",
  "if",
  "unless",
  "while",
  "until",
  "and",
  "or",
  "not",
  "in",
  "then",
  "else",
  "elsif",
  "case",
  "do",
  "begin",
  "rescue",
  "ensure",
  "yield",
  "raise",
] as const;

function buildRubyLang(): LangSpec {
  const buildRules = (
    allowRegex: boolean,
    toExpr: TransSpec | undefined,
    toVal: TransSpec | undefined,
    valRetMode: string,
  ): RuleDef[] => {
    const wordTrans: WordTransDef[] = [
      { word: "class", trans: tr.push("typeExpect", valRetMode) },
      { word: "module", trans: tr.push("typeExpect", valRetMode) },
      ...RUBY_EXPR_KWDS.map((kw) => ({ word: kw, trans: toExpr ?? tr.stay() })),
    ];
    const rules: RuleDef[] = [
      numberRule({ dotLeading: true, trans: toVal }),
      patRule(
        { firstBytes: "=" },
        pat.seq(
          pat.mark(0),
          pat.lit("=begin"),
          pat.until("\n=end", 1, { consumeClose: true }),
          pat.spanNot("\n"),
          pat.mark(2),
          pat.emit(0, 2, "cmnt"),
        ),
        { atLineStart: true, trans: toVal },
      ),
      lit(["::"], "punct", toExpr),
      prefixIdent(":", {
        extraContBytes: "?!",
        prevNot: CCBit.IdentCont,
        emit: "const",
        trans: toVal,
      }),
    ];
    if (allowRegex) {
      rules.push(regexRule("imxouesn", { allowDoubleSlash: true, trans: toVal }));
    }
    rules.push(
      prefixIdent("$", { extraContBytes: "?!", emit: "var", trans: toVal }),
      prefixIdent("@", { prefix: "@@", extraContBytes: "?!", emit: "var", trans: toVal }),
      prefixIdent("@", { extraContBytes: "?!", emit: "var", trans: toVal }),
      commentEol(["#"], { emitTodo: true }),
      lit(['"'], "str", tr.push("interpStr", valRetMode)),
      lit(["'"], "str", tr.push("singleStr", valRetMode)),
      lit(["...", ".."], "punct", toVal),
      lit(["."], "punct", tr.push("afterDot", valRetMode)),
      identWord({
        extraContBytes: "?!",
        table: 0,
        callParenSpaces: true,
        wordTrans,
        fallbackKind: "plain",
        trans: toVal,
      }),
      numberRule({ trans: toVal }),
      lit(["(", "[", "{", ",", ";", ":"], "punct", toExpr),
      lit([")", "]", "}"], "punct", toVal),
      lit(CODE_OPER, "oper", toExpr),
    );
    return rules;
  };

  const interpPair = (base: string, closeKind: "kwd" | "punct"): ModeDef[] => {
    const valName = `${base}Val`;
    const lead = [
      lit(["{"], "punct", tr.push("interpNested", valName)),
      lit(["}"], closeKind, tr.pop()),
    ];
    return [
      {
        name: base,
        skipSpaces: true,
        rules: [...lead, ...buildRules(true, undefined, tr.set(valName), valName)],
      },
      {
        name: valName,
        skipSpaces: true,
        newlineTrans: tr.set(base),
        rules: [...lead, ...buildRules(false, tr.set(base), undefined, valName)],
      },
    ];
  };

  return {
    name: "rb",
    aliases: ["ruby"],
    group: "scripting",
    extensions: ["rb"],
    tables: [
      {
        groups: [
          [
            "kwd",
            "BEGIN END alias and begin break case class def defined? do else elsif end ensure for if in module next not or redo rescue retry return super then undef unless until when while yield require require_relative attr_reader attr_writer attr_accessor include extend prepend raise",
          ],
          ["const", "true false nil self __FILE__ __LINE__ __ENCODING__"],
        ],
      },
    ],
    modes: [
      {
        name: "root",
        skipSpaces: true,
        rules: buildRules(true, undefined, tr.set("rootVal"), "rootVal"),
      },
      {
        name: "rootVal",
        skipSpaces: true,
        newlineTrans: tr.set("root"),
        rules: buildRules(false, tr.set("root"), undefined, "rootVal"),
      },
      {
        name: "afterDot",
        skipSpaces: true,
        defaultTrans: tr.popReconsume(),
        rules: [
          identWord({
            extraContBytes: "?!",
            callParenSpaces: true,
            fallbackKind: "plain",
            trans: tr.pop(),
          }),
        ],
      },
      {
        name: "typeExpect",
        skipSpaces: true,
        defaultTrans: tr.popReconsume(),
        rules: [
          identWord({
            extraContBytes: "?!",
            table: 0,
            fallbackKind: "type",
            trans: tr.pop(),
          }),
        ],
      },
      ...interpPair("interpExpr", "kwd"),
      ...interpPair("interpNested", "punct"),
      {
        name: "interpStr",
        defaultKind: "str",
        newlineTrans: tr.stay(),
        rules: [
          lit(['"'], "str", tr.pop()),
          lit(["#{"], "kwd", tr.push("interpExpr")),
          escapeRule("\\", "esc"),
        ],
      },
      {
        name: "singleStr",
        defaultKind: "str",
        newlineTrans: tr.stay(),
        rules: [
          lit(["'"], "str", tr.pop()),
          lit(["\\'", "\\\\"], "esc"),
        ],
      },
    ],
  };
}

const LUA_EXTRA_RULES: readonly RuleDef[] = [
  patRule(
    { firstBytes: "-" },
    pat.seq(
      pat.mark(0),
      pat.lit("--["),
      pat.capRun("=", 0),
      pat.lit("["),
      pat.scanCapEnclosed("]", "]", 1, 2),
      pat.emit(0, 2, "cmnt", { todo: true }),
    ),
  ),
  patRule(
    { firstBytes: "[" },
    pat.seq(
      pat.mark(0),
      pat.lit("["),
      pat.capRun("=", 0),
      pat.lit("["),
      pat.scanCapEnclosed("]", "]", 1, 2),
      pat.emit(0, 2, "str"),
    ),
  ),
];

const NIX_EXTRA_RULES: readonly RuleDef[] = [
  lit(["''"], "str", tr.push("nixStr")),
  prefixIdent("<", {
    extraContBytes: "-./",
    closeByte: ">".charCodeAt(0),
    emit: "str",
  }),
  patRule(
    { firstBytes: "." },
    pat.token(
      pat.seq(
        pat.choice(pat.lit("./"), pat.lit("../")),
        pat.span(CCBit.IdentCont, "/.-+"),
      ),
      "str",
    ),
  ),
  patRule(
    { firstBytes: "/" },
    pat.token(
      pat.seq(
        pat.lit("/"),
        pat.notLook(pat.bytes("*/")),
        pat.span(CCBit.IdentCont, "/.-+", 1),
      ),
      "str",
    ),
    { boundaryBytes: " \t\n=[(" },
  ),
];

const NIX_EXTRA_MODES: readonly ModeDef[] = [
  {
    name: "nixStr",
    defaultKind: "str",
    newlineTrans: tr.stay(),
    rules: [
      lit(["'''", "''$"], "esc"),
      escapeRule("''\\", "esc"),
      lit(["''"], "str", tr.pop()),
      lit(["${"], "kwd", tr.push("interpExpr")),
    ],
  },
];

export const SCRIPTING_LANGS: readonly LangSpec[] = [
  buildPythonLang(),
  buildRubyLang(),
  codeLang({
    name: "lua",
    group: "scripting",
    extensions: ["lua"],
    extraRules: LUA_EXTRA_RULES,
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
    extraRules: NIX_EXTRA_RULES,
    extraModes: NIX_EXTRA_MODES,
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
