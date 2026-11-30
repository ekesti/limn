import {
  balanced,
  CCBit,
  commentBlock,
  commentEol,
  HYPHEN_IDENT_CONT,
  hyphenWord,
  interpStringMode,
  type LangSpec,
  lit,
  nextRuneRule,
  numberRule,
  prefixed,
  prefixHyphen,
  quoted,
  tr,
  type TransSpec,
} from "../tools/compiler/dsl/index.ts";

const PS_VAR_CC = CCBit.Alpha | CCBit.Digit | CCBit.Under | CCBit.Colon;

const psCommon = (stayTrans: TransSpec, dblRet: string) =>
  [
    commentBlock("<#", "#>", { emitTodo: true }),
    commentEol(["#"], { emitTodo: true }),
    lit(['"'], "str", tr.push("dblStr", dblRet)),
    quoted("'", {
      multiline: true,
      raw: true,
      doubledQuote: true,
      escapes: true,
      emit: "str",
      trans: stayTrans,
    }),
    balanced("${", "}", "var", { trans: stayTrans }),
    prefixed("$", PS_VAR_CC, PS_VAR_CC, {
      emit: "var",
      table: 2,
      trans: stayTrans,
    }),
    lit(["$"], undefined, stayTrans),
    prefixHyphen("-", {
      boundaryBytes: " \t\n\r({|;,=",
      emit: "prop",
      table: 1,
      trans: stayTrans,
    }),
    numberRule({
      prevNot: HYPHEN_IDENT_CONT,
      trans: stayTrans,
    }),
    lit([";", "{", "}"], "punct", tr.set("cmd")),
    lit(["(", ")", "[", "]", ".", ",", ":"], "punct", stayTrans),
    lit(["&&", "||", "&", "|"], "oper", tr.set("cmd")),
    lit(["=="], "oper", stayTrans),
    lit(["="], "oper", tr.set("cmd")),
    lit(["+", "-", "*", "/", "%", "<", ">", "!"], "oper", stayTrans),
  ] as const;

const powershellSpec: LangSpec = {
  name: "powershell",
  aliases: ["ps1", "pwsh"],
  group: "shell",
  extensions: ["ps1", "pwsh"],
  tables: [
    {
      foldCase: true,
      groups: [
        [
          "kwd",
          "begin break catch class continue data do dynamicparam else elseif end enum exit filter finally for foreach from function if in param process return switch throw trap try until using while",
        ],
      ],
    },
    {
      foldCase: true,
      groups: [
        [
          "oper",
          "eq ne gt lt ge le like notlike match notmatch contains notcontains in notin and or not xor band bor bxor bnot is isnot as f replace split join shl shr",
        ],
      ],
    },
    { foldCase: true, groups: [["const", "true false null"]] },
    { foldCase: true, groups: [["kwd", "in"]] },
  ],
  modes: [
    {
      name: "cmd",
      skipSpaces: true,
      newlineTrans: tr.set("cmd"),
      rules: [
        ...psCommon(tr.set("arg"), "arg"),
        hyphenWord({
          prevNot: HYPHEN_IDENT_CONT,
          table: 0,
          fallbackKind: "func",
          trans: tr.set("arg"),
          wordTrans: [
            { word: "foreach", trans: tr.set("forIn") },
            ...["else", "do", "try", "finally", "begin", "process", "end"].map(
              (word) => ({ word, trans: tr.set("cmd") }),
            ),
          ],
        }),
      ],
    },
    {
      name: "arg",
      skipSpaces: true,
      newlineTrans: tr.set("cmd"),
      rules: [
        ...psCommon(tr.set("arg"), "arg"),
        hyphenWord({ prevNot: HYPHEN_IDENT_CONT, callParenSpaces: true }),
      ],
    },
    {
      name: "forIn",
      skipSpaces: true,
      newlineTrans: tr.set("cmd"),
      rules: [
        ...psCommon(tr.stay(), "forIn"),
        hyphenWord({
          prevNot: HYPHEN_IDENT_CONT,
          table: 3,
          callParenSpaces: true,
          wordTrans: [{ word: "in", trans: tr.set("arg") }],
        }),
      ],
    },
    interpStringMode({
      name: "dblStr",
      close: '"',
      multiline: true,
      popFallback: "arg",
      extraRules: [
        nextRuneRule("`", "esc"),
        balanced("${", "}", "var"),
        prefixed("$", CCBit.IdentStart, PS_VAR_CC, { emit: "var" }),
      ],
    }),
  ],
};

export default powershellSpec;
