import {
  CCBit,
  commentBlock,
  commentEol,
  HEX_BYTES,
  identWord,
  type LangSpec,
  lit,
  numberRule,
  pat,
  patRule,
  prefixAlnum,
  prefixed,
  quoted,
  tr,
} from "../tools/compiler/dsl/index.ts";

const asmInstrs =
  "mov movq movl movw movb movzx movsx movabs lea leaq push pushq pop popq add addq addl sub subq subl mul imul div idiv inc dec neg and or xor not shl shr sar sal rol ror cmp cmpq cmpl test jmp je jne jz jnz jg jge jl jle ja jae jb jbe call callq ret retq nop syscall sysenter int hlt ldr str stp ldp adrp adr b bl br blr cbz cbnz beq bne bgt blt svc addi ld sd lw sw jal jalr ecall section segment global extern bits db dw dd dq dt resb resw resd resq equ times";

const asmRegs =
  "rax rbx rcx rdx rsi rdi rbp rsp r8 r9 r10 r11 r12 r13 r14 r15 rip eax ebx ecx edx esi edi ebp esp eip ax bx cx dx si di bp sp al bl cl dl ah bh ch dh xmm0 xmm1 xmm2 xmm3 xmm4 xmm5 xmm6 xmm7 x0 x1 x2 x3 x4 x5 x6 x7 x8 x9 x10 x11 x12 x13 x14 x15 x16 x17 x18 x19 x20 x21 x22 x23 x24 x25 x26 x27 x28 x29 x30 w0 w1 w2 w3 w4 w5 w6 w7 lr pc fp zero ra gp tp t0 t1 t2 t3 t4 t5 t6 s0 s1 s2 s3 s4 s5 s6 s7 a0 a1 a2 a3 a4 a5 a6 a7";

const asmShared = [
  commentEol([";", "//"], { emitTodo: true }),
  commentBlock("/*", "*/", { emitTodo: true }),
  commentEol(["#"], { boundaryBytes: " \t\n", emitTodo: true }),
  lit(["#"], "oper"),
  quoted('"', { escapes: true, emit: "str", trans: tr.set("operand") }),
  quoted("'", { escapes: true, emit: "str", trans: tr.set("operand") }),
  prefixAlnum("%", { emit: "var", trans: tr.set("operand") }),
  patRule(
    { firstBytes: "." },
    pat.token(
      pat.seq(
        pat.lit("."),
        pat.cls(CCBit.IdentStart),
        pat.span(CCBit.IdentCont | CCBit.Dot),
        pat.lit(":"),
      ),
      "section",
    ),
    { trans: tr.set("instr") },
  ),
  prefixed(".", CCBit.IdentStart, CCBit.IdentCont | CCBit.Dot, {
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

const asmSpec: LangSpec = {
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
            pat.seq(
              pat.cls(CCBit.IdentStart),
              pat.span(CCBit.IdentCont),
              pat.lit(":"),
            ),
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
            pat.seq(
              pat.cls(CCBit.IdentStart),
              pat.span(CCBit.IdentCont),
              pat.lit(":"),
            ),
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
};

export default asmSpec;
