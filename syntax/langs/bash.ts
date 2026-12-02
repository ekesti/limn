import {
  BALANCED_QUOTES,
  balancedRule,
  cs,
  defineDerivedLang,
  defineLang,
  delimEmbed,
  HASH_BALANCED_SKIP,
  ident,
  lineComment,
  lit,
  type ModeRef,
  nextRune,
  number,
  p,
  rule,
  sigil,
  string,
  type SyntaxLang,
  type SyntaxRule,
  type SyntaxWordTrans,
  type Trans,
  trans,
  words,
} from "../dsl/index.ts";

const BASH_KEYWORDS =
  "break case continue coproc declare do done elif else esac exit export fi for function if in local readonly return select set then time typeset unset until while";
const BASH_FUNC_LIST = ["builtin", "command", "doas", "env", "exec", "nohup", "sudo"];
const BASH_CONSTS = "true false";
const BASH_META_SPACE = cs.of(" \t\n\r;|&<>(){}\"'#=");
const BASH_FLAG_START = cs.alpha.union("_-");
const BASH_CMD_INTRO = [
  "if",
  "elif",
  "else",
  "then",
  "while",
  "until",
  "do",
  "time",
  "coproc",
];
const BASH_EXPECT_IN = ["for", "case", "select"];

const bashCmdTable = words({
  kwd: BASH_KEYWORDS,
  func: BASH_FUNC_LIST,
  const: BASH_CONSTS,
});
const bashInTable = words({ kwd: "in" });
const BASH_OPER_CONT = cs.of("|&><=");

type SubshellTarget =
  | { readonly selfMode: ModeRef }
  | { readonly direct: string };

function bashDollarRules(
  makeMode: boolean,
  makeDollarMode: string,
  subshell: SubshellTarget,
  tr?: Trans,
): SyntaxRule[] {
  const rules: SyntaxRule[] = [];
  if (makeMode) {
    const returnTo = tr && "mode" in tr ? tr.mode : undefined;
    rules.push(
      lit("$", "plain", {
        nextIn: cs.of("$"),
        trans: trans.push(makeDollarMode, { returnTo }),
      }),
      balancedRule("$(", ")", "var", { trans: tr }),
      balancedRule("${", "}", "var", { trans: tr }),
      lit(["$<", "$^", "$+", "$|"], "var", { trans: tr }),
    );
  } else {
    const returnTo = tr && "mode" in tr ? tr.mode : undefined;
    rules.push(
      balancedRule("${", "}", "var", { skip: BALANCED_QUOTES, trans: tr }),
      lit("$((", "kwd", { trans: trans.push("arith", { returnTo }) }),
      delimEmbed({
        open: "$(",
        close: ")",
        ...subshell,
        skip: HASH_BALANCED_SKIP,
        trans: tr,
      }),
    );
  }
  rules.push(
    lit(
      [
        "$?", "$#", "$@", "$*", "$$", "$!",
        "$0", "$1", "$2", "$3", "$4", "$5", "$6", "$7", "$8", "$9",
      ],
      "var",
      { trans: tr },
    ),
    sigil("$", { start: cs.identCont, cont: cs.identCont, emit: "var", trans: tr }),
    lit("$", "plain", { trans: tr }),
  );
  return rules;
}

function buildBashSpec(opts: {
  name: string;
  aliases?: readonly string[];
  extensions?: readonly string[];
  internal?: boolean;
  makeMode: boolean;
}): SyntaxLang {
  const { name, aliases, extensions, internal, makeMode } = opts;

  return defineLang(
    { name, aliases, extensions, internal, group: "shell" },
    (g) => {
      const cmd = g.mode("cmd");
      const assign = g.mode("assign");
      const arg = g.mode("arg");
      const argExpectIn = g.mode("argExpectIn");
      const argInTest = g.mode("argInTest");
      const dstr = g.mode("dstr");
      const arith = g.mode("arith");
      const arithNested = g.mode("arithNested");
      const heredocStr = makeMode ? undefined : g.mode("heredocStr");
      const makeDollar = makeMode ? g.mode("makeDollar") : undefined;
      const subshell: SubshellTarget = makeMode ? { direct: "bash" } : { selfMode: cmd };
      const backtickBody = p.repeat(
        p.choice(
          p.span(cs.not("`\\"), { min: 1 }),
          p.seq("\\", p.char(cs.any)),
        ),
      );

      const cmdWordTrans: SyntaxWordTrans[] = [
        ...BASH_CMD_INTRO.map((w) => ({ word: w, trans: g.to(cmd) })),
        ...BASH_EXPECT_IN.map((w) => ({ word: w, trans: g.to(argExpectIn) })),
        ...BASH_FUNC_LIST.map((w) => ({ word: w, trans: g.to(cmd) })),
      ];

      const modeList = [
        [cmd, "cmd"],
        [assign, "assign"],
        [arg, "arg"],
        [argExpectIn, "argExpectIn"],
        [argInTest, "argInTest"],
      ] as const;

      for (const [m, mName] of modeList) {
        const isCmd = mName === "cmd";
        const isAssign = mName === "assign";
        const isInTest = mName === "argInTest";
        const toArg = isCmd ? g.to(arg) : undefined;

        const rules: SyntaxRule[] = [];
        if (isAssign) {
          rules.push(lit([" ", "\t", "\r"], "plain", { trans: g.to(cmd) }));
        }
        rules.push(
          lit(["\\\r\n", "\\\n"], "plain", {
            trans: isAssign ? g.to(cmd) : undefined,
          }),
          lineComment("#", { prevIn: cs.of(" \t\n;") }),
          string("'", { multiline: true, escape: "none", trans: toArg }),
          lit('"', "str", { trans: g.push(dstr, { returnTo: isCmd ? arg : m }) }),
          string("'", {
            prefix: "$",
            multiline: true,
            escape: "backslash",
            trans: toArg,
          }),
          rule(
            p.seq(
              p.lit("`").emit("punct"),
              makeMode ? backtickBody.embed("bash") : backtickBody.embedMode(cmd),
              p.opt(p.lit("`").emit("punct")),
            ),
            toArg ? { trans: toArg } : undefined,
          ),
          ...bashDollarRules(makeMode, "makeDollar", subshell, toArg),
          ...(makeMode
            ? []
            : ([true, false] as const).flatMap((stripTabs) => {
                const open = stripTabs ? "<<-" : "<<";
                const strip = stripTabs ? ("tab" as const) : undefined;
                const restOfLine = p.span(cs.not("\n")).embedMode(arg);
                const delimWord = p.span(cs.not(" \t\n\r'\"\\;|&<>()"), {
                  min: 1,
                  max: 32,
                });
                return [
                  rule(
                    p.heredoc({
                      open,
                      openKind: "oper",
                      strip,
                      delim: (cap) =>
                        p.choice(
                          p.seq("'", p.look(p.char(cs.identStart)), cap(delimWord), "'"),
                          p.seq('"', p.look(p.char(cs.identStart)), cap(delimWord), '"'),
                          p.seq("\\", p.look(p.char(cs.identStart)), cap(delimWord)),
                        ),
                      delimKind: "kwd",
                      restOfLine,
                      bodyKind: "str",
                    }),
                    { trans: g.to(cmd) },
                  ),
                  rule(
                    p.heredoc({
                      open,
                      openKind: "oper",
                      strip,
                      delim: (cap) => p.seq(p.look(p.char(cs.identStart)), cap(delimWord)),
                      delimKind: "kwd",
                      restOfLine,
                      bodyKind: "str",
                      bodyMode: heredocStr,
                    }),
                    { trans: g.to(cmd) },
                  ),
                ];
              })),
          ...(makeMode && isCmd
            ? [rule(p.span(cs.of("@-+"), { min: 1 }).emit("oper"), { atLineStart: true })]
            : []),
          sigil("-", {
            start: cs.identStart.union("-"),
            cont: cs.hyphenIdent,
            prevIn: cs.ws.union("|("),
            emit: "prop",
            trans: toArg,
          }),
          lit("-", "oper", { nextIn: BASH_FLAG_START }),
          ...(makeMode
            ? []
            : [
                delimEmbed({
                  open: "<(",
                  close: ")",
                  selfMode: cmd,
                  skip: HASH_BALANCED_SKIP,
                  trans: toArg,
                }),
                delimEmbed({
                  open: ">(",
                  close: ")",
                  selfMode: cmd,
                  skip: HASH_BALANCED_SKIP,
                  trans: toArg,
                }),
              ]),
          sigil("|", { cont: BASH_OPER_CONT, emit: "oper", trans: isInTest ? undefined : g.to(cmd) }),
          lit(["&>>", "&>"], "oper", { trans: toArg }),
          sigil("&", { cont: BASH_OPER_CONT, emit: "oper", trans: isInTest ? undefined : g.to(cmd) }),
          sigil(">", { cont: BASH_OPER_CONT, emit: "oper", trans: toArg }),
          sigil("<", { cont: BASH_OPER_CONT, emit: "oper", trans: toArg }),
          sigil("!", { cont: BASH_OPER_CONT, emit: "oper" }),
          lit(["+=", "=~", "="], "oper"),
          lit([";", "{"], "punct", { trans: g.to(cmd) }),
          lit("[", "punct", { trans: g.to(isCmd ? argInTest : arg) }),
          lit(")", "punct", { trans: g.to(cmd) }),
          lit(["]", "}"], "punct", { trans: g.to(arg) }),
          ...(isCmd || mName === "argExpectIn"
            ? [lit("((", "kwd", { trans: g.push(arith, { returnTo: arg }) })]
            : []),
          lit("(", "punct", { trans: isCmd ? undefined : g.to(arg) }),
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
            { prevIn: cs.of(" \t=(&"), trans: toArg },
          ),
          ident({ start: cs.digit, cont: cs.digit.union("."), prevIn: cs.of(" \t=(&") }),
        );

        const bashVarAssignLook = p.choice(
          "=",
          "+=",
          p.seq("[", p.span(cs.not("]\n")), "]", p.choice("=", "+=")),
        );

        if (isCmd) {
          rules.push(
            sigil(".", { stop: BASH_META_SPACE, emit: "func", trans: g.to(arg) }),
            sigil("/", { stop: BASH_META_SPACE, emit: "func", trans: g.to(arg) }),
            rule(
              p.seq(p.char(cs.identStart), p.span(cs.identCont), p.look(bashVarAssignLook)).emit("var"),
              { trans: g.to(assign) },
            ),
            rule(
              p
                .seq(
                  p.char(cs.identStart),
                  p.span(cs.hyphenIdent),
                  p.char(cs.of("/.")),
                  p.span(BASH_META_SPACE.invert()),
                )
                .emit("func"),
              { trans: g.to(arg) },
            ),
            ident({
              cont: cs.hyphenIdent,
              table: bashCmdTable,
              fallback: "func",
              wordTrans: cmdWordTrans,
              trans: g.to(arg),
            }),
            lit(["@", "\\"], "plain"),
          );
        } else {
          rules.push(
            rule(
              p.seq(p.char(cs.identStart), p.span(cs.identCont), p.look(bashVarAssignLook)).emit("var"),
              { prevIn: cs.ws },
            ),
          );
          if (mName === "argExpectIn") {
            rules.push(
              ident({
                cont: cs.hyphenIdent,
                table: bashInTable,
                requireTableHit: true,
                trans: g.to(arg),
              }),
            );
          }
          rules.push(
            rule(
              p
                .seq(
                  p.choice("true", "false"),
                  p.choice(p.atLimit(), p.look(p.char(BASH_META_SPACE))),
                )
                .emit("const"),
              { prevIn: cs.of(" \t=") },
            ),
            ident({ cont: cs.hyphenIdent }),
          );
        }

        m.skipSpaces(!isAssign)
          .onNewline(g.to(cmd))
          .rules(...rules);
        if (isCmd) m.onDefault(g.to(arg));
      }

      dstr
        .defaultKind("str")
        .onNewline(g.stay())
        .rules(
          lit('"', "str", { trans: g.pop() }),
          nextRune("\\", "esc"),
          ...bashDollarRules(makeMode, "makeDollar", subshell),
        );

      if (arith && arithNested) {
        const arithCommon = [
          lit("(", "punct", { trans: g.push(arithNested) }),
          number(),
          ...bashDollarRules(false, "makeDollar", subshell),
          lit(
            [
              "++", "--", "**", "<<=", ">>=", "<<", ">>", "<=", ">=", "==", "!=",
              "&&", "||", "+=", "-=", "*=", "/=", "%=", "&=", "|=", "^=",
              "+", "-", "*", "/", "%", "&", "|", "^", "~", "!", "=", "<", ">", "?", ":",
            ],
            "oper",
          ),
          lit([",", ";"], "punct"),
          ident({ fallback: "var" }),
        ] as const;

        arith
          .skipSpaces()
          .rules(
            lit("))", "kwd", { trans: g.pop() }),
            lit(")", "punct", { trans: g.pop() }),
            ...arithCommon,
          );
        arithNested
          .skipSpaces()
          .rules(lit(")", "punct", { trans: g.pop() }), ...arithCommon);
      }

      if (heredocStr) {
        heredocStr
          .defaultKind("str")
          .onNewline(g.stay())
          .rules(
            nextRune("\\", "esc"),
            ...bashDollarRules(false, "makeDollar", subshell),
          );
      }

      if (makeDollar) {
        makeDollar
          .onDefault(g.popReconsume())
          .rules(
            lit("$-", "var", { trans: g.pop() }),
            ...bashDollarRules(false, "makeDollar", subshell, g.pop()),
          );
      }
    },
  );
}

export default [
  buildBashSpec({
    name: "bash",
    aliases: ["sh", "shell", "zsh", "fish", "console"],
    extensions: ["sh", "bash", "zsh", "fish"],
    makeMode: false,
  }),
  defineDerivedLang({
    name: "bash-args",
    group: "shell",
    internal: true,
    baseLang: "bash",
    entryMode: "arg",
  }),
  buildBashSpec({
    name: "bash-make",
    internal: true,
    makeMode: true,
  }),
] satisfies readonly SyntaxLang[];
