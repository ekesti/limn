import {
  esc,
  blockComment,
  cs,
  defineLang,
  hyphenIdent,
  lineComment,
  lit,
  number,
  p,
  rule,
  string,
  type SyntaxRuleCommon,
  type WordCheckInput,
  words,
} from "../dsl/index.ts";

const jsonConsts = words({ const: "true false null Infinity NaN" });

const negNum = (opts?: SyntaxRuleCommon) =>
  rule(
    p.choice(
      p.seq("-", p.look(p.char(cs.digit.union("."))), p.stdNum()).emit("num"),
      p.lit("-").emit("oper"),
    ),
    opts,
  );

export default defineLang(
  {
    name: "json",
    aliases: ["jsonc", "json5", "jsonl", "ndjson"],
    group: "data",
    extensions: ["json", "jsonc", "json5"],
  },
  (g) => {
    const val = g.mode("val");
    const objKey = g.mode("objKey");
    const objVal = g.mode("objVal");

    const cmnt = [
      lineComment("//"),
      blockComment("/*", "*/"),
    ] as const;

    const valStrings = [
      string('"', { escape: esc.backslash("hex2", "u4") }),
      string("'", { escape: esc.backslash("hex2", "u4") }),
    ] as const;

    const propCheck: readonly WordCheckInput[] = [{ when: "onFallback", match: ":", emit: "prop" }];

    val.skipSpaces().rules(
      ...cmnt,
      ...valStrings,
      number(),
      number({ dotLeading: true }),
      negNum(),
      lit("{", "punct", { trans: g.push(objKey) }),
      lit("[", "punct", { trans: g.push(val) }),
      lit(["}", "]"], "punct", { trans: g.pop(val) }),
      lit([":", ","], "punct"),
      hyphenIdent({ table: jsonConsts, checks: propCheck }),
    );

    objKey.skipSpaces().rules(
      ...cmnt,
      string('"', { escape: esc.backslash("hex2", "u4"), emit: "prop", trans: g.to(objVal) }),
      string("'", { escape: esc.backslash("hex2", "u4"), emit: "prop", trans: g.to(objVal) }),
      number({ trans: g.to(objVal) }),
      negNum({ trans: g.to(objVal) }),
      lit(":", "punct", { trans: g.to(objVal) }),
      lit("{", "punct", { trans: g.push(objKey, { returnTo: objVal }) }),
      lit("[", "punct", { trans: g.push(val, { returnTo: objVal }) }),
      lit(["}", "]"], "punct", { trans: g.pop(val) }),
      lit(",", "punct"),
      hyphenIdent({
        table: jsonConsts,
        checks: propCheck,
        fallback: "prop",
        trans: g.to(objVal),
      }),
    );

    objVal.skipSpaces().rules(
      ...cmnt,
      ...valStrings,
      number(),
      number({ dotLeading: true }),
      negNum(),
      lit(",", "punct", { trans: g.to(objKey) }),
      lit("{", "punct", { trans: g.push(objKey) }),
      lit("[", "punct", { trans: g.push(val) }),
      lit(["}", "]"], "punct", { trans: g.pop(val) }),
      lit(":", "punct"),
      hyphenIdent({ table: jsonConsts, checks: propCheck }),
    );
  },
);
