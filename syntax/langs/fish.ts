import {
  cs,
  defineLang,
  delimEmbed,
  ident,
  identRule,
  lineComment,
  lit,
  nextRune,
  p,
  rule,
  sigil,
  skip,
  type SyntaxRule,
  words,
} from "../dsl/index.ts";

const FISH_KEYWORDS =
  "and begin break case continue else end for function if in not or return set switch time while";
const FISH_WRAPPERS = ["builtin", "command", "doas", "env", "eval", "exec", "nohup", "sudo"];
const FISH_CONSTS = "true false";
const FISH_CMD_INTRO = ["if", "else", "while", "begin", "and", "or", "not", "time"];
const FISH_OPER_CONT = cs.of("|&><=");
const FISH_FLAG_START = cs.alpha.union("_-");

const fishCmdTable = words({
  kwd: FISH_KEYWORDS,
  func: FISH_WRAPPERS,
  const: FISH_CONSTS,
});
const fishInTable = words({ kwd: "in" });

const fishQuoteSkip = skip()
  .quote('"', { multiline: true })
  .quote("'", { multiline: true });
const fishSkip = fishQuoteSkip
  .pat(p.seq("\\", p.anyUtf8()))
  .pat(p.seq(p.char(cs.allWs.union(";")), "#", p.span(cs.not("\n"))));

export default defineLang(
  {
    name: "fish",
    group: "shell",
    extensions: ["fish"],
  },
  (g) => {
    const cmd = g.mode("cmd");
    const assign = g.mode("assign");
    const arg = g.mode("arg");
    const argExpectIn = g.mode("argExpectIn");
    const dstr = g.mode("dstr");
    // Fish single-quoted strings only escape `\'` and `\\` (unlike POSIX/Bash raw single quotes
    // and unlike full backslash escapes).
    const sstr = g.interpString("sstr", {
      close: "'",
      multiline: true,
      escLits: ["\\'", "\\\\"],
    });

    const cmdIdent = identRule({ cont: cs.hyphenIdent, table: fishCmdTable })
      // Inline env override before a command: `FOO=bar git status`
      .checks({
        when: "beforeTable",
        match: "=",
        emit: "var",
        noSpace: true,
        trans: g.to(assign),
      })
      .fallback("func")
      .onWords(FISH_CMD_INTRO, g.to(cmd))
      .onWord("for", g.to(argExpectIn))
      .onWords(FISH_WRAPPERS, g.to(cmd))
      .trans(g.to(arg))
      .toRule();

    const modeList = [
      [cmd, "cmd"],
      [assign, "assign"],
      [arg, "arg"],
      [argExpectIn, "argExpectIn"],
    ] as const;

    for (const [m, mName] of modeList) {
      const isCmd = mName === "cmd";
      const isAssign = mName === "assign";
      const toArg = isCmd ? g.to(arg) : undefined;

      const rules: SyntaxRule[] = [];
      if (isAssign) {
        rules.push(lit([" ", "\t", "\r"], "plain", { trans: g.to(cmd) }));
      }
      rules.push(
        lit(["\\\r\n", "\\\n"], "plain", { trans: isAssign ? g.to(cmd) : undefined }),
        nextRune("\\", "esc", { trans: toArg }),
        lineComment("#", { prevIn: cs.allWs.union(";") }),
        lit("'", "str", { trans: g.push(sstr, { returnTo: isCmd ? arg : m }) }),
        lit('"', "str", { trans: g.push(dstr, { returnTo: isCmd ? arg : m }) }),
        delimEmbed({
          open: "$(",
          close: ")",
          body: { embedMode: cmd },
          skip: fishSkip,
          trans: toArg,
        }),
        delimEmbed({
          open: "(",
          close: ")",
          body: { embedMode: cmd },
          skip: fishSkip,
          trans: toArg,
        }),
        // Indirect and standard variables: $$var, $var
        rule(
          p.seq(p.span(cs.of("$"), { min: 1 }), p.char(cs.identStart), p.span(cs.identCont)).emit("var"),
          toArg ? { trans: toArg } : undefined,
        ),
        lit("$", "plain", { trans: toArg }),
        sigil("-", {
          start: cs.identStart.union("-"),
          cont: cs.hyphenIdent,
          prevIn: cs.ws.union("|("),
          emit: "prop",
          trans: toArg,
        }),
        lit("-", "oper", { prevIn: cs.ws, nextIn: FISH_FLAG_START }),
        lit(["&|", "&&", "||"], "oper", { trans: g.to(cmd) }),
        lit(["&>>", "&>", "2>&1", "2>", "^^", "^"], "oper", { trans: toArg }),
        sigil("|", { cont: FISH_OPER_CONT, emit: "oper", trans: g.to(cmd) }),
        sigil("&", { cont: FISH_OPER_CONT, emit: "oper", trans: g.to(cmd) }),
        sigil(">", { cont: FISH_OPER_CONT, emit: "oper", trans: toArg }),
        sigil("<", { cont: FISH_OPER_CONT, emit: "oper", trans: toArg }),
        lit(";", "punct", { trans: g.to(cmd) }),
        lit(["[", "]", "{", "}", ","], "punct", { trans: toArg }),
        lit("=", "oper"),
        rule(
          p.seq(
            p
              .seq(
                p.span(cs.digit, { min: 1 }),
                p.opt(p.seq(".", p.span(cs.digit, { min: 1 }))),
              )
              .emit("num"),
            p.notLook(p.char(cs.identCont.union("./-:"))),
          ),
          { prevIn: cs.ws.union("=[("), trans: toArg },
        ),
        ident({ start: cs.digit, cont: cs.digit.union("."), prevIn: cs.ws.union("=[(") }),
      );

      if (isCmd) {
        const fishCmdChar = cs.not(cs.allWs, ";|&<>()\"'#");
        rules.push(
          cmdIdent,
          rule(
            p.seq(p.char(fishCmdChar.exclude(cs.identStart)), p.span(fishCmdChar)).emit("func"),
            { trans: g.to(arg) },
          ),
        );
      } else if (mName === "argExpectIn") {
        rules.push(
          identRule({ table: fishInTable })
            .onWord("in", g.to(arg))
            .toRule(),
        );
      } else if (!isAssign) {
        rules.push(
          rule(p.span(cs.hyphenIdent, { min: 1 }).emit("plain"), { prevIn: cs.ws }),
        );
      }

      if (!isAssign) m.skipSpaces();
      if (!isCmd) m.onNewline(g.to(cmd));
      m.rules(...rules);
    }

    dstr
      .defaultKind("str")
      .rules(
        lit('"', "str", { trans: g.pop() }),
        nextRune("\\", "esc"),
        delimEmbed({
          open: "$(",
          close: ")",
          body: { embedMode: cmd },
          skip: fishSkip,
        }),
        rule(
          p.seq(p.span(cs.of("$"), { min: 1 }), p.char(cs.identStart), p.span(cs.identCont)).emit("var"),
        ),
        lit("$", "str"),
      );
  },
);
