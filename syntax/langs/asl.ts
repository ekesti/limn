import { codeLang, cPreproc, cs, esc, lit, p, rule, strSpec } from "../dsl/index.ts";

const ASL_KEYWORDS =
  "acquire alias bankfield break breakpoint buffer case continue datatableregion default definitionblock device else elseif event external fatal field if include indexfield load loadtable method mutex name noop notify operationregion package powerresource processor release reset resourcetemplate return scope signal sleep stall switch thermalzone unload wait while";

const ASL_TYPES =
  "bufffieldobj buffobj ddbhandleobj debugobj deviceobj eventobj fieldunitobj intobj methodobj mutexobj opregionobj pkgobj powerresobj processorobj strobj thermalzoneobj unknownobj";

const ASL_CONSTS =
  "activehigh activelow addressrangeacpi addressrangememory addressrangenvs addressrangereserved anyacc bufferacc byteacc cacheable dwordacc edge embeddedcontrol exclusive false ffixedhw generalpurposeio genericserialbus iorestrictioninputonly iorestrictionnone iorestrictionoutputonly ipmi level lock maxfixed maxnotfixed minfixed minnotfixed nolock noncacheable notserialized one ones pcc pci_config pcibartarget posdecode prefetchable preserve pulldown pullnone pullup pulldefault qwordacc readonly readwrite resourceconsumer resourceproducer revision serialized shared smbus subdecode systemcmos systemio systemmemory true wordacc writeasones writeaszeros writecombining zero";

export default codeLang({
  name: "asl",
  aliases: ["acpi", "dsl"],
  group: "systems",
  extensions: ["asl", "dsl"],
  dotLeadingNumber: false,
  rules: (g, ctx) => [
    ...cPreproc(g, ctx),
    // Method declarations (`Method (RBST, 0, Serialized)`)
    rule(
      p.seq(
        p.litFold("method").emit("kwd"),
        p.span(cs.ws),
        p.lit("(").emit("punct"),
        p.span(cs.ws),
        p.seq(p.char(cs.identStart), p.span(cs.identCont)).emit("func"),
      ),
      { prevNot: cs.identCont },
    ),
    // ACPI namespace root prefix (`\_SB.PCI0.LPC0`)
    lit("\\", "punct"),
    lit(
      [
        "<<=",
        ">>=",
        "&&",
        "||",
        "==",
        "!=",
        "<=",
        ">=",
        "<<",
        ">>",
        "++",
        "--",
        "+=",
        "-=",
        "*=",
        "/=",
        "%=",
        "&=",
        "|=",
        "^=",
      ],
      "oper",
    ),
  ],
  words: {
    foldCase: true,
    keywords: ASL_KEYWORDS,
    types: ASL_TYPES,
    constants: ASL_CONSTS,
  },
  comments: { line: "//", block: ["/*", "*/"] },
  strings: [strSpec('"').escape(esc.backslash("hex2", "oct3"))],
});
