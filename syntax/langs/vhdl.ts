import { esc, codeLang, cs, lit, p, rule, sigilIdent, strSpec } from "../dsl/index.ts";

export default codeLang({
  name: "vhdl",
  aliases: ["vhd"],
  group: "systems",
  extensions: ["vhd", "vhdl"],
  afterDotKeywords: "all",
  words: {
    foldCase: true,
    keywords:
      "abs access after alias all and architecture array assert attribute begin block body buffer bus case component configuration constant context disconnect downto else elsif end entity exit file for function generate generic group guarded if impure in inertial inout is label library linkage literal loop map mod nand new next nor not of on open or others out package port postponed procedure process pure range record register reject rem report return rol ror select severity shared signal sla sll sra srl subtype then to transport type unaffected units until use variable wait when while with xnor xor",
    types:
      "bit bit_vector boolean character integer natural positive real std_logic std_logic_vector std_ulogic std_ulogic_vector signed unsigned string time",
    constants: "true false null",
    typeAfter: "entity architecture package component type subtype",
  },
  comments: { line: "--", block: ["/*", "*/"] },
  strings: [
    strSpec('"')
      .prefix(["sx", "ux", "sb", "ub", "so", "uo", "x", "b", "o", "d"], { fold: true })
      .escape(esc.doubled),
    strSpec('"').escape(esc.doubled),
  ],
  rules: [
    lit(":=", "oper"),
    // VHDL based numeric literals (16#FF_00#, 2#1010#, 16#F.F#E+2)
    rule(
      p
        .seq(
          p.span(cs.digit, { min: 1 }),
          "#",
          p.span(cs.hex.union("_."), { min: 1 }),
          "#",
          p.opt(p.seq(p.char(cs.of("eE")), p.opt(p.char(cs.of("+-"))), p.span(cs.digit, { min: 1 }))),
        )
        .emit("num"),
    ),
    // Single-character std_logic / character literal ('0', '1', 'Z', ''') vs qualified expr / attribute
    rule(p.seq("'", p.char(cs.not("\n")), "'").emit("str"), {
      prevNot: cs.identCont.union(")"),
    }),
    // VHDL attribute (clk'event, sig'range)
    sigilIdent("'", { emit: "prop" }),
    lit("'", "punct"),
  ],
});
