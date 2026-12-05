import {
  esc,
  balancedRule,
  blockComment,
  cs,
  defineLang,
  identRule,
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
    const subPair = g.delimPair({
      name: "subExpr",
      nestedName: "subNested",
      open: "(",
      close: ")",
      outerCloseKind: "kwd",
    });
    const psInterpRules = [
      nextRune("`", "esc"),
      lit("$(", "kwd", { trans: g.push(subPair.outer) }),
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
        rule(p.seq('@"', p.span(cs.ws), p.newline()).emit("str"), {
          trans: g.push(hereDblStr, { returnTo: ret }),
        }),
        rule(p.seq("@'", p.span(cs.ws), p.newline()).emit("str"), {
          trans: g.push(hereSglStr, { returnTo: ret }),
        }),
      ] as const;

    const common = (dblRet: ModeRef, stayTrans?: Trans, cmdTrans?: Trans) =>
      [
        blockComment("<#", "#>"),
        lineComment("#"),
        nextRune("`", "esc", { trans: stayTrans }),
        ...hereOpen(dblRet),
        lit('"', "str", { trans: g.push(dblStr, { returnTo: dblRet }) }),
        string("'", { multiline: true, escape: esc.doubled, trans: stayTrans }),
        balancedRule("${", "}", "var", { trans: stayTrans }),
        ...(cmdTrans
          ? [
              lit("@(", "punct", { trans: cmdTrans }),
              lit("$(", "kwd", { trans: cmdTrans }),
            ]
          : [
              lit("@(", "punct", { trans: g.push(subPair.nested) }),
              lit("$(", "kwd", { trans: g.push(subPair.nested) }),
            ]),
        sigil("$", {
          start: PS_VAR,
          cont: PS_VAR,
          emit: "var",
          table: psConsts,
          trans: stayTrans,
        }),
        lit("$", undefined, { trans: stayTrans }),
        sigilHyphen("-", {
          prevIn: cs.allWs.union("({|;,="),
          emit: "prop",
          table: psOpers,
          trans: stayTrans,
        }),
        number({ prevNot: cs.hyphenIdent, trans: stayTrans }),
        lit([";", "{", "}"], "punct", { trans: cmdTrans }),
        lit(["(", ")", "[", "]", ".", ",", ":"], "punct", { trans: stayTrans }),
        lit(["&&", "||", "&", "|"], "oper", { trans: cmdTrans }),
        lit("==", "oper", { trans: stayTrans }),
        lit("=", "oper", { trans: cmdTrans }),
        lit(["+", "-", "*", "/", "%", "<", ">", "!"], "oper", { trans: stayTrans }),
      ] as const;

    const psIdent = identRule({ cont: cs.hyphenIdent, prevNot: cs.hyphenIdent });

    cmd.skipSpaces().onNewline(g.to(cmd)).rules(
      ...common(arg, g.to(arg), g.to(cmd)),
      psIdent
        .table(psKwds)
        .fallback("func")
        .onWord("foreach", g.to(forIn))
        .onWords(
          ["else", "do", "try", "finally", "begin", "process", "end", "function", "filter"],
          g.to(cmd),
        )
        .trans(g.to(arg)),
    );

    arg
      .skipSpaces()
      .onNewline(g.to(cmd))
      .rules(...common(arg, g.to(arg), g.to(cmd)), psIdent.callParen());

    forIn.skipSpaces().onNewline(g.to(cmd)).rules(
      ...common(forIn, g.stay(), g.to(cmd)),
      psIdent.table(psIn).callParen().onWord("in", g.to(arg)),
    );

    subPair.wire((m) => [
      ...common(m),
      psIdent.table(psKwds).callParen().toRule(),
    ]);
  },
);
