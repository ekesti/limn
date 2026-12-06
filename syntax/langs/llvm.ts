import {
  blockComment,
  cs,
  defineLang,
  hexFloat,
  identRule,
  lineComment,
  lit,
  number,
  p,
  rule,
  words,
} from "../dsl/index.ts";

const LLVM_TOP_AND_LINKAGE =
  "define declare target datalayout triple source_filename attributes type opaque global constant private internal available_externally linkonce weak common appending extern_weak linkonce_odr weak_odr external dso_local dso_preemptable unnamed_addr local_unnamed_addr comdat module asm section align gc prefix prologue personality alias ifunc addrspace thread_local localdynamic initialexec localexec dllexport dllimport default hidden protected ccc fastcc coldcc tailcc swiftcc swifttailcc ghccc anyregcc preserve_mostcc preserve_allcc win64cc x86_64_sysvcc distinct vscale";

const LLVM_OPCODES =
  "add fadd sub fsub mul fmul udiv sdiv fdiv urem srem frem fneg shl lshr ashr and or xor alloca load store getelementptr trunc zext sext fptrunc fpext fptoui fptosi uitofp sitofp ptrtoint inttoptr bitcast addrspacecast icmp fcmp phi select freeze call invoke callbr tail musttail notail ret br switch indirectbr resume catchswitch catchret cleanupret unreachable landingpad catchpad cleanuppad extractelement insertelement shufflevector extractvalue insertvalue fence cmpxchg atomicrmw va_arg to";

const LLVM_FLAGS_AND_PREDS =
  "nsw nuw exact disjoint inbounds inrange volatile atomic syncscope unordered monotonic acquire release acq_rel seq_cst nounwind readonly readnone writeonly argmemonly inaccessiblememonly inaccessiblemem_or_argmemonly willreturn nosync nofree norecurse nocallback nocapture nonnull noundef dereferenceable zeroext signext inreg byval byref preallocated inalloca sret noalias returned swiftself swifterror immarg dead_on_unwind mustprogress optnone optsize minsize alwaysinline noinline inlinehint cold hot uwtable ssp sspreq sspstrong safestack memory fast nnan ninf nsz arcp contract afn reassoc eq ne ugt uge ult ule sgt sge slt sle oeq ogt oge olt ole one ord ueq une uno cleanup catch filter xchg nand max min umax umin fmax fmin sideeffect alignstack inteldialect any exactmatch largest noduplicates samesize";

const llvmTable = words({
  kwd: `${LLVM_TOP_AND_LINKAGE} ${LLVM_OPCODES} ${LLVM_FLAGS_AND_PREDS}`,
  type: "void ptr half bfloat float double fp128 x86_fp80 ppc_fp128 label token metadata x86_mmx x86_amx",
  const: "true false null none undef poison zeroinitializer",
  oper: "x",
});

const LLVM_IDENT_CONT = cs.alnum.union("._-$");
const LLVM_QUOTED_NAME = p.seq(
  '"',
  p.repeat(p.choice(p.seq("\\", p.char(cs.not("\n"))), p.span(cs.not('"\\\n'), { min: 1 }))),
  '"',
);
const LLVM_SYM_BODY = p.choice(LLVM_QUOTED_NAME, p.span(LLVM_IDENT_CONT, { min: 1 }));

export default defineLang(
  {
    name: "llvm",
    aliases: ["ll", "llvm-ir"],
    group: "systems",
    extensions: ["ll"],
  },
  (g) => {
    const root = g.mode("root");
    const str = g.mode("str").defaultKind("str");

    str.rules(
      lit('"', "str", { trans: g.pop() }),
      rule(p.seq("\\", p.char(cs.hex), p.char(cs.hex)).emit("esc")),
      rule(p.seq("\\", p.char(cs.not("\n"))).emit("esc")),
    );

    root.skipSpaces().rules(
      blockComment("/*", "*/"),
      lineComment(";"),
      // `c"hello\0A\00"` byte-array string literals and `"..."` strings (multiline allowed in LLVM IR)
      rule(p.seq("c", '"').emit("str"), { prevNot: cs.identCont, trans: g.push(str) }),
      lit('"', "str", { trans: g.push(str) }),
      // Global symbols (`@fn(...)` as func, `@global` / `@0` / `@"name"` as var)
      rule(p.seq(p.seq("@", LLVM_SYM_BODY).emit("func"), p.look(p.seq(p.span(cs.ws), "(")))),
      rule(p.seq("@", LLVM_SYM_BODY).emit("var")),
      // Local SSA registers & named struct types (`%tmp`, `%0`, `%struct.Node`, `%"name"`)
      rule(p.seq("%", LLVM_SYM_BODY).emit("var")),
      // Metadata strings (`!"Dwarf Version"`, `!"x\00"`) preserve `\HH` escapes via `str` mode
      rule(p.seq(p.lit("!").emit("prop"), p.lit('"').emit("str")), { trans: g.push(str) }),
      // Metadata identifiers (`!dbg`, `!0`, `!DIFile`, `!llvm.module.flags`)
      rule(p.seq("!", p.span(LLVM_IDENT_CONT, { min: 1 })).emit("prop")),
      // Attribute group references (`#0`, `#1`)
      rule(p.seq("#", p.span(cs.digit, { min: 1 })).emit("const")),
      // Basic block labels at line start (`entry:`, `loop.header:`, `bb_1:`)
      rule(p.seq(p.span(LLVM_IDENT_CONT, { min: 1 }), ":").emit("section"), {
        atLineStart: true,
      }),
      // Arbitrary-width integer types (`i1`, `i8`, `i16`, `i32`, `i64`, `i128`, ...)
      rule(
        p
          .seq("i", p.span(cs.digit, { min: 1 }), p.notLook(p.char(cs.identCont)))
          .emit("type"),
        { prevNot: cs.identCont },
      ),
      // LLVM hexadecimal floats & integers (`0x3FF0000000000000`, `0xH3C00`, `0xK...`, `0xL...`, `0xM...`, `0xR...`)
      hexFloat(),
      rule(
        p
          .seq(
            "0x",
            p.opt(p.char(cs.of("KLMHRklmhr"))),
            p.span(cs.hex, { min: 1 }),
            p.notLook(p.char(cs.identCont)),
          )
          .emit("num"),
        { prevNot: cs.identCont },
      ),
      number(),
      identRule({ table: llvmTable })
        .onFallback(":", "prop", { noSpace: true })
        .toRule(),
      lit("...", "punct"),
      lit(["(", ")", "[", "]", "{", "}", ",", ":", "!"], "punct"),
      lit(["=", "<", ">", "*", "+", "-"], "oper"),
    );
  },
);
