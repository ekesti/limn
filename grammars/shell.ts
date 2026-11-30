import {
  CCBit,
  commentBlock,
  commentEol,
  type LangSpec,
  lit,
  type ModeDef,
  numberRule,
  patRule,
  quoted,
  type RuleDef,
  tr,
  type TransSpec,
  word,
  type WordTransDef,
} from "../compiler/ir.ts";
import {
  ALNUM_BYTES,
  ALPHA_BYTES,
  HEX_BYTES,
  pat,
  WS_BYTES,
} from "../compiler/pat.ts";
import {
  balanced,
  hyphenWord,
  identWord,
  prefixed,
  prefixAlnum,
  prefixDotIdent,
  prefixHyphen,
  prefixIdent,
} from "../compiler/wrappers.ts";

const HYPHEN_IDENT_CONT = CCBit.IdentCont | CCBit.Hyphen;
const PS_VAR_CC = CCBit.Alpha | CCBit.Digit | CCBit.Under | CCBit.Colon;
const BASH_KEYWORDS =
  "break case continue coproc declare do done elif else esac exit export fi for function if in local readonly return select set then time typeset unset until while";
const BASH_FUNCS = "builtin command doas env exec nohup sudo";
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
const BASH_FUNC_LIST = ["builtin", "command", "doas", "env", "exec", "nohup", "sudo"];

const asmInstrs =
  "mov movq movl movw movb movzx movsx movabs lea leaq push pushq pop popq add addq addl sub subq subl mul imul div idiv inc dec neg and or xor not shl shr sar sal rol ror cmp cmpq cmpl test jmp je jne jz jnz jg jge jl jle ja jae jb jbe call callq ret retq nop syscall sysenter int hlt ldr str stp ldp adrp adr b bl br blr cbz cbnz beq bne bgt blt svc addi ld sd lw sw jal jalr ecall section segment global extern bits db dw dd dq dt resb resw resd resq equ times";

const asmRegs =
  "rax rbx rcx rdx rsi rdi rbp rsp r8 r9 r10 r11 r12 r13 r14 r15 rip eax ebx ecx edx esi edi ebp esp eip ax bx cx dx si di bp sp al bl cl dl ah bh ch dh xmm0 xmm1 xmm2 xmm3 xmm4 xmm5 xmm6 xmm7 x0 x1 x2 x3 x4 x5 x6 x7 x8 x9 x10 x11 x12 x13 x14 x15 x16 x17 x18 x19 x20 x21 x22 x23 x24 x25 x26 x27 x28 x29 x30 w0 w1 w2 w3 w4 w5 w6 w7 lr pc fp zero ra gp tp t0 t1 t2 t3 t4 t5 t6 s0 s1 s2 s3 s4 s5 s6 s7 a0 a1 a2 a3 a4 a5 a6 a7";

const asmShared = [
  commentEol([";", "//"], { emitTodo: true }),
  commentBlock("/*", "*/", { emitTodo: true }),
  patRule(
    { firstBytes: "#" },
    pat.token(pat.seq(pat.lineStartOrSpace(), pat.lit("#"), pat.spanNot("\n")), "cmnt", {
      todo: true,
    }),
  ),
  lit(["#"], "oper"),
  quoted('"', { escapes: true, emit: "str", trans: tr.set("operand") }),
  quoted("'", { escapes: true, emit: "str", trans: tr.set("operand") }),
  prefixAlnum("%", { emit: "var", trans: tr.set("operand") }),
  patRule(
    { firstBytes: "." },
    pat.token(
      pat.seq(pat.lit("."), pat.cls(CCBit.IdentStart), pat.span(CCBit.IdentCont | CCBit.Dot), pat.lit(":")),
      "section",
    ),
    { trans: tr.set("instr") },
  ),
  prefixDotIdent(".", {
    emit: "kwd",
    trans: tr.set("operand"),
  }),
  lit(["."], "punct", tr.set("operand")),
  numberRule(),
  patRule(
    { firstBytes: "$" },
    pat.token(
      pat.seq(
        pat.lit("$"),
        pat.choice(
          pat.seq(pat.look(pat.cls(CCBit.Digit)), pat.stdNum()),
          pat.spanBytes(HEX_BYTES, 1),
        ),
      ),
      "num",
    ),
  ),
  lit(["$"], "oper"),
  lit(["(", ")", "[", "]", ",", ":"], "punct"),
  lit(["+", "-", "*", "/"], "oper"),
] as const;

const psCommon = (stayTrans: TransSpec, dblRet: string) =>
  [
    commentBlock("<#", "#>", { emitTodo: true }),
    commentEol(["#"], { emitTodo: true }),
    lit(['"'], "str", tr.push("dblStr", dblRet)),
    patRule(
      { firstBytes: "'" },
      pat.token(
        pat.seq(
          pat.lit("'"),
          pat.repeat(pat.choice(pat.spanNot("'", 1), pat.lit("''"))),
          pat.opt(pat.lit("'")),
        ),
        "str",
      ),
      { trans: stayTrans },
    ),
    balanced("${", "}", "var", { trans: stayTrans }),
    prefixed("$", PS_VAR_CC, PS_VAR_CC, {
      emit: "var",
      table: 2,
      trans: stayTrans,
    }),
    lit(["$"], undefined, stayTrans),
    prefixHyphen("-", {
      boundaryBytes: " \t\n\r({|;,=",
      emit: "prop",
      table: 1,
      trans: stayTrans,
    }),
    numberRule({
      prevNot: HYPHEN_IDENT_CONT,
      trans: stayTrans,
    }),
    lit([";", "{", "}"], "punct", tr.set("cmd")),
    lit(["(", ")", "[", "]", ".", ",", ":"], "punct", stayTrans),
    lit(["&&", "||", "&", "|"], "oper", tr.set("cmd")),
    lit(["=="], "oper", stayTrans),
    lit(["="], "oper", tr.set("cmd")),
    lit(["+", "-", "*", "/", "%", "<", ">", "!"], "oper", stayTrans),
  ] as const;

const batCommon = (
  clearEchoCmd: TransSpec,
  atTrans: TransSpec,
  lparenTrans: TransSpec,
  punctTrans: TransSpec,
) =>
  [
    commentEol(["::"], {
      atLineStart: true,
      emitTodo: true,
      trans: tr.set("arg"),
    }),
    prefixed(":", CCBit.NonSpace, CCBit.NonSpace, {
      atLineStart: true,
      emit: "section",
      trans: tr.set("arg"),
    }),
    patRule(
      { firstBytes: "rR" },
      pat.token(pat.seq(pat.lit("rem", true), pat.spaceOrEof(), pat.spanNot("\n")), "cmnt", {
        todo: true,
      }),
      { atLineStart: true, trans: tr.set("arg") },
    ),
    quoted('"', { raw: true, multiline: false, emit: "str", trans: clearEchoCmd }),
    patRule(
      { firstBytes: "%" },
      pat.token(
        pat.seq(
          pat.lit("%"),
          pat.choice(
            pat.seq(pat.lit("%"), pat.bytes(ALPHA_BYTES)),
            pat.seq(pat.lit("~"), pat.spanBytes(ALNUM_BYTES, 1)),
            pat.cls(CCBit.Digit, "*"),
            pat.seq(pat.cls(CCBit.IdentStart), pat.span(CCBit.IdentCont), pat.lit("%")),
          ),
        ),
        "var",
      ),
      { trans: clearEchoCmd },
    ),
    lit(["%"], undefined, clearEchoCmd),
    prefixIdent("!", {
      closeByte: "!".charCodeAt(0),
      emit: "var",
      trans: clearEchoCmd,
    }),
    lit(["!"], undefined, clearEchoCmd),
    numberRule({ trans: clearEchoCmd }),
    lit(["&", "|"], "oper", tr.set("cmd")),
    lit(["@"], "oper", atTrans),
    lit([">", "<", "="], "oper", clearEchoCmd),
    lit(["("], "punct", lparenTrans),
    lit([")"], "punct", clearEchoCmd),
    lit([".", ","], "punct", punctTrans),
  ] as const;

export const SHELL_VM_LANGS: readonly LangSpec[] = [
  {
    name: "asm",
    aliases: ["s", "nasm", "assembly"],
    group: "shell",
    extensions: ["asm", "s", "nasm"],
    tables: [
      { foldCase: true, groups: [["kwd", asmInstrs], ["var", asmRegs]] },
      { foldCase: true, groups: [["var", asmRegs]] },
    ],
    modes: [
      {
        name: "instr",
        skipSpaces: true,
        newlineTrans: tr.set("instr"),
        rules: [
          ...asmShared,
          patRule(
            { firstCC: CCBit.IdentStart },
            pat.token(
              pat.seq(pat.cls(CCBit.IdentStart), pat.span(CCBit.IdentCont), pat.lit(":")),
              "section",
            ),
            { trans: tr.set("instr") },
          ),
          identWord({
            table: 0,
            trans: tr.set("operand"),
          }),
        ],
      },
      {
        name: "operand",
        skipSpaces: true,
        newlineTrans: tr.set("instr"),
        rules: [
          ...asmShared,
          patRule(
            { firstCC: CCBit.IdentStart },
            pat.token(
              pat.seq(pat.cls(CCBit.IdentStart), pat.span(CCBit.IdentCont), pat.lit(":")),
              "section",
            ),
            { trans: tr.set("instr") },
          ),
          identWord({
            table: 1,
          }),
        ],
      },
    ],
  },
  {
    name: "powershell",
    aliases: ["ps1", "pwsh"],
    group: "shell",
    extensions: ["ps1", "pwsh"],
    tables: [
      {
        foldCase: true,
        groups: [
          [
            "kwd",
            "begin break catch class continue data do dynamicparam else elseif end enum exit filter finally for foreach from function if in param process return switch throw trap try until using while",
          ],
        ],
      },
      {
        foldCase: true,
        groups: [
          [
            "oper",
            "eq ne gt lt ge le like notlike match notmatch contains notcontains in notin and or not xor band bor bxor bnot is isnot as f replace split join shl shr",
          ],
        ],
      },
      { foldCase: true, groups: [["const", "true false null"]] },
      { foldCase: true, groups: [["kwd", "in"]] },
    ],
    modes: [
      {
        name: "cmd",
        skipSpaces: true,
        newlineTrans: tr.set("cmd"),
        rules: [
          ...psCommon(tr.set("arg"), "arg"),
          hyphenWord({
            prevNot: HYPHEN_IDENT_CONT,
            table: 0,
            fallbackKind: "func",
            trans: tr.set("arg"),
            wordTrans: [
              { word: "foreach", trans: tr.set("forIn") },
              ...["else", "do", "try", "finally", "begin", "process", "end"].map(
                (word) => ({ word, trans: tr.set("cmd") }),
              ),
            ],
          }),
        ],
      },
      {
        name: "arg",
        skipSpaces: true,
        newlineTrans: tr.set("cmd"),
        rules: [
          ...psCommon(tr.set("arg"), "arg"),
          hyphenWord({ prevNot: HYPHEN_IDENT_CONT, callParenSpaces: true }),
        ],
      },
      {
        name: "forIn",
        skipSpaces: true,
        newlineTrans: tr.set("cmd"),
        rules: [
          ...psCommon(tr.stay(), "forIn"),
          hyphenWord({
            prevNot: HYPHEN_IDENT_CONT,
            table: 3,
            callParenSpaces: true,
            wordTrans: [{ word: "in", trans: tr.set("arg") }],
          }),
        ],
      },
      {
        name: "dblStr",
        defaultKind: "str",
        rules: [
          lit(['"'], "str", tr.pop("arg")),
          prefixed("`", 0, 0, { nextRune: true, emit: "esc" }),
          balanced("${", "}", "var"),
          prefixed("$", CCBit.IdentStart, PS_VAR_CC, { emit: "var" }),
        ],
      },
    ],
  },
  {
    name: "bat",
    aliases: ["cmd", "batch"],
    group: "shell",
    extensions: ["bat", "cmd"],
    tables: [
      {
        foldCase: true,
        groups: [
          [
            "kwd",
            "echo if for else call start set setlocal endlocal goto exit shift rem",
          ],
        ],
      },
      { foldCase: true, groups: [["kwd", "on off"]] },
      {
        foldCase: true,
        groups: [
          ["kwd", "not exist defined errorlevel equ neq lss leq gtr geq"],
        ],
      },
      { foldCase: true, groups: [["kwd", "in"]] },
      { foldCase: true, groups: [["kwd", "do"]] },
    ],
    modes: [
      {
        name: "cmd",
        skipSpaces: true,
        newlineTrans: tr.set("cmd"),
        rules: [
          ...batCommon(tr.set("arg"), tr.stay(), tr.set("cmd"), tr.stay()),
          identWord({
            table: 0,
            fallbackKind: "func",
            trans: tr.set("arg"),
            wordTrans: [
              { word: "echo", trans: tr.set("echo") },
              { word: "if", trans: tr.set("ifCond") },
              { word: "for", trans: tr.set("forIn") },
              { word: "else", trans: tr.set("cmd") },
              { word: "call", trans: tr.set("cmd") },
              { word: "start", trans: tr.set("cmd") },
            ],
          }),
        ],
      },
      {
        name: "arg",
        skipSpaces: true,
        newlineTrans: tr.set("cmd"),
        rules: [
          ...batCommon(tr.stay(), tr.stay(), tr.set("cmd"), tr.stay()),
          identWord(),
        ],
      },
      {
        name: "echo",
        skipSpaces: true,
        newlineTrans: tr.set("cmd"),
        rules: [
          ...batCommon(tr.set("arg"), tr.set("arg"), tr.set("cmd"), tr.set("arg")),
          patRule(
            { firstCC: CCBit.IdentStart },
            pat.seq(
              pat.mark(0),
              pat.cls(CCBit.IdentStart),
              pat.span(CCBit.IdentCont),
              pat.mark(1),
              pat.opt(
                pat.seq(
                  pat.look(
                    pat.seq(
                      pat.spanBytes(" \t"),
                      pat.choice(pat.atLimit(), pat.bytes("\n\r&|")),
                    ),
                  ),
                  pat.emitTable(0, 1, 0, 1, 1, "plain"),
                ),
              ),
            ),
            { trans: tr.set("arg") },
          ),
        ],
      },
      {
        name: "ifCond",
        skipSpaces: true,
        newlineTrans: tr.set("cmd"),
        rules: [
          ...batCommon(tr.stay(), tr.stay(), tr.set("cmd"), tr.stay()),
          identWord({ table: 2 }),
        ],
      },
      {
        name: "forIn",
        skipSpaces: true,
        newlineTrans: tr.set("cmd"),
        rules: [
          ...batCommon(tr.stay(), tr.stay(), tr.set("cmd"), tr.stay()),
          identWord({ table: 3, wordTrans: [{ word: "in", trans: tr.set("forDo") }] }),
        ],
      },
      {
        name: "forDo",
        skipSpaces: true,
        newlineTrans: tr.set("cmd"),
        rules: [
          ...batCommon(tr.stay(), tr.stay(), tr.stay(), tr.stay()),
          identWord({ table: 4, wordTrans: [{ word: "do", trans: tr.set("cmd") }] }),
        ],
      },
    ],
  },
  ...buildShellGroupLangs(),
];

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
  }
  rules.push(
    balanced("${", "}", "var", { trans }),
    patRule(
      { firstBytes: "$" },
      pat.seq(
        pat.mark(0),
        pat.lit("$("),
        pat.mark(1),
        pat.balanced("(", ")", 2, 3, { quotes: true }),
        pat.emit(0, 1, "punct"),
        pat.embedDirect(1, 2, "bash"),
        pat.emit(2, 3, "punct"),
      ),
      trans ? { trans } : undefined,
    ),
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
  startMode: "cmd" | "arg";
  makeMode: boolean;
}): LangSpec {
  const { name, aliases, extensions, internal, startMode, makeMode } = opts;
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
      quoted("'", { prefix: "$", multiline: true, emit: "str", trans: toArg }),
      ...bashDollarRules(makeMode, toArg),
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

  const orderedNames: Array<"cmd" | "assign" | "arg" | "argExpectIn" | "argInTest"> =
    startMode === "arg"
      ? ["arg", "cmd", "assign", "argExpectIn", "argInTest"]
      : ["cmd", "assign", "arg", "argExpectIn", "argInTest"];

  const modes: ModeDef[] = orderedNames.map(makeCodeMode);
  modes.push({
    name: "dstr",
    defaultKind: "str",
    rules: [
      lit(['"'], "str", tr.pop()),
      prefixed("\\", 0, 0, { nextRune: true, emit: "esc" }),
      ...bashDollarRules(makeMode),
    ],
  });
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
      { groups: [["const", BASH_CONSTS]] },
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
      startMode: "cmd",
      makeMode: false,
    }),
    buildBashSpec({
      name: "bash-args",
      internal: true,
      startMode: "arg",
      makeMode: false,
    }),
    buildBashSpec({
      name: "bash-make",
      internal: true,
      startMode: "cmd",
      makeMode: true,
    }),
    {
      name: "docker",
      aliases: ["dockerfile"],
      group: "shell",
      filenames: ["dockerfile"],
      tables: [
        {
          foldCase: true,
          groups: [
            ["kwd", "run cmd entrypoint"],
            [
              "func",
              "add arg copy env expose from healthcheck label maintainer onbuild shell stopsignal user volume workdir as",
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
                    pat.span(CCBit.IdentCont, undefined, 1),
                    pat.mark(1),
                    pat.tableBranch(
                      0,
                      0,
                      1,
                      pat.seq(
                        pat.emit(0, 1, "kwd"),
                        pat.spanBytes(WS_BYTES),
                        pat.mark(2),
                        pat.skipToLimit(),
                        pat.mark(3),
                        pat.embedDirect(2, 3, "bash"),
                      ),
                      pat.seq(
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
              { notFirstBytes: " \t#\n\r:=" },
              pat.seq(
                pat.mark(0),
                pat.spanNot("\n\r:=", 1),
                pat.mark(1),
                pat.look(pat.lit(":")),
                pat.emit(0, 1, "section"),
              ),
              { trans: tr.set("targetColon") },
            ),
          ],
        },
        {
          name: "targetColon",
          newlineTrans: tr.set("lineStart"),
          rules: [lit([":"], "punct", tr.set("rest"))],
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
