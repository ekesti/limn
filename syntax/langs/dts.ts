import {
  codeLang,
  cPreproc,
  cs,
  esc,
  lit,
  p,
  rule,
  sigilIdent,
  strSpec,
} from "../dsl/index.ts";

const dtsEsc = esc.backslash("hex2", "oct3");

export default codeLang({
  name: "dts",
  aliases: ["devicetree", "dtsi", "dtso"],
  group: "systems",
  extensions: ["dts", "dtsi", "dtso"],
  afterDot: false,
  rules: (g, ctx) => {
    const byteArr = g.mode("byteArr");
    byteArr.skipSpaces().rules(
      lit("]", "punct", { trans: g.pop() }),
      rule(p.span(cs.hex, { min: 1, max: 2 }).emit("num")),
    );

    return [
      // Property names starting with '#' (e.g. #address-cells, #size-cells, #interrupt-cells)
      // Must precede cPreproc so `#address-cells = <2>;` is a property, not a preprocessor directive.
      rule(
        p.seq(
          p.seq("#", p.char(cs.identStart), p.span(cs.hyphenIdent)).emit("prop"),
          p.look(p.seq(p.span(cs.ws), "=")),
        ),
      ),
      ...cPreproc(g, ctx),
      // Device Tree directives: /dts-v1/, /plugin/, /include/, /memreserve/, /delete-node/, /bits/, etc.
      rule(p.seq("/", p.span(cs.hyphenIdent, { min: 1 }), "/").emit("kwd")),
      // Phandle references: &uart0, &{/soc/serial@10000000}
      sigilIdent("&", { emit: "var" }),
      // Unit addresses on nodes: serial@10000000, memory@80000000
      rule(p.seq("@", p.span(cs.hex.union(",_"), { min: 1 })).emit("num")),
      // Byte string arrays: [00 11 22 33 44 55]
      lit("[", "punct", { trans: g.push(byteArr) }),
      // Node label: `uart0: serial@10000000`
      rule(
        p.seq(
          p.seq(p.char(cs.identStart), p.span(cs.identCont)).emit("var"),
          p.look(":"),
        ),
      ),
      // Property assignment: `compatible = ...;`
      rule(
        p.seq(
          p.seq(p.char(cs.identStart), p.span(cs.hyphenIdent.union(","))).emit("prop"),
          p.look(p.seq(p.span(cs.ws), p.choice("=", ";"))),
        ),
      ),
    ];
  },
  words: {
    cont: cs.hyphenIdent,
    keywords: "dts-v1 plugin include memreserve delete-node delete-property omit-if-no-ref bits",
    constants: "true false",
  },
  comments: { line: "//", block: ["/*", "*/"] },
  strings: [strSpec('"', "'").escape(dtsEsc)],
});
