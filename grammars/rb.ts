import {
  afterDotMode,
  CCBit,
  CODE_OPER,
  commentEol,
  identWord,
  interpStringMode,
  type LangSpec,
  lit,
  type ModeDef,
  numberRule,
  pat,
  patRule,
  prefixIdent,
  regexRule,
  type RuleDef,
  tr,
  type TransSpec,
  typeExpectMode,
  type WordTransDef,
} from "../tools/compiler/dsl/index.ts";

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
          pat.spaceOrEof(),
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
      afterDotMode({ extraContBytes: "?!" }),
      typeExpectMode({ extraContBytes: "?!" }),
      ...interpPair("interpExpr", "kwd"),
      ...interpPair("interpNested", "punct"),
      interpStringMode({
        name: "interpStr",
        close: '"',
        multiline: true,
        exprOpener: "#{",
        backslashEscapes: true,
      }),
      interpStringMode({
        name: "singleStr",
        close: "'",
        multiline: true,
        escLits: ["\\'", "\\\\"],
      }),
    ],
  };
}

const rbLang: LangSpec = buildRubyLang();

export default rbLang;
