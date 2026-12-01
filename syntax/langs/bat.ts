import {
  COMMENT_TODO_WORDS,
  cs,
  defineLang,
  ident,
  lineComment,
  lit,
  number,
  p,
  rule,
  sigil,
  sigilIdent,
  string,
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

    const common = (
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
          p.seq(p.litFold("rem"), p.spaceOrEof(), p.span(cs.not("\n"))).emit("cmnt", {
            words: COMMENT_TODO_WORDS,
          }),
          { atLineStart: true, trans: g.to(arg) },
        ),
        string('"', { escape: "none", trans: clearEchoCmd }),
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
          { trans: clearEchoCmd },
        ),
        lit("%", undefined, { trans: clearEchoCmd }),
        sigilIdent("!", { close: "!", emit: "var", trans: clearEchoCmd }),
        lit("!", undefined, { trans: clearEchoCmd }),
        number({ trans: clearEchoCmd }),
        lit(["&", "|"], "oper", { trans: g.to(cmd) }),
        lit("@", "oper", { trans: atTrans }),
        lit([">", "<", "="], "oper", { trans: clearEchoCmd }),
        lit("(", "punct", { trans: lparenTrans }),
        lit(")", "punct", { trans: clearEchoCmd }),
        lit([".", ","], "punct", { trans: punctTrans }),
      ] as const;

    cmd.skipSpaces().onNewline(g.to(cmd)).rules(
      ...common(g.to(arg), g.stay(), g.to(cmd), g.stay()),
      ident({
        table: batCmds,
        fallback: "func",
        trans: g.to(arg),
        wordTrans: [
          { word: "echo", trans: g.to(echo) },
          { word: "if", trans: g.to(ifCond) },
          { word: "for", trans: g.to(forIn) },
          { word: "else", trans: g.to(cmd) },
          { word: "call", trans: g.to(cmd) },
          { word: "start", trans: g.to(cmd) },
        ],
      }),
    );

    arg
      .skipSpaces()
      .onNewline(g.to(cmd))
      .rules(...common(g.stay(), g.stay(), g.to(cmd), g.stay()), ident());

    const wordRun = p.seq(p.char(cs.identStart), p.span(cs.identCont));
    echo.skipSpaces().onNewline(g.to(cmd)).rules(
      ...common(g.to(arg), g.to(arg), g.to(cmd), g.to(arg)),
      rule(
        p.choice(
          p.seq(
            wordRun.classify(batOnOff, "plain"),
            p.look(
              p.seq(p.span(cs.ws), p.choice(p.atLimit(), p.char(cs.of("\n\r&|")))),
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
        ...common(g.stay(), g.stay(), g.to(cmd), g.stay()),
        ident({
          table: batIfKwds,
          wordTrans: [
            { word: "echo", trans: g.to(echo) },
            { word: "if", trans: g.to(ifCond) },
            { word: "for", trans: g.to(forIn) },
            { word: "else", trans: g.to(cmd) },
            { word: "call", trans: g.to(cmd) },
            { word: "start", trans: g.to(cmd) },
            { word: "set", trans: g.to(arg) },
            { word: "setlocal", trans: g.to(arg) },
            { word: "endlocal", trans: g.to(arg) },
            { word: "goto", trans: g.to(arg) },
            { word: "exit", trans: g.to(arg) },
            { word: "shift", trans: g.to(arg) },
          ],
        }),
      );

    forIn
      .skipSpaces()
      .onNewline(g.to(cmd))
      .rules(
        ...common(g.stay(), g.stay(), g.to(cmd), g.stay()),
        ident({ table: batIn, wordTrans: [{ word: "in", trans: g.to(forDo) }] }),
      );

    forDo
      .skipSpaces()
      .onNewline(g.to(cmd))
      .rules(
        ...common(g.stay(), g.stay(), g.stay(), g.stay()),
        ident({ table: batDo, wordTrans: [{ word: "do", trans: g.to(cmd) }] }),
      );
  },
);
