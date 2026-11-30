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
  p,
  rule,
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
    const subExpr = g.mode("subExpr");
    const subNested = g.mode("subNested");
    const psInterpRules = [
      nextRune("`", "esc"),
      lit("$(", "kwd", { trans: g.push(subExpr) }),
      balancedRule("${", "}", "var"),
      sigil("$", { start: cs.identStart, cont: PS_VAR, emit: "var" }),
    ] as const;
    const dblStr = g.interpString("dblStr", {
      close: '"',
      multiline: true,
      popFallback: arg,
      extraRules: psInterpRules,
    });
    const hereDblStr = g
      .mode("hereDblStr")
      .defaultKind("str")
      .rules(
        lit('"@', "str", { atLineStart: true, trans: g.pop(arg) }),
        ...psInterpRules,
      );
    const hereSglStr = g
      .mode("hereSglStr")
      .defaultKind("str")
      .rules(lit("'@", "str", { atLineStart: true, trans: g.pop(arg) }));

    const hereOpen = (ret: ModeRef) =>
      [
        rule(p.seq('@"', p.span(cs.ws), p.opt("\r"), "\n").emit("str"), {
          trans: g.push(hereDblStr, { returnTo: ret }),
        }),
        rule(p.seq("@'", p.span(cs.ws), p.opt("\r"), "\n").emit("str"), {
          trans: g.push(hereSglStr, { returnTo: ret }),
        }),
      ] as const;

    const common = (stayTrans: Trans, dblRet: ModeRef) =>
      [
        blockComment("<#", "#>"),
        lineComment("#"),
        ...hereOpen(dblRet),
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

    const subRules = (m: ModeRef) =>
      [
        lit("(", "punct", { trans: g.push(subNested) }),
        lit(")", m === subExpr ? "kwd" : "punct", { trans: g.pop() }),
        blockComment("<#", "#>"),
        lineComment("#"),
        ...hereOpen(m),
        lit('"', "str", { trans: g.push(dblStr, { returnTo: m }) }),
        string("'", { multiline: true, escape: "doubled" }),
        balancedRule("${", "}", "var"),
        sigil("$", { start: PS_VAR, cont: PS_VAR, emit: "var", table: psConsts }),
        lit("$", undefined),
        sigilHyphen("-", {
          prevIn: cs.of(" \t\n\r({|;,="),
          emit: "prop",
          table: psOpers,
        }),
        number({ prevNot: cs.hyphenIdent }),
        lit([";", "{", "}", "[", "]", ".", ",", ":"], "punct"),
        lit(["&&", "||", "==", "&", "|", "=", "+", "-", "*", "/", "%", "<", ">", "!"], "oper"),
        hyphenIdent({ prevNot: cs.hyphenIdent, table: psKwds, callParen: true }),
      ] as const;

    subExpr.skipSpaces().rules(...subRules(subExpr));
    subNested.skipSpaces().rules(...subRules(subNested));
  },
);
