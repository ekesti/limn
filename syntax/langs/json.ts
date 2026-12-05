import {
  blockComment,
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
  string,
  type SyntaxRuleCommon,
  words,
} from "../dsl/index.ts";

const jsonConsts = words({ const: "true false null Infinity NaN" });

const signedNum = (opts?: SyntaxRuleCommon) =>
  rule(
    p.choice(
      p.seq(p.char(cs.of("+-")), p.look(p.char(cs.digit.union("."))), p.stdNum()).emit("num"),
      p.char(cs.of("+-")).emit("oper"),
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

    const jsonIdent = identRule({ cont: cs.hyphenIdent, table: jsonConsts }).onFallback(":", "prop");

    val.skipSpaces().rules(
      ...cmnt,
      ...valStrings,
      number(),
      number({ dotLeading: true }),
      signedNum(),
      lit("{", "punct", { trans: g.push(objKey) }),
      lit("[", "punct", { trans: g.push(val) }),
      lit(["}", "]"], "punct", { trans: g.pop(val) }),
      lit([":", ","], "punct"),
      jsonIdent,
    );

    objKey.skipSpaces().rules(
      ...cmnt,
      string('"', { escape: esc.backslash("hex2", "u4"), emit: "prop", trans: g.to(objVal) }),
      string("'", { escape: esc.backslash("hex2", "u4"), emit: "prop", trans: g.to(objVal) }),
      number({ trans: g.to(objVal) }),
      signedNum({ trans: g.to(objVal) }),
      lit(":", "punct", { trans: g.to(objVal) }),
      lit("{", "punct", { trans: g.push(objKey, { returnTo: objVal }) }),
      lit("[", "punct", { trans: g.push(val, { returnTo: objVal }) }),
      lit(["}", "]"], "punct", { trans: g.pop(val) }),
      lit(",", "punct"),
      ident({ cont: cs.hyphenIdent, fallback: "prop", trans: g.to(objVal) }),
    );

    objVal.skipSpaces().rules(
      ...cmnt,
      ...valStrings,
      number(),
      number({ dotLeading: true }),
      signedNum(),
      lit(",", "punct", { trans: g.to(objKey) }),
      lit("{", "punct", { trans: g.push(objKey) }),
      lit("[", "punct", { trans: g.push(val) }),
      lit(["}", "]"], "punct", { trans: g.pop(val) }),
      lit(":", "punct"),
      jsonIdent,
    );
  },
);
