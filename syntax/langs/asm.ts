import {
  esc,
  blockComment,
  cs,
  defineLang,
  ident,
  identRule,
  lineComment,
  lit,
  number,
  p,
  rule,
  sigil,
  string,
  words,
} from "../dsl/index.ts";

const ASM_PREFIX_INSTRS = ["rep", "repe", "repne", "repz", "repnz", "lock"] as const;

const ASM_DATA_DIRECTIVES =
  "db dw dd dq dt do dy dz resb resw resd resq rest reso resy resz equ incbin";

const ASM_INSTRS =
  `mov movq movl movw movb movzx movsx movabs movsd movss movaps movups movdqa movdqu movsb movsw movsq stosb stosw stosd stosq lodsb lodsw lodsd lodsq scasb cmpsb lea leaq push pushq pop popq xchg bswap add addq addl adc sub subq subl sbb mul mulq imul imulq div divq idiv idivq inc dec neg and or xor not shl shr sar sal rol ror bt bts btr btc bsf bsr cmp cmpq cmpl test cmove cmovne cmovg cmovl cmovge cmovle sete setne setg setl setge setle cbw cwde cdqe cdq cqo jmp je jne jz jnz jg jge jl jle ja jae jb jbe jo jno js jns jc jnc jp jnp jcxz jecxz jrcxz loop loope loopne call callq ret retq leave enter nop syscall sysenter int hlt ud2 cpuid rdtsc lfence sfence mfence pause cld std cli sti clc stc in out rep repe repne repz repnz lock ldr str stp ldp adrp adr b bl br blr cbz cbnz beq bne bgt blt svc addi ld sd lw sw jal jalr ecall section segment global extern export import default org align alignb bits use16 use32 use64 cpu common absolute struc endstruc istruc iend times ${ASM_DATA_DIRECTIVES}`;

const ASM_REGS =
  "rax rbx rcx rdx rsi rdi rbp rsp r8 r9 r10 r11 r12 r13 r14 r15 rip rflags eax ebx ecx edx esi edi ebp esp eip eflags r8d r9d r10d r11d r12d r13d r14d r15d ax bx cx dx si di bp sp r8w r9w r10w r11w r12w r13w r14w r15w al bl cl dl ah bh ch dh sil dil bpl spl r8b r9b r10b r11b r12b r13b r14b r15b cs ds es fs gs ss cr0 cr2 cr3 cr4 xmm0 xmm1 xmm2 xmm3 xmm4 xmm5 xmm6 xmm7 xmm8 xmm9 xmm10 xmm11 xmm12 xmm13 xmm14 xmm15 ymm0 ymm1 ymm2 ymm3 ymm4 ymm5 ymm6 ymm7 ymm8 ymm9 ymm10 ymm11 ymm12 ymm13 ymm14 ymm15 zmm0 zmm1 zmm2 zmm3 zmm4 zmm5 zmm6 zmm7 zmm8 zmm9 zmm10 zmm11 zmm12 zmm13 zmm14 zmm15 x0 x1 x2 x3 x4 x5 x6 x7 x8 x9 x10 x11 x12 x13 x14 x15 x16 x17 x18 x19 x20 x21 x22 x23 x24 x25 x26 x27 x28 x29 x30 xzr w0 w1 w2 w3 w4 w5 w6 w7 w8 w9 w10 w11 w12 w13 w14 w15 w16 w17 w18 w19 w20 w21 w22 w23 w24 w25 w26 w27 w28 w29 w30 wzr wsp lr pc fp zero ra gp tp t0 t1 t2 t3 t4 t5 t6 s0 s1 s2 s3 s4 s5 s6 s7 a0 a1 a2 a3 a4 a5 a6 a7";

const ASM_OPERAND_TYPES = "byte word dword qword tword oword yword zword ptr";
const ASM_OPERAND_KWDS = `rel abs short near far wrt seg strict offset ${ASM_DATA_DIRECTIVES}`;

const NASM_PREPROC =
  "define idefine xdefine ixdefine undef assign iassign defstr idefstr deftok ideftok include pathsearch depend macro imacro rmacro irmacro endmacro exitmacro local rotate rep endrep exitrep if ifdef ifndef ifidn ifidni ifid ifnum ifstr ifempty ifenv elif elifdef elifndef elifidn elifidni elifid elifnum elifstr elifempty elifenv else endif push pop repl use pragma error warning fatal line strlen substr strcat";

const asmInstrTable = words({ foldCase: true, kwd: ASM_INSTRS });
const asmOperandTable = words({
  foldCase: true,
  var: ASM_REGS,
  type: ASM_OPERAND_TYPES,
  kwd: ASM_OPERAND_KWDS,
});
const nasmPreprocTable = words({ foldCase: true, kwd: NASM_PREPROC });
const DOT_IDENT_CONT = cs.identCont.union(".");
const NASM_BIN_DIGITS = cs.of("01_");
const NASM_OCT_DIGITS = cs.range("0", "7").union("_");
const NASM_DEC_DIGITS = cs.digit.union("_");
const NASM_HEX_DIGITS = cs.hex.union("_");

export default defineLang(
  {
    name: "asm",
    aliases: ["s", "nasm", "assembly", "mipsasm", "mips", "riscv"],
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
      // ARM / AArch64 immediate operands (`#12`, `#0x10`, `#-4`) before `#` line comment
      rule(
        p
          .seq(
            "#",
            p.opt(p.char(cs.of("+-"))),
            p.choice(
              p.seq(p.litFold("0x"), p.span(cs.hex.union("_"), { min: 1 })),
              p.span(cs.digit.union("_"), { min: 1 }),
            ),
            p.notLook(p.char(cs.identCont)),
          )
          .emit("num"),
      ),
      lineComment("#", { prevIn: cs.allWs }),
      lit("#", "oper"),
      string('"', { escape: esc.backslash("hex2", "oct3"), trans: g.to(operand) }),
      string("'", { escape: esc.backslash("hex2", "oct3"), trans: g.to(operand) }),
      string("`", { escape: esc.backslash("hex2", "oct3"), trans: g.to(operand) }),
      sigil("%", {
        start: cs.alnum,
        cont: cs.alnum,
        table: nasmPreprocTable,
        emit: "var",
        trans: g.to(operand),
      }),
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
      // NASM prefixed radix literals (0y1100_1000, 0q777, 0hff, 0d200, 0t200)
      rule(
        p
          .seq(
            "0",
            p.choice(
              p.seq(p.char(cs.of("yY")), p.span(cs.of("_")), p.char(cs.of("01")), p.span(NASM_BIN_DIGITS)),
              p.seq(p.char(cs.of("qQ")), p.span(cs.of("_")), p.char(cs.range("0", "7")), p.span(NASM_OCT_DIGITS)),
              p.seq(p.char(cs.of("hH")), p.span(cs.of("_")), p.char(cs.hex), p.span(NASM_HEX_DIGITS)),
              p.seq(p.char(cs.of("dDtT")), p.span(cs.of("_")), p.char(cs.digit), p.span(NASM_DEC_DIGITS)),
            ),
            p.notLook(p.char(cs.identCont)),
          )
          .emit("num"),
      ),
      // GNU numeric local labels (`1:`, `1b`, `1f`)
      rule(p.seq(p.span(cs.digit, { min: 1 }), ":").emit("section"), {
        atLineStart: true,
        trans: g.to(instr),
      }),
      rule(
        p.seq(p.char(cs.digit), p.char(cs.of("bf")), p.notLook(p.char(cs.identCont))).emit("section"),
      ),
      // Intel / NASM suffixed radix literals (0ffh, 1100_1000b, 1100_1000y, 777q, 200d)
      rule(
        p
          .seq(
            p.choice(
              p.seq(p.char(cs.digit), p.span(NASM_HEX_DIGITS), p.char(cs.of("hH"))),
              p.seq(p.char(cs.of("01")), p.span(NASM_BIN_DIGITS), p.char(cs.of("bByY"))),
              p.seq(p.char(cs.range("0", "7")), p.span(NASM_OCT_DIGITS), p.char(cs.of("oOqQ"))),
              p.seq(p.char(cs.digit), p.span(NASM_DEC_DIGITS), p.char(cs.of("dDtT"))),
            ),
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
              p.seq(p.look(p.char(cs.digit)), p.stdNum(), p.notLook(p.char(cs.identCont))),
              p.seq(p.span(NASM_HEX_DIGITS, { min: 1 }), p.notLook(p.char(cs.identCont))),
            ),
          )
          .emit("num"),
      ),
      lit(["$$", "$"], "oper"),
      lit(["(", ")", "[", "]", ",", ":"], "punct"),
      lit(["+", "-", "*", "/"], "oper"),
      labelRule,
    ] as const;

    instr
      .skipSpaces()
      .onNewline(g.to(instr))
      .rules(
        ...shared,
        identRule({ table: asmInstrTable })
          .onWords(ASM_PREFIX_INSTRS, g.to(instr))
          .trans(g.to(operand)),
      );

    operand
      .skipSpaces()
      .onNewline(g.to(instr))
      .rules(...shared, ident({ table: asmOperandTable }));
  },
);
