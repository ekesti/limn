import { codeLang, cs, esc, ident, lit, p, rule, sigilIdent, words } from "../dsl/index.ts";

const verilogDirectives = words({
  kwd: "`begin_keywords `celldefine `default_nettype `define `else `elsif `end_keywords `endcelldefine `endprotect `endif `ifdef `ifndef `include `line `nounconnected_drive `pragma `protect `resetall `timescale `unconnected_drive `undef `undefineall",
});

export default codeLang({
  name: "verilog",
  aliases: ["sv", "systemverilog", "system-verilog"],
  group: "systems",
  extensions: ["v", "sv", "vh", "svh"],
  words: {
    keywords:
      "accept_on alias always always_comb always_ff always_latch and assert assign assume automatic before begin bind bins binsof break buf bufif0 bufif1 case casex casez cell checker class clocking cmos config const constraint context continue cover covergroup coverpoint cross deassign default defparam design disable dist do edge else end endcase endchecker endclass endclocking endconfig endfunction endgenerate endgroup endinterface endmodule endpackage endprimitive endprogram endproperty endsequence endspecify endtable endtask enum event eventually expect export extends extern final first_match for force foreach forever fork forkjoin function generate genvar global highz0 highz1 if iff ifnone ignore_bins illegal_bins implements implies import incdir include initial inout input inside instance interface intersect join join_any join_none large let liblist library local localparam macromodule matches medium modport module nand negedge nettype new nexttime nmos nor noshowcancelled not notif0 notif1 or output package packed parameter pmos posedge primitive priority program property protected pull0 pull1 pulldown pullup pulsestyle_ondetect pulsestyle_onevent pure rand randc randcase randsequence rcmos ref release repeat restrict return rnmos rpmos rtran rtranif0 rtranif1 s_always s_eventually s_nexttime s_until s_until_with scalared sequence showcancelled signed small soft solve specify specparam static strong strong0 strong1 struct super supply0 supply1 sync_accept_on sync_reject_on table tagged task this throughout timeprecision timeunit tran tranif0 tranif1 tri tri0 tri1 triand trior trireg type typedef union unique unique0 unsigned until until_with untyped use uwire var vectored virtual wait wait_order wand weak weak0 weak1 while wildcard with within wor xnor xor",
    types:
      "bit byte chandle int integer logic longint real realtime reg shortint shortreal string time void wire",
    constants: "null",
    typeAfter: "module interface package class struct typedef enum",
  },
  comments: { line: "//", block: ["/*", "*/"] },
  strings: [{ quote: '"', escape: esc.backslash("hex2", "oct3") }],
  numberSuffix: p.seq(
    p.choice("step", "ms", "us", "ns", "ps", "fs", "s"),
    p.notLook(p.char(cs.identCont)),
  ),
  rules: [
    // Escaped identifiers (`\data[0] `) extend to whitespace.
    rule(p.seq("\\", p.span(cs.not(cs.allWs), { min: 1 })).emit("var")),
    // Sized/based Verilog numeric literals (8'hFF, 8'h FF, 32'b1010_0001, '0, '1, 'x, 'z)
    rule(
      p
        .seq(
          p.span(cs.digit),
          "'",
          p.choice(
            p.seq(
              p.opt(p.char(cs.of("sS"))),
              p.char(cs.of("bBoOdDhH")),
              p.span(cs.ws),
              p.span(cs.hex.union("_xXzZ?"), { min: 1 }),
            ),
            p.char(cs.of("01xXzZ")),
          ),
        )
        .emit("num"),
    ),
    // Compiler directives (`define, `include, `ifdef, `timescale) vs macro uses (`WIDTH).
    lit("`", "plain", { nextIn: cs.not(cs.identStart) }),
    ident({
      start: cs.of("`"),
      cont: cs.identCont,
      table: verilogDirectives,
      fallback: "const",
    }),
    // System task/function ($display, $finish, $clog2)
    sigilIdent("$", { emit: "func" }),
  ],
});
