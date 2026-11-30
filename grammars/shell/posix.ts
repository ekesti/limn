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
  WS_BYTES,
} from "../../tools/compiler/dsl/index.ts";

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
      lit(["$"], "plain", tr.push("makeDollar", trans && "mode" in trans ? trans.mode : undefined), {
        nextBytes: "$",
      }),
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
          pat.mark(0),
          pat.lit("`"),
          pat.mark(1),
          pat.repeat(
            pat.choice(
              pat.spanNot("`\\", 1),
              pat.seq(pat.lit("\\"), pat.notCls("")),
            ),
          ),
          pat.mark(2),
          pat.opt(pat.lit("`")),
          pat.mark(3),
          pat.emit(0, 1, "punct"),
          pat.embedDirect(1, 2, "bash"),
          pat.emit(2, 3, "punct"),
        ),
        toArg ? { trans: toArg } : undefined,
      ),
      ...bashDollarRules(makeMode, toArg),
      ...([true, false] as const).map((stripTabs) =>
        patRule(
          { firstBytes: "<" },
          pat.seq(
            pat.mark(0),
            pat.lit(stripTabs ? "<<-" : "<<"),
            pat.mark(1),
            pat.spanBytes(" \t"),
            pat.mark(2),
            pat.opt(pat.bytes("'\"")),
            pat.look(pat.cls(CCBit.IdentStart)),
            pat.capDelim(" \t\n\r'\"\\;|&<>()", 1, 32),
            pat.opt(pat.bytes("'\"")),
            pat.mark(3),
            pat.spanNot("\n"),
            pat.mark(4),
            pat.lit("\n"),
            pat.mark(5),
            pat.scanCapLine(stripTabs ? "\t" : "", 6, 7),
            pat.emit(0, 1, "oper"),
            pat.emit(2, 3, "kwd"),
            pat.embedDirect(3, 4, "bash-args"),
            pat.emit(5, 6, "str"),
            pat.emit(6, 7, "kwd"),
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
          pat.mark(0),
          pat.span(CCBit.Digit, undefined, 1),
          pat.mark(1),
          pat.notLook(pat.cls(CCBit.IdentCont)),
          pat.emit(0, 1, "num"),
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

function buildShellGroupLangs(): LangSpec[] {
  return [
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
    {
      name: "docker",
      aliases: ["dockerfile"],
      group: "shell",
      filenames: ["dockerfile"],
      tables: [
        { foldCase: true, groups: [["kwd", "run cmd entrypoint"]] },
        {
          foldCase: true,
          groups: [
            [
              "kwd",
              "add arg copy env expose from healthcheck label maintainer onbuild shell stopsignal user volume workdir",
            ],
          ],
        },
      ],
      modes: [
        {
          name: "root",
          rules: [
            patRule(
              { allNonNl: true },
              pat.seq(
                pat.lineContLimit("\\"),
                pat.spanBytes(WS_BYTES),
                pat.choice(
                  pat.seq(
                    pat.mark(0),
                    pat.lit("#"),
                    pat.skipToLimit(),
                    pat.mark(1),
                    pat.emit(0, 1, "cmnt", true),
                  ),
                  pat.seq(
                    pat.mark(0),
                    pat.lit("from", true),
                    pat.notLook(pat.cls(CCBit.IdentCont)),
                    pat.mark(1),
                    pat.emit(0, 1, "kwd"),
                    pat.spanBytes(WS_BYTES),
                    pat.mark(2),
                    pat.choice(
                      pat.seq(
                        pat.repeat(
                          pat.seq(
                            pat.notLook(
                              pat.seq(
                                pat.spanBytes(WS_BYTES, 1),
                                pat.lit("as", true),
                                pat.spanBytes(WS_BYTES, 1),
                              ),
                            ),
                            pat.notCls("\n#"),
                          ),
                          1,
                        ),
                        pat.mark(3),
                        pat.spanBytes(WS_BYTES, 1),
                        pat.mark(4),
                        pat.lit("as", true),
                        pat.mark(5),
                        pat.spanBytes(WS_BYTES, 1),
                        pat.mark(6),
                        pat.spanNot(" \t#\n\r", 1),
                        pat.mark(7),
                        pat.spanBytes(WS_BYTES),
                        pat.opt(
                          pat.seq(
                            pat.mark(8),
                            pat.lit("#"),
                            pat.skipToLimit(),
                            pat.mark(9),
                            pat.emit(8, 9, "cmnt", true),
                          ),
                        ),
                        pat.skipToLimit(),
                        pat.embedDirect(2, 3, "bash-args"),
                        pat.emit(4, 5, "kwd"),
                        pat.emit(6, 7, "type"),
                      ),
                      pat.seq(
                        pat.skipToLimit(),
                        pat.mark(3),
                        pat.embedDirect(2, 3, "bash-args"),
                      ),
                    ),
                  ),
                  pat.seq(
                    pat.mark(0),
                    pat.span(CCBit.IdentCont, undefined, 1),
                    pat.mark(1),
                    pat.choice(
                      pat.seq(
                        pat.tableHas(0, 0, 1),
                        pat.emit(0, 1, "kwd"),
                        pat.spanBytes(WS_BYTES),
                        pat.mark(2),
                        pat.skipToLimit(),
                        pat.mark(3),
                        pat.embedDirect(2, 3, "bash"),
                      ),
                      pat.seq(
                        pat.tableHas(1, 0, 1),
                        pat.emit(0, 1, "kwd"),
                        pat.spanBytes(WS_BYTES),
                        pat.mark(2),
                        pat.skipToLimit(),
                        pat.mark(3),
                        pat.embedDirect(2, 3, "bash-args"),
                      ),
                    ),
                  ),
                  pat.skipToLimit(),
                ),
              ),
              { atLineStart: true },
            ),
          ],
        },
      ],
    },
    {
      name: "make",
      aliases: ["makefile", "mk"],
      group: "shell",
      filenames: ["makefile", "gnumakefile"],
      tables: [
        {
          groups: [
            [
              "kwd",
              "define endef else endif export ifdef ifeq ifndef ifneq include override sinclude unexport vpath .PHONY",
            ],
          ],
        },
      ],
      modes: [
        {
          name: "lineStart",
          newlineTrans: tr.set("lineStart"),
          defaultTrans: tr.setReconsume("rest"),
          rules: [
            patRule(
              { firstBytes: "\t" },
              pat.seq(
                pat.lit("\t"),
                pat.mark(0),
                pat.spanNot("\n"),
                pat.mark(1),
                pat.embedDirect(0, 1, "bash-make"),
              ),
              { atLineStart: true },
            ),
            lit([" "], "plain"),
            commentEol(["#"], { emitTodo: true }),
            word(CCBit.IdentCont, CCBit.IdentCont, {
              extraStartBytes: ".-",
              extraContBytes: ".-",
              table: 0,
              requireTableHit: true,
              trans: tr.set("rest"),
            }),
            patRule(
              { notFirstBytes: " \t#\n\r:=+?!" },
              pat.seq(
                pat.mark(0),
                pat.spanNot("\n\r:=+?!", 1),
                pat.mark(1),
                pat.choice(
                  pat.lit("::="),
                  pat.lit(":="),
                  pat.lit("+="),
                  pat.lit("?="),
                  pat.lit("!="),
                  pat.lit("="),
                ),
                pat.mark(2),
                pat.emit(0, 1, "var", { trimRight: true }),
                pat.emit(1, 2, "oper"),
              ),
              { trans: tr.set("rest") },
            ),
            patRule(
              { notFirstBytes: " \t#\n\r:=" },
              pat.seq(
                pat.mark(0),
                pat.spanNot("\n\r:=", 1),
                pat.mark(1),
                pat.lit(":"),
                pat.notLook(pat.lit("=")),
                pat.mark(2),
                pat.emit(0, 1, "section"),
                pat.emit(1, 2, "punct"),
              ),
              { trans: tr.set("rest") },
            ),
          ],
        },
        {
          name: "rest",
          newlineTrans: tr.set("lineStart"),
          rules: [
            commentEol(["#"], { emitTodo: true }),
            balanced("$(", ")", "var"),
            balanced("${", "}", "var"),
          ],
        },
      ],
    },
  ];
}

export const POSIX_LANGS: readonly LangSpec[] = buildShellGroupLangs();
