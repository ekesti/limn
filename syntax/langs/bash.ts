import {
  balancedRule,
  type BodyAction,
  cs,
  defineDerivedLang,
  defineLang,
  delimEmbed,
  esc,
  heredoc,
  ident,
  identRule,
  lineComment,
  lit,
  nextRune,
  number,
  p,
  rule,
  sigil,
  skip,
  string,
  type SyntaxLang,
  type SyntaxRule,
  type Trans,
  trans,
  words,
} from "../dsl/index.ts";

const BASH_KEYWORDS =
  "break case continue coproc declare do done elif else esac exit export fi for function if in local readonly return select set then time typeset unset until while";
const BASH_FUNC_LIST = ["builtin", "command", "doas", "env", "exec", "nohup", "sudo"];
const BASH_CONSTS = "true false";
const BASH_META_SPACE = cs.allWs.union(";|&<>(){}\"'#=");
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
const BASH_OPER_CONT = cs.of("|&><=");
const bashVarAssignLook = p.choice(
  "=",
  "+=",
  p.seq("[", p.span(cs.not("]\n")), "]", p.choice("=", "+=")),
);

const bashParamSkip = skip()
  .pat(p.repeat(p.seq("\\", p.anyUtf8()), 1))
  .pat(p.seq("$", skip().quote("'", { multiline: true })))
  .quote('"', { multiline: true })
  .quote("'", { multiline: true, raw: true })
  .quote("`", { multiline: true });
const bashSkip = bashParamSkip
  .pat(p.seq(p.char(cs.allWs.union(";")), "#", p.span(cs.not("\n"))));

function bashDollarRules(
  makeMode: boolean,
  makeDollarMode: string,
  subshell: BodyAction,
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
      balancedRule("${", "}", "var", {
        skip: bashParamSkip,
        trans: tr,
      }),
      lit("$((", "kwd", { trans: trans.push("arith", { returnTo }) }),
      delimEmbed({
        open: "$(",
        close: ")",
        body: subshell,
        skip: bashSkip,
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
  filenames?: readonly string[];
  extensions?: readonly string[];
  internal?: boolean;
  makeMode: boolean;
}): SyntaxLang {
  const { name, aliases, filenames, extensions, internal, makeMode } = opts;

  return defineLang(
    { name, aliases, filenames, extensions, internal, group: "shell" },
    (g) => {
      const cmd = g.mode("cmd");
      const assign = g.mode("assign");
      const arg = g.mode("arg");
      const funcName = g.mode("funcName");
      const argExpectIn = g.mode("argExpectIn");
      const argInTest = g.mode("argInTest");
      const dstr = g.mode("dstr");
      const makeSstr = makeMode ? g.mode("makeSstr") : undefined;
      const arithPair = g.delimPair({
        name: "arith",
        nestedName: "arithNested",
        open: "(",
        close: ")",
        outerClose: "))",
        outerCloseKind: "kwd",
      });
      const heredocStr = makeMode ? undefined : g.mode("heredocStr");
      const makeDollar = makeMode ? g.mode("makeDollar") : undefined;
      const subshell: BodyAction = makeMode ? { embed: "bash" } : { embedMode: cmd };
      const backtickBody = p.repeat(
        p.choice(
          p.span(cs.not("`\\"), { min: 1 }),
          p.seq("\\", p.char(cs.any)),
        ),
      );

      funcName
        .skipSpaces()
        .onNewline(g.to(cmd))
        .onDefault(g.toReconsume(arg))
        .rules(
          ident({ cont: cs.hyphenIdent, fallback: "func", trans: g.to(arg) }),
        );

      const cmdIdent = identRule({ cont: cs.hyphenIdent, table: bashCmdTable })
        .checks(
          {
            when: "beforeTable",
            match: bashVarAssignLook,
            emit: "var",
            noSpace: true,
            trans: g.to(assign),
          },
          {
            when: "beforeTable",
            match: p.seq(p.char(cs.of("/.")), p.span(BASH_META_SPACE.invert())),
            emit: "func",
            consume: true,
            noSpace: true,
            trans: g.to(arg),
          },
        )
        .fallback("func")
        .onWords(BASH_CMD_INTRO, g.to(cmd))
        .onWord("function", g.to(funcName))
        .onWords(BASH_EXPECT_IN, g.to(argExpectIn))
        .onWords(BASH_FUNC_LIST, g.to(cmd))
        .trans(g.to(arg))
        .toRule();

      const bashHeredocRules: SyntaxRule[] = [];
      if (heredocStr) {
        const bashDelimWord = p.span(cs.not(cs.allWs, "'\"\\;|&<>()"), { min: 1, max: 32 });
        const bashDoc = heredoc().restOfLine(p.span(cs.not("\n")).embedMode(arg));
        const bashQuotedDoc = bashDoc
          .delim((cap) =>
            p.choice(
              p.seq("'", p.look(p.char(cs.identStart)), cap(bashDelimWord), "'"),
              p.seq('"', p.look(p.char(cs.identStart)), cap(bashDelimWord), '"'),
              p.seq("\\", p.look(p.char(cs.identStart)), cap(bashDelimWord)),
            ),
          )
          .bodyEmbedByDelim();
        const bashInterpDoc = bashDoc
          .delim((cap) => p.seq(p.look(p.char(cs.identStart)), cap(bashDelimWord)))
          .bodyMode(heredocStr, "str");
        bashHeredocRules.push(
          bashQuotedDoc.open("<<-", { strip: "tab" }).toRule({ trans: g.to(cmd) }),
          bashInterpDoc.open("<<-", { strip: "tab" }).toRule({ trans: g.to(cmd) }),
          bashQuotedDoc.open("<<").toRule({ trans: g.to(cmd) }),
          bashInterpDoc.open("<<").toRule({ trans: g.to(cmd) }),
        );
      }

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
          ...(makeMode ? [] : [nextRune("\\", "esc", { trans: toArg })]),
          lineComment("#", { prevIn: cs.allWs.union(";") }),
          ...(makeSstr
            ? [lit("'", "str", { trans: g.push(makeSstr, { returnTo: isCmd ? arg : m }) })]
            : [string("'", { multiline: true, escape: esc.none, trans: toArg })]),
          lit('"', "str", { trans: g.push(dstr, { returnTo: isCmd ? arg : m }) }),
          string("'", {
            prefix: "$",
            multiline: true,
            escape: esc.backslash("hex2", "u4", "u8", "oct3"),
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
          ...bashHeredocRules,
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
                  body: { embedMode: cmd },
                  skip: bashSkip,
                  trans: toArg,
                }),
                delimEmbed({
                  open: ">(",
                  close: ")",
                  body: { embedMode: cmd },
                  skip: bashSkip,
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
            ? [lit("((", "kwd", { trans: g.push(arithPair.outer, { returnTo: arg }) })]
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
            { prevIn: cs.ws.union("=(&"), trans: toArg },
          ),
          ident({ start: cs.digit, cont: cs.digit.union("."), prevIn: cs.ws.union("=(&") }),
        );

        if (isCmd) {
          rules.push(
            sigil(".", { stop: BASH_META_SPACE, emit: "func", trans: g.to(arg) }),
            sigil("/", { stop: BASH_META_SPACE, emit: "func", trans: g.to(arg) }),
            cmdIdent,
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
              lit("in", "kwd", { requireSpaceAfter: true, trans: g.to(arg) }),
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
              { prevIn: cs.ws.union("=") },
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

      arithPair.wire([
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
      ]);

      if (heredocStr) {
        heredocStr
          .defaultKind("str")
          .onNewline(g.stay())
          .rules(
            nextRune("\\", "esc"),
            ...bashDollarRules(false, "makeDollar", subshell),
          );
      }

      if (makeSstr) {
        makeSstr
          .defaultKind("str")
          .onNewline(g.stay())
          .rules(
            lit("'", "str", { trans: g.pop() }),
            lit("$$", "esc"),
            balancedRule("$(", ")", "var"),
            balancedRule("${", "}", "var"),
            lit(["$@", "$<", "$^", "$+", "$|", "$?", "$*"], "var"),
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
    aliases: ["sh", "shell", "zsh", "console"],
    filenames: [
      ".bashrc",
      ".bash_profile",
      ".bash_login",
      ".bash_logout",
      ".profile",
      ".zshrc",
      ".zshenv",
      ".zprofile",
      ".zlogin",
      ".zlogout",
      "pkgbuild",
      "apkbuild",
    ],
    extensions: ["sh", "bash", "zsh"],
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
