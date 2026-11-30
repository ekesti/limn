import {
  ALNUM_BYTES,
  ALPHA_BYTES,
  balanced,
  bareword,
  CCBit,
  commentBlock,
  commentEol,
  escapeRule,
  HEX_BYTES,
  hyphenWord,
  identWord,
  type LangSpec,
  lit,
  numberRule,
  pat,
  patRule,
  prefixAlnum,
  prefixDotIdent,
  prefixed,
  prefixHyphen,
  prefixIdent,
  quoted,
  type RuleDef,
  spanToEol,
  tr,
  type TransSpec,
  word,
} from "../../tools/compiler/dsl/index.ts";

const HYPHEN_IDENT_CONT = CCBit.IdentCont | CCBit.Hyphen;
const PS_VAR_CC = CCBit.Alpha | CCBit.Digit | CCBit.Under | CCBit.Colon;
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

export const TERMINAL_LANGS: readonly LangSpec[] = [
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
];
