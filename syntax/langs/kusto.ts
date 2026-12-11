import { codeLang, cs, esc, ident, lit, p, rule, strSpec, words } from "../dsl/index.ts";

const KQL_HYPHEN_CONT = cs.identCont.union("-");

const KQL_HYPHEN_KWDS = words({
  kwd: "make-series mv-apply mv-expand parse-where project-away project-keep project-rename project-reorder sample-distinct top-hitters top-nested",
});

const KQL_TIMESPAN_UNITS = words({
  num: "d day days h hr hour hours m min minute minutes s sec second seconds ms millisecond milliseconds us microsecond microseconds ns nanosecond nanoseconds tick ticks",
});

export default codeLang({
  name: "kusto",
  aliases: ["kql"],
  group: "data",
  extensions: ["kql", "kusto"],
  rules: [
    // Hyphenated KQL operators without breaking subtraction like `a-b`
    ident({
      start: cs.alpha,
      cont: KQL_HYPHEN_CONT,
      table: KQL_HYPHEN_KWDS,
      requireTableHit: true,
      prevNot: cs.identCont,
    }),
    // Case-insensitive membership operator `in~`
    rule(
      p.seq(p.lit("in~"), p.notLook(p.char(cs.identCont))).emit("kwd"),
      { prevNot: cs.identCont },
    ),
    // Multi-character comparison operators
    lit(["!in~", "!in", "=~", "!~", "==", "!=", "<=", ">="], "oper"),
  ],
  words: {
    keywords:
      "alias and as asc between by case consume contains contains_cs count datatable desc distinct evaluate extend externaldata facet find fork getschema has has_all has_any has_cs hasprefix hassuffix in invoke join kind let limit lookup matches materialize not of on or order parse partition print project range reduce regex render sample scan search serialize set sort startswith startswith_cs summarize take to top union where with",
    types: "bool datetime decimal dynamic guid int long real string timespan",
    constants: "true false null",
  },
  comments: { line: "//" },
  strings: [
    // Verbatim (@"...", @'...') and obfuscated verbatim (h@"...", H@'...') strings
    strSpec('"', "'").prefix(["h@", "H@", "@"]).escape(esc.doubled),
    // Obfuscated strings (h"...", H'...')
    strSpec('"', "'").prefix("h", { fold: true }).escape(esc.backslash("hex2", "u4", "u8")),
    // Multi-line triple-quoted and standard strings
    strSpec('"', "'").withTriple().escape(esc.backslash("hex2", "u4", "u8")),
  ],
  numberSuffix: p.span(cs.alpha, { min: 1 }).classify(KQL_TIMESPAN_UNITS, "plain", {
    requireHit: true,
  }),
});
