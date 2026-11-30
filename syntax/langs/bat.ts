import {
  ALNUM_BYTES,
  ALPHA_BYTES,
  CCBit,
  commentEol,
  identWord,
  type LangSpec,
  lit,
  numberRule,
  pat,
  patRule,
  prefixed,
  prefixIdent,
  quoted,
  tr,
  type TransSpec,
} from "../dsl/index.ts";

const batCommon = (
  clearEchoCmd: TransSpec,
  atTrans: TransSpec,
  lparenTrans: TransSpec,
  punctTrans: TransSpec,
) =>
  [
    commentEol(["::"], {
      atLineStart: true,
      emitTodo: true,
      trans: tr.set("arg"),
    }),
    prefixed(":", CCBit.NonSpace, CCBit.NonSpace, {
      atLineStart: true,
      emit: "section",
      trans: tr.set("arg"),
    }),
    patRule(
      { firstBytes: "rR" },
      pat.token(
        pat.seq(pat.lit("rem", true), pat.spaceOrEof(), pat.spanNot("\n")),
        "cmnt",
        { todo: true },
      ),
      { atLineStart: true, trans: tr.set("arg") },
    ),
    quoted('"', { raw: true, multiline: false, emit: "str", trans: clearEchoCmd }),
    patRule(
      { firstBytes: "%" },
      pat.token(
        pat.seq(
          pat.lit("%"),
          pat.choice(
            pat.seq(pat.lit("%"), pat.bytes(ALPHA_BYTES)),
            pat.seq(pat.lit("~"), pat.spanBytes(ALNUM_BYTES, 1)),
            pat.cls(CCBit.Digit, "*"),
            pat.seq(pat.cls(CCBit.IdentStart), pat.span(CCBit.IdentCont), pat.lit("%")),
          ),
        ),
        "var",
      ),
      { trans: clearEchoCmd },
    ),
    lit(["%"], undefined, clearEchoCmd),
    prefixIdent("!", {
      closeByte: "!".charCodeAt(0),
      emit: "var",
      trans: clearEchoCmd,
    }),
    lit(["!"], undefined, clearEchoCmd),
    numberRule({ trans: clearEchoCmd }),
    lit(["&", "|"], "oper", tr.set("cmd")),
    lit(["@"], "oper", atTrans),
    lit([">", "<", "="], "oper", clearEchoCmd),
    lit(["("], "punct", lparenTrans),
    lit([")"], "punct", clearEchoCmd),
    lit([".", ","], "punct", punctTrans),
  ] as const;

const batSpec: LangSpec = {
  name: "bat",
  aliases: ["cmd", "batch"],
  group: "shell",
  extensions: ["bat", "cmd"],
  tables: [
    {
      foldCase: true,
      groups: [
        [
          "kwd",
          "echo if for else call start set setlocal endlocal goto exit shift rem",
        ],
      ],
    },
    { foldCase: true, groups: [["kwd", "on off"]] },
    {
      foldCase: true,
      groups: [
        ["kwd", "not exist defined errorlevel equ neq lss leq gtr geq"],
      ],
    },
    { foldCase: true, groups: [["kwd", "in"]] },
    { foldCase: true, groups: [["kwd", "do"]] },
  ],
  modes: [
    {
      name: "cmd",
      skipSpaces: true,
      newlineTrans: tr.set("cmd"),
      rules: [
        ...batCommon(tr.set("arg"), tr.stay(), tr.set("cmd"), tr.stay()),
        identWord({
          table: 0,
          fallbackKind: "func",
          trans: tr.set("arg"),
          wordTrans: [
            { word: "echo", trans: tr.set("echo") },
            { word: "if", trans: tr.set("ifCond") },
            { word: "for", trans: tr.set("forIn") },
            { word: "else", trans: tr.set("cmd") },
            { word: "call", trans: tr.set("cmd") },
            { word: "start", trans: tr.set("cmd") },
          ],
        }),
      ],
    },
    {
      name: "arg",
      skipSpaces: true,
      newlineTrans: tr.set("cmd"),
      rules: [
        ...batCommon(tr.stay(), tr.stay(), tr.set("cmd"), tr.stay()),
        identWord(),
      ],
    },
    {
      name: "echo",
      skipSpaces: true,
      newlineTrans: tr.set("cmd"),
      rules: [
        ...batCommon(tr.set("arg"), tr.set("arg"), tr.set("cmd"), tr.set("arg")),
        patRule(
          { firstCC: CCBit.IdentStart },
          pat.seq(
            pat.mark("wordStart"),
            pat.cls(CCBit.IdentStart),
            pat.span(CCBit.IdentCont),
            pat.mark("wordEnd"),
            pat.opt(
              pat.seq(
                pat.look(
                  pat.seq(
                    pat.spanBytes(" \t"),
                    pat.choice(pat.atLimit(), pat.bytes("\n\r&|")),
                  ),
                ),
                pat.emitTable(
                  "wordStart",
                  "wordEnd",
                  "wordStart",
                  "wordEnd",
                  1,
                  "plain",
                ),
              ),
            ),
          ),
          { trans: tr.set("arg") },
        ),
      ],
    },
    {
      name: "ifCond",
      skipSpaces: true,
      newlineTrans: tr.set("cmd"),
      rules: [
        ...batCommon(tr.stay(), tr.stay(), tr.set("cmd"), tr.stay()),
        identWord({ table: 2 }),
      ],
    },
    {
      name: "forIn",
      skipSpaces: true,
      newlineTrans: tr.set("cmd"),
      rules: [
        ...batCommon(tr.stay(), tr.stay(), tr.set("cmd"), tr.stay()),
        identWord({ table: 3, wordTrans: [{ word: "in", trans: tr.set("forDo") }] }),
      ],
    },
    {
      name: "forDo",
      skipSpaces: true,
      newlineTrans: tr.set("cmd"),
      rules: [
        ...batCommon(tr.stay(), tr.stay(), tr.stay(), tr.stay()),
        identWord({ table: 4, wordTrans: [{ word: "do", trans: tr.set("cmd") }] }),
      ],
    },
  ],
};

export default batSpec;
