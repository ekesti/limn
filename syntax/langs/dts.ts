import {
  blockComment,
  codeLang,
  cPreproc,
  cs,
  esc,
  lineComment,
  lit,
  p,
  rule,
  sigilIdent,
  strSpec,
} from "../dsl/index.ts";

const DTS_DIRECTIVES = [
  "/dts-v1/",
  "/plugin/",
  "/include/",
  "/memreserve/",
  "/delete-node/",
  "/delete-property/",
  "/omit-if-no-ref/",
  "/bits/",
  "/incbin/",
];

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
      lineComment("//"),
      blockComment("/*", "*/"),
      lit("]", "punct", { trans: g.pop() }),
      rule(p.span(cs.hex, { min: 1, max: 2 }).emit("num")),
    );

    const dtsWsOrCmnt = p.repeat(
      p.choice(
        p.span(cs.ws, { min: 1 }),
        p.seq("/*", p.until("*/", { consumeClose: true })),
      ),
    );

    return [
      // Property names starting with '#' (e.g. #address-cells, #size-cells, #interrupt-cells)
      // Must precede cPreproc so `#address-cells = <2>;` is a property, not a preprocessor directive.
      rule(
        p.seq(
          p.seq("#", p.char(cs.identStart), p.span(cs.hyphenIdent)).emit("prop"),
          p.look(p.seq(dtsWsOrCmnt, "=")),
        ),
      ),
      ...cPreproc(g, ctx),
      // Device Tree directives (explicit list so node paths like `&{/soc/uart}` stay normal).
      lit(DTS_DIRECTIVES, "kwd"),
      // Node path references (`&{/soc/serial@1000}`) and phandle references (`&uart0`)
      rule(p.seq("&{", p.span(cs.not("}\n"), { min: 1 }), "}").emit("var")),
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
          p.look(p.seq(dtsWsOrCmnt, "=")),
        ),
      ),
      // Boolean property at line start: `dma-coherent;`
      rule(
        p.seq(
          p.seq(p.char(cs.identStart), p.span(cs.hyphenIdent.union(","))).emit("prop"),
          p.look(p.seq(p.span(cs.ws), ";")),
        ),
        { atLineStart: true },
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
