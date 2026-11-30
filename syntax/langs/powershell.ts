import {
  balancedRule,
  blockComment,
  cs,
  defineLang,
  hyphenIdent,
  lineComment,
  lit,
  type ModeRef,
  nextRune,
  number,
  sigil,
  sigilHyphen,
  string,
  type Trans,
  words,
} from "../dsl/index.ts";

const PS_VAR = cs.alnum.union("_:");

const psKwds = words({
  foldCase: true,
  kwd: "begin break catch class continue data do dynamicparam else elseif end enum exit filter finally for foreach from function if in param process return switch throw trap try until using while",
});
const psOpers = words({
  foldCase: true,
  oper: "eq ne gt lt ge le like notlike match notmatch contains notcontains in notin and or not xor band bor bxor bnot is isnot as f replace split join shl shr",
});
const psConsts = words({ foldCase: true, const: "true false null" });
const psIn = words({ foldCase: true, kwd: "in" });

export default defineLang(
  {
    name: "powershell",
    aliases: ["ps1", "pwsh"],
    group: "shell",
    extensions: ["ps1", "pwsh"],
  },
  (g) => {
    const cmd = g.mode("cmd");
    const arg = g.mode("arg");
    const forIn = g.mode("forIn");
    const dblStr = g.interpString("dblStr", {
      close: '"',
      multiline: true,
      popFallback: arg,
      extraRules: [
        nextRune("`", "esc"),
        balancedRule("${", "}", "var"),
        sigil("$", { start: cs.identStart, cont: PS_VAR, emit: "var" }),
      ],
    });

    const common = (stayTrans: Trans, dblRet: ModeRef) =>
      [
        blockComment("<#", "#>"),
        lineComment("#"),
        lit('"', "str", { trans: g.push(dblStr, { returnTo: dblRet }) }),
        string("'", { multiline: true, escape: "doubled", trans: stayTrans }),
        balancedRule("${", "}", "var", { trans: stayTrans }),
        sigil("$", {
          start: PS_VAR,
          cont: PS_VAR,
          emit: "var",
          table: psConsts,
          trans: stayTrans,
        }),
        lit("$", undefined, { trans: stayTrans }),
        sigilHyphen("-", {
          prevIn: cs.of(" \t\n\r({|;,="),
          emit: "prop",
          table: psOpers,
          trans: stayTrans,
        }),
        number({ prevNot: cs.hyphenIdent, trans: stayTrans }),
        lit([";", "{", "}"], "punct", { trans: g.to(cmd) }),
        lit(["(", ")", "[", "]", ".", ",", ":"], "punct", { trans: stayTrans }),
        lit(["&&", "||", "&", "|"], "oper", { trans: g.to(cmd) }),
        lit("==", "oper", { trans: stayTrans }),
        lit("=", "oper", { trans: g.to(cmd) }),
        lit(["+", "-", "*", "/", "%", "<", ">", "!"], "oper", { trans: stayTrans }),
      ] as const;

    cmd.skipSpaces().onNewline(g.to(cmd)).rules(
      ...common(g.to(arg), arg),
      hyphenIdent({
        prevNot: cs.hyphenIdent,
        table: psKwds,
        fallback: "func",
        trans: g.to(arg),
        wordTrans: [
          { word: "foreach", trans: g.to(forIn) },
          ...["else", "do", "try", "finally", "begin", "process", "end"].map((word) => ({
            word,
            trans: g.to(cmd),
          })),
        ],
      }),
    );

    arg
      .skipSpaces()
      .onNewline(g.to(cmd))
      .rules(
        ...common(g.to(arg), arg),
        hyphenIdent({ prevNot: cs.hyphenIdent, callParen: true }),
      );

    forIn.skipSpaces().onNewline(g.to(cmd)).rules(
      ...common(g.stay(), forIn),
      hyphenIdent({
        prevNot: cs.hyphenIdent,
        table: psIn,
        callParen: true,
        wordTrans: [{ word: "in", trans: g.to(arg) }],
      }),
    );
  },
);
