import {
  cs,
  defineLang,
  ident,
  identRule,
  lineComment,
  lit,
  type ModeRef,
  nextRune,
  number,
  p,
  rule,
  sigil,
  sigilIdent,
  type Trans,
  words,
} from "../dsl/index.ts";

const batCmdWords =
  "echo if for else call start set setlocal endlocal goto exit shift rem";
const batCmds = words({
  foldCase: true,
  kwd: batCmdWords,
});
const batOnOff = words({ foldCase: true, kwd: "on off" });
const batIfKwds = words({
  foldCase: true,
  kwd: "not exist defined errorlevel equ neq lss leq gtr geq " + batCmdWords,
});
const batIn = words({ foldCase: true, kwd: "in" });
const batDo = words({ foldCase: true, kwd: "do" });

export default defineLang(
  {
    name: "bat",
    aliases: ["cmd", "batch", "dos"],
    group: "shell",
    extensions: ["bat", "cmd"],
  },
  (g) => {
    const cmd = g.mode("cmd");
    const arg = g.mode("arg");
    const echo = g.mode("echo");
    const ifCond = g.mode("ifCond");
    const forIn = g.mode("forIn");
    const forDo = g.mode("forDo");

    const batPercentVar = (tr?: Trans) =>
      rule(
        p
          .seq(
            "%",
            p.choice(
              p.seq("%", p.char(cs.alpha)),
              p.seq("~", p.span(cs.alnum, { min: 1 })),
              p.char(cs.digit.union("*")),
              p.seq(p.char(cs.identStart), p.span(cs.identCont), "%"),
            ),
          )
          .emit("var"),
        tr ? { trans: tr } : undefined,
      );
    const batBangVar = (tr?: Trans) =>
      sigilIdent("!", { close: "!", emit: "var", trans: tr });

    const dblStr = g.interpString("dblStr", {
      close: '"',
      multiline: false,
      extraRules: [batPercentVar(), batBangVar()],
    });

    const common = (
      dblRet: ModeRef,
      clearEchoCmd: Trans,
      atTrans: Trans,
      lparenTrans: Trans,
      punctTrans: Trans,
    ) =>
      [
        lineComment("::", { atLineStart: true, trans: g.to(arg) }),
        sigil(":", {
          start: cs.nonSpace,
          cont: cs.nonSpace,
          atLineStart: true,
          emit: "section",
          trans: g.to(arg),
        }),
        rule(
          p.seq(p.litFold("rem"), p.spaceOrEof(), p.span(cs.not("\n"))).emit("cmnt"),
          { atLineStart: true, trans: g.to(arg) },
        ),
        nextRune("^", "esc", { trans: clearEchoCmd }),
        lit('"', "str", { trans: g.push(dblStr, { returnTo: dblRet }) }),
        batPercentVar(clearEchoCmd),
        lit("%", undefined, { trans: clearEchoCmd }),
        batBangVar(clearEchoCmd),
        lit("!", undefined, { trans: clearEchoCmd }),
        number({ trans: clearEchoCmd }),
        lit(["&", "|"], "oper", { trans: g.to(cmd) }),
        lit("@", "oper", { trans: atTrans }),
        lit([">", "<", "="], "oper", { trans: clearEchoCmd }),
        lit("(", "punct", { trans: lparenTrans }),
        lit(")", "punct", { trans: clearEchoCmd }),
        lit([".", ","], "punct", { trans: punctTrans }),
      ] as const;

    const batCmdIdent = identRule()
      .onWord("echo", g.to(echo))
      .onWord("if", g.to(ifCond))
      .onWord("for", g.to(forIn))
      .onWords(["else", "call", "start"], g.to(cmd));

    cmd.skipSpaces().onNewline(g.to(cmd)).rules(
      ...common(arg, g.to(arg), g.stay(), g.to(cmd), g.stay()),
      batCmdIdent.table(batCmds).fallback("func").trans(g.to(arg)),
    );

    arg
      .skipSpaces()
      .onNewline(g.to(cmd))
      .rules(...common(arg, g.stay(), g.stay(), g.to(cmd), g.stay()), ident());

    const wordRun = p.seq(p.char(cs.identStart), p.span(cs.identCont));
    echo.skipSpaces().onNewline(g.to(cmd)).rules(
      ...common(arg, g.to(arg), g.to(arg), g.to(cmd), g.to(arg)),
      rule(
        p.choice(
          p.seq(
            wordRun.classify(batOnOff, "plain"),
            p.look(
              p.seq(p.span(cs.ws), p.choice(p.atLimit(), p.char(cs.nl.union("&|")))),
            ),
          ),
          wordRun,
        ),
        { trans: g.to(arg) },
      ),
    );

    ifCond
      .skipSpaces()
      .onNewline(g.to(cmd))
      .rules(
        ...common(ifCond, g.stay(), g.stay(), g.to(cmd), g.stay()),
        batCmdIdent
          .table(batIfKwds)
          .onWords(["set", "setlocal", "endlocal", "goto", "exit", "shift"], g.to(arg)),
      );

    forIn
      .skipSpaces()
      .onNewline(g.to(cmd))
      .rules(
        ...common(forIn, g.stay(), g.stay(), g.to(cmd), g.stay()),
        identRule({ table: batIn }).onWord("in", g.to(forDo)),
      );

    forDo
      .skipSpaces()
      .onNewline(g.to(cmd))
      .rules(
        ...common(forDo, g.stay(), g.stay(), g.stay(), g.stay()),
        identRule({ table: batDo }).onWord("do", g.to(cmd)),
      );
  },
);
