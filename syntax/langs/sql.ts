import { codeLang, cs, lit, p, rule, string } from "../dsl/index.ts";

export default codeLang({
  name: "sql",
  aliases: ["postgres", "postgresql", "sqlite", "mysql"],
  group: "clike",
  extensions: ["sql"],
  rules: [
    // MySQL / BigQuery backtick-quoted identifiers (`select`, `user`)
    string("`", { escape: "doubled", emit: "plain" }),
    // PostgreSQL JSONB path operators (#>, #>>) must not trigger MySQL # comments.
    lit(["#>>", "#>"], "oper"),
    // PostgreSQL dollar-quoted strings ($$...$$, $tag$...$tag$)
    rule(
      p
        .delimited({
          open: "$",
          capture: p.opt(p.seq(p.char(cs.identStart), p.span(cs.identCont))),
          openAfter: "$",
          closePre: "$",
          closePost: "$",
        })
        .emit("str"),
    ),
  ],
  words: {
    foldCase: true,
    keywords:
      "add all alter and any as asc begin between by case check column commit constraint create cross default delete desc distinct drop else end except exists explain foreign from full group having if in index inner insert intersect into is join key left like limit not nullif offset on or order outer primary recursive references returning right rollback select set table then to transaction truncate union unique update using values view when where with",
    types:
      "bigint binary bit blob boolean char clob date datetime decimal double float int integer json jsonb nchar numeric nvarchar real serial smallint text time timestamp uuid varbinary varchar",
    constants: "true false null",
  },
  comments: { line: ["--", "#"], block: ["/*", "*/"] },
  strings: [
    { quote: "'", multiline: true, escape: "doubled" },
    { quote: '"', multiline: true, escape: "doubled" },
  ],
});
