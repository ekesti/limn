import {
  balanced,
  CCBit,
  commentEol,
  delimEmbed,
  HYPHEN_IDENT_CONT,
  interpStringMode,
  type LangSpec,
  lit,
  type ModeDef,
  nextRuneRule,
  pat,
  patRule,
  prefixed,
  quoted,
  type RuleDef,
  tr,
  type TransSpec,
  word,
  type WordTransDef,
} from "../dsl/index.ts";

const BASH_KEYWORDS =
  "break case continue coproc declare do done elif else esac exit export fi for function if in local readonly return select set then time typeset unset until while";
const BASH_FUNC_LIST = ["builtin", "command", "doas", "env", "exec", "nohup", "sudo"];
const BASH_FUNCS = BASH_FUNC_LIST.join(" ");
const BASH_CONSTS = "true false";
const BASH_META_SPACE = " \t\n\r;|&<>(){}\"'#=";
const BASH_FLAG_START =
  "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ_-";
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

function bashDollarRules(makeMode: boolean, trans?: TransSpec): RuleDef[] {
  const rules: RuleDef[] = [];
  if (makeMode) {
    rules.push(
      lit(
        ["$"],
        "plain",
        tr.push("makeDollar", trans && "mode" in trans ? trans.mode : undefined),
        {
          nextBytes: "$",
        },
      ),
      balanced("$(", ")", "var", { trans }),
      balanced("${", "}", "var", { trans }),
      lit(["$<", "$^", "$+", "$|"], "var", trans),
    );
  } else {
    rules.push(
      balanced("${", "}", "var", { trans }),
      delimEmbed({ open: "$(", close: ")", direct: "bash", trans }),
    );
  }
  rules.push(
    lit(
      [
        "$?", "$#", "$@", "$*", "$$", "$!",
        "$0", "$1", "$2", "$3", "$4", "$5", "$6", "$7", "$8", "$9",
      ],
      "var",
      trans,
    ),
    prefixed("$", CCBit.IdentCont, CCBit.IdentCont, { emit: "var", trans }),
    lit(["$"], "plain", trans),
  );
  return rules;
}

function buildBashSpec(opts: {
  name: string;
  aliases?: readonly string[];
  extensions?: readonly string[];
  internal?: boolean;
  makeMode: boolean;
}): LangSpec {
  const { name, aliases, extensions, internal, makeMode } = opts;
  const cmdWordTrans: WordTransDef[] = [
    ...BASH_CMD_INTRO.map((w) => ({ word: w, trans: tr.set("cmd") })),
    ...BASH_EXPECT_IN.map((w) => ({ word: w, trans: tr.set("argExpectIn") })),
    ...BASH_FUNC_LIST.map((w) => ({ word: w, trans: tr.set("cmd") })),
  ];

  const makeCodeMode = (
    mName: "cmd" | "assign" | "arg" | "argExpectIn" | "argInTest",
  ): ModeDef => {
    const isCmd = mName === "cmd";
    const isAssign = mName === "assign";
    const isInTest = mName === "argInTest";
    const toArg = isCmd ? tr.set("arg") : undefined;

    const rules: RuleDef[] = [];
    if (isAssign) {
      rules.push(lit([" ", "\t", "\r"], "plain", tr.set("cmd")));
    }
    rules.push(
      lit(["\\\r\n", "\\\n"], "plain", isAssign ? tr.set("cmd") : undefined),
      commentEol(["#"], { boundaryBytes: " \t\n;", emitTodo: true }),
      quoted("'", { multiline: true, raw: true, emit: "str", trans: toArg }),
      lit(['"'], "str", tr.push("dstr", isCmd ? "arg" : mName)),
      quoted("'", {
        prefix: "$",
        multiline: true,
        escapes: true,
        emit: "str",
        trans: toArg,
      }),
      patRule(
        { firstBytes: "`" },
        pat.seq(
          pat.token(pat.lit("`"), "punct"),
          pat.embed(
            pat.repeat(
              pat.choice(
                pat.spanNot("`\\", 1),
                pat.seq(pat.lit("\\"), pat.notCls("")),
              ),
            ),
            { direct: "bash" },
          ),
          pat.opt(pat.token(pat.lit("`"), "punct")),
        ),
        toArg ? { trans: toArg } : undefined,
      ),
      ...bashDollarRules(makeMode, toArg),
      ...([true, false] as const).map((stripTabs) =>
        patRule(
          { firstBytes: "<" },
          pat.seq(
            pat.token(pat.lit(stripTabs ? "<<-" : "<<"), "oper"),
            pat.spanBytes(" \t"),
            pat.token(
              pat.seq(
                pat.opt(pat.bytes("'\"")),
                pat.look(pat.cls(CCBit.IdentStart)),
                pat.mark("delimStart"),
                pat.spanNot(" \t\n\r'\"\\;|&<>()", 1, 32),
                pat.mark("delimEnd"),
                pat.opt(pat.bytes("'\"")),
              ),
              "kwd",
            ),
            pat.embed(pat.spanNot("\n"), { direct: "bash-args" }),
            pat.lit("\n"),
            pat.mark("bodyStart"),
            pat.scanLineClose(
              "delimStart",
              "delimEnd",
              stripTabs ? "\t" : "",
              "bodyEnd",
              "closeEnd",
            ),
            pat.emit("bodyStart", "bodyEnd", "str"),
            pat.emit("bodyEnd", "closeEnd", "kwd"),
          ),
          { trans: tr.set("cmd") },
        ),
      ),
      prefixed("-", CCBit.IdentStart | CCBit.Hyphen, HYPHEN_IDENT_CONT, {
        boundaryBytes: " \t",
        emit: "prop",
        trans: toArg,
      }),
      lit(["-"], "oper", undefined, { nextBytes: BASH_FLAG_START }),
      prefixed("|", 0, 0, {
        extraContBytes: "|&><=",
        emit: "oper",
        trans: isInTest ? undefined : tr.set("cmd"),
      }),
      prefixed("&", 0, 0, {
        extraContBytes: "|&><=",
        emit: "oper",
        trans: isInTest ? undefined : tr.set("cmd"),
      }),
      prefixed(">", 0, 0, {
        extraContBytes: "|&><=",
        emit: "oper",
        trans: toArg,
      }),
      prefixed("<", 0, 0, {
        extraContBytes: "|&><=",
        emit: "oper",
        trans: toArg,
      }),
      prefixed("!", 0, 0, { extraContBytes: "|&><=", emit: "oper" }),
      lit(["="], "oper"),
      lit([";", "{"], "punct", tr.set("cmd")),
      lit(["["], "punct", tr.set(isCmd ? "argInTest" : "arg")),
      lit(["]", ")", "}"], "punct", tr.set("arg")),
      lit(["("], "punct", isCmd ? undefined : tr.set("arg")),
      patRule(
        { firstCC: CCBit.Digit },
        pat.seq(
          pat.token(pat.span(CCBit.Digit, undefined, 1), "num"),
          pat.notLook(pat.cls(CCBit.IdentCont)),
        ),
        { boundaryBytes: " \t=", trans: toArg },
      ),
      word(CCBit.Digit, CCBit.Digit, { boundaryBytes: " \t=" }),
    );

    if (isCmd) {
      rules.push(
        prefixed(".", 0, 0, {
          stopBytes: BASH_META_SPACE,
          emit: "func",
          trans: tr.set("arg"),
        }),
        prefixed("/", 0, 0, {
          stopBytes: BASH_META_SPACE,
          emit: "func",
          trans: tr.set("arg"),
        }),
        patRule(
          { firstCC: CCBit.IdentStart },
          pat.token(
            pat.seq(
              pat.cls(CCBit.IdentStart),
              pat.span(CCBit.IdentCont),
              pat.look(pat.lit("=")),
            ),
            "var",
          ),
          { trans: tr.set("assign") },
        ),
        patRule(
          { firstCC: CCBit.IdentStart },
          pat.token(
            pat.seq(
              pat.cls(CCBit.IdentStart),
              pat.span(CCBit.IdentCont, "-"),
              pat.bytes("/."),
              pat.spanNot(BASH_META_SPACE),
            ),
            "func",
          ),
          { trans: tr.set("arg") },
        ),
        word(CCBit.IdentStart, CCBit.IdentCont, {
          extraContBytes: "-",
          table: 0,
          fallbackKind: "func",
          wordTrans: cmdWordTrans,
          trans: tr.set("arg"),
        }),
        lit(["@", "\\"], "plain"),
      );
    } else {
      rules.push(
        patRule(
          { firstCC: CCBit.IdentStart },
          pat.token(
            pat.seq(
              pat.cls(CCBit.IdentStart),
              pat.span(CCBit.IdentCont),
              pat.look(pat.lit("=")),
            ),
            "var",
          ),
        ),
      );
      if (mName === "argExpectIn") {
        rules.push(
          word(CCBit.IdentStart, CCBit.IdentCont, {
            extraContBytes: "-",
            table: 1,
            requireTableHit: true,
            trans: tr.set("arg"),
          }),
        );
      }
      rules.push(
        patRule(
          { firstBytes: "tf" },
          pat.token(
            pat.seq(
              pat.choice(pat.lit("true"), pat.lit("false")),
              pat.choice(pat.atLimit(), pat.look(pat.bytes(BASH_META_SPACE))),
            ),
            "const",
          ),
          { boundaryBytes: " \t=" },
        ),
        word(CCBit.IdentStart, CCBit.IdentCont, { extraContBytes: "-" }),
      );
    }

    return {
      name: mName,
      skipSpaces: !isAssign,
      newlineTrans: tr.set("cmd"),
      defaultTrans: isCmd ? tr.set("arg") : undefined,
      rules,
    };
  };

  const modes: ModeDef[] = (
    ["cmd", "assign", "arg", "argExpectIn", "argInTest"] as const
  ).map(makeCodeMode);
  modes.push(
    interpStringMode({
      name: "dstr",
      close: '"',
      multiline: true,
      extraRules: [nextRuneRule("\\", "esc"), ...bashDollarRules(makeMode)],
    }),
  );
  if (makeMode) {
    modes.push({
      name: "makeDollar",
      defaultTrans: tr.popReconsume(),
      rules: [
        lit(["$-"], "var", tr.pop()),
        ...bashDollarRules(false, tr.pop()),
      ],
    });
  }

  return {
    name,
    aliases,
    extensions,
    internal,
    group: "shell",
    tables: [
      {
        groups: [
          ["kwd", BASH_KEYWORDS],
          ["func", BASH_FUNCS],
          ["const", BASH_CONSTS],
        ],
      },
      { groups: [["kwd", "in"]] },
    ],
    modes,
  };
}

const BASH_LANGS: readonly LangSpec[] = [
  buildBashSpec({
    name: "bash",
    aliases: ["sh", "shell", "zsh", "fish", "console"],
    extensions: ["sh", "bash", "zsh", "fish"],
    makeMode: false,
  }),
  {
    name: "bash-args",
    group: "shell",
    internal: true,
    baseLang: "bash",
    entryMode: "arg",
    tables: [],
    modes: [],
  },
  buildBashSpec({
    name: "bash-make",
    internal: true,
    makeMode: true,
  }),
];

export default BASH_LANGS;
