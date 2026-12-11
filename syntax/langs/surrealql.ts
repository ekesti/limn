import { codeLang, cs, esc, lit, p, string, strSpec } from "../dsl/index.ts";

const SURQL_UNIT = p.choice(p.seq(p.char(cs.of("num")), "s"), p.char(cs.of("smhdwy")));

export default codeLang({
  name: "surrealql",
  aliases: ["surql"],
  group: "data",
  extensions: ["surql"],
  rules: [
    // Backtick-escaped identifiers (`select`, `user-id`)
    string("`", { escape: esc.doubled, emit: "var" }),
    // Graph edges and SurrealQL operators (longest prefixes first)
    lit(["<->", "->", "<-", "::", "==", "!=", "<=", ">=", "?=", "*=", "!~", "?~", "*~", "+=", "-="], "oper"),
  ],
  words: {
    foldCase: true,
    keywords:
      "access after all alter analyzer and api as asc assert at authenticate auto backup batch bearer before begin break by cancel cascade changefeed columns comment commit computed concurrently config content continue create database db default define delete desc diff drop duplicate else end event exists explain extend_candidates fetch field fields flexible for from full function grant group if ignore in include index info insert into is jwks jwt key kill let limit live merge middleware model mtree namespace ns not omit on only or order out overwrite parallel param pass patch permissions post put range readonly rebuild reference refresh relate remove return revoked root schemafull schemaless scope search select session set show since split start strict table tables tb tempfile then throw timeout to token transaction type unique unset update upsert use user value values version when where with",
    types:
      "any array bool bytes datetime decimal duration float int number object option record string uuid",
    constants: "true false null none",
    typeAfter: "type",
    typeParams: "<>",
  },
  comments: { line: ["--", "//", "#"], block: ["/*", "*/"] },
  strings: [
    // Typed string prefixes: r"table:id", d"2026-12-12T00:00:00Z", u"uuid", s"string"
    strSpec('"', "'").prefix(["r", "d", "u", "s"]).multiline().escape(esc.backslash("u4", "uBrace")),
    strSpec('"', "'").multiline().escape(esc.backslash("u4", "uBrace")),
  ],
  sigils: { prefixes: "$" },
  // Supports single and compound durations like `1h`, `30m`, `10s`, `5d`, `1h30m`
  numberSuffix: p.seq(SURQL_UNIT, p.repeat(p.seq(p.span(cs.digit, { min: 1 }), SURQL_UNIT))),
});
