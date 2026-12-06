import {
  cs,
  defineLang,
  esc,
  ident,
  identRule,
  lineComment,
  lit,
  number,
  p,
  rule,
  sigilIdent,
  words,
} from "../dsl/index.ts";

const jqWords = words({
  kwd: "def as if then elif else end try catch reduce foreach import include module label break and or not empty",
  const: "true false null",
  func:
    "map map_values select keys keys_unsorted values length utf8bytelength has in contains inside to_entries from_entries with_entries group_by sort sort_by unique unique_by reverse flatten join split test match capture scan sub gsub tostring tonumber tojson fromjson type error debug env input inputs range first last nth limit isempty all any add min max min_by max_by floor ceil round sqrt abs ascii_downcase ascii_upcase ltrimstr rtrimstr startswith endswith indices index rindex paths leaf_paths getpath setpath delpaths del pick walk recurse transpose combinations explode implode booleans numbers strings arrays objects iterables scalars nulls normals finites infinite nan isinfinite isnan isfinite isnormal now todate fromdate strftime strptime mktime gmtime localtime builtins format halt halt_error",
});

export default defineLang(
  {
    name: "jq",
    group: "data",
    extensions: ["jq"],
  },
  (g) => {
    const root = g.mode("root");
    const afterDot = g
      .mode("afterDot")
      .onNewline(g.pop())
      .onDefault(g.popReconsume())
      .rules(ident({ fallback: "prop", trans: g.pop() }));
    const defExpect = g.expectIdent("defExpect", { fallback: "func" });

    const interpPair = g.delimPair({
      name: "interpExpr",
      nestedName: "interpNested",
      open: "(",
      close: ")",
      outerCloseKind: "kwd",
    });
    const strMode = g.interpString("str", {
      close: '"',
      multiline: true,
      exprOpener: "\\(",
      exprMode: interpPair.outer,
      escape: esc.backslash("u4"),
    });

    const bodyRules = [
      lineComment("#"),
      lit('"', "str", { trans: g.push(strMode) }),
      sigilIdent("$", { emit: "var" }),
      sigilIdent("@", { emit: "kwd" }),
      number({ dotLeading: true }),
      rule(p.seq(".", ".").emit("oper")),
      lit(".", "punct", { trans: g.push(afterDot) }),
      identRule({ table: jqWords, callParen: true, fallback: "var" })
        .beforeTable(p.seq(p.span(cs.ws), ":", p.notLook("=")), "prop", { noSpace: true })
        .onWord("def", g.push(defExpect))
        .toRule(),
      number(),
    ] as const;

    const punctOperRules = [
      lit(["{", "}", "(", ")", "[", "]", ",", ";", ":"], "punct"),
      lit(["|", "+", "-", "*", "/", "%", "<", ">", "=", "!", "?"], "oper"),
    ] as const;

    root.skipSpaces().rules(...bodyRules, ...punctOperRules);
    interpPair.outer.rules(...bodyRules, ...interpPair.outerPrefix, ...punctOperRules);
    interpPair.nested.rules(...bodyRules, ...interpPair.nestedPrefix, ...punctOperRules);
  },
);
