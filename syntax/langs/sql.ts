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
      "add all alter and any as asc begin between by case check column commit constraint create cross declare default delete desc distinct drop else end except exists explain foreign from full function group having if in index inner insert intersect into is join key language left like limit not nullif offset on or order outer primary procedure recursive references replace return returning returns right rollback select set table then to transaction trigger truncate union unique update using values view when where with",
    types:
      "bigint binary bit blob boolean char clob date datetime decimal double float int integer json jsonb nchar numeric nvarchar real serial smallint text time timestamp uuid varbinary varchar",
    constants: "true false null",
  },
  comments: { line: ["--", "#"], block: ["/*", "*/"] },
  strings: [
    // PostgreSQL C-style escape string (E'it\'s ok\n')
    { quote: "'", prefix: { text: "e", fold: true }, multiline: true, escape: "backslash" },
    { quote: "'", multiline: true, escape: "doubled" },
    { quote: '"', multiline: true, escape: "doubled" },
  ],
});
