import {
  blockComment,
  cs,
  defineLang,
  ident,
  lineComment,
  lit,
  number,
  p,
  rule,
  sigil,
  string,
  words,
} from "../dsl/index.ts";

const ASM_INSTRS =
  "mov movq movl movw movb movzx movsx movabs lea leaq push pushq pop popq add addq addl sub subq subl mul imul div idiv inc dec neg and or xor not shl shr sar sal rol ror cmp cmpq cmpl test jmp je jne jz jnz jg jge jl jle ja jae jb jbe call callq ret retq nop syscall sysenter int hlt ldr str stp ldp adrp adr b bl br blr cbz cbnz beq bne bgt blt svc addi ld sd lw sw jal jalr ecall section segment global extern bits db dw dd dq dt resb resw resd resq equ times";

const ASM_REGS =
  "rax rbx rcx rdx rsi rdi rbp rsp r8 r9 r10 r11 r12 r13 r14 r15 rip eax ebx ecx edx esi edi ebp esp eip ax bx cx dx si di bp sp al bl cl dl ah bh ch dh xmm0 xmm1 xmm2 xmm3 xmm4 xmm5 xmm6 xmm7 x0 x1 x2 x3 x4 x5 x6 x7 x8 x9 x10 x11 x12 x13 x14 x15 x16 x17 x18 x19 x20 x21 x22 x23 x24 x25 x26 x27 x28 x29 x30 w0 w1 w2 w3 w4 w5 w6 w7 lr pc fp zero ra gp tp t0 t1 t2 t3 t4 t5 t6 s0 s1 s2 s3 s4 s5 s6 s7 a0 a1 a2 a3 a4 a5 a6 a7";

const asmInstrTable = words({ foldCase: true, kwd: ASM_INSTRS });
const asmRegTable = words({ foldCase: true, var: ASM_REGS });
const DOT_IDENT_CONT = cs.identCont.union(".");

export default defineLang(
  {
    name: "asm",
    aliases: ["s", "nasm", "assembly"],
    group: "systems",
    extensions: ["asm", "s", "nasm"],
  },
  (g) => {
    const instr = g.mode("instr");
    const operand = g.mode("operand");

    const labelRule = rule(
      p.seq(p.char(cs.identStart), p.span(cs.identCont), ":").emit("section"),
      { trans: g.to(instr) },
    );

    const shared = [
      lineComment([";", "//"]),
      blockComment("/*", "*/"),
      lineComment("#", { prevIn: cs.of(" \t\n") }),
      lit("#", "oper"),
      string('"', { escape: "backslash", trans: g.to(operand) }),
      string("'", { escape: "backslash", trans: g.to(operand) }),
      sigil("%", { start: cs.alnum, cont: cs.alnum, emit: "var", trans: g.to(operand) }),
      rule(
        p.seq(".", p.char(cs.identStart), p.span(DOT_IDENT_CONT), ":").emit("section"),
        { trans: g.to(instr) },
      ),
      sigil(".", {
        start: cs.identStart,
        cont: DOT_IDENT_CONT,
        emit: "kwd",
        trans: g.to(operand),
      }),
      lit(".", "punct", { trans: g.to(operand) }),
      // Intel / NASM hex literals with trailing h/H (0ffh, 10H)
      rule(
        p
          .seq(
            p.char(cs.digit),
            p.span(cs.hex.union("_")),
            p.char(cs.of("hH")),
            p.notLook(p.char(cs.identCont)),
          )
          .emit("num"),
      ),
      number(),
      rule(
        p
          .seq(
            "$",
            p.choice(
              p.seq(p.look(p.char(cs.digit)), p.stdNum()),
              p.span(cs.hex, { min: 1 }),
            ),
          )
          .emit("num"),
      ),
      lit("$", "oper"),
      lit(["(", ")", "[", "]", ",", ":"], "punct"),
      lit(["+", "-", "*", "/"], "oper"),
      labelRule,
    ] as const;

    instr
      .skipSpaces()
      .onNewline(g.to(instr))
      .rules(...shared, ident({ table: asmInstrTable, trans: g.to(operand) }));

    operand
      .skipSpaces()
      .onNewline(g.to(instr))
      .rules(...shared, ident({ table: asmRegTable }));
  },
);
