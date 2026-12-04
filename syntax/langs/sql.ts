import { esc, codeLang, cs, lit, p, rule, string } from "../dsl/index.ts";

export default codeLang({
  name: "sql",
  aliases: ["postgres", "postgresql", "psql", "plsql", "tsql", "sqlite", "mysql"],
  group: "data",
  extensions: ["sql"],
  rules: [
    // MySQL / BigQuery backtick-quoted identifiers (`select`, `user`)
    string("`", { escape: esc.doubled, emit: "plain" }),
    // PostgreSQL JSONB/array operators (#>, #>>, @>, <@); #> must not trigger MySQL # comments.
    lit(["#>>", "#>", "@>", "<@"], "oper"),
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
      "add all alter always analyze and any array as asc begin between by cascade case cast check commit concurrently conflict constraint copy create cross database declare default deferred delete desc distinct do drop else end except exists explain fetch foreign from full function generated grant group having if ilike immediate in index inner insert intersect interval into is join lateral left like limit materialized not nothing nullif offset on only or order outer over primary procedure recursive references refresh restrict return returning returns revoke right rollback select set similar table then to transaction truncate union unique unlogged update using vacuum values view when where with",
    softKeywords:
      "column domain enum extension filter first key language next partition range replace rows schema temp temporary trigger type window",
    softKeywordKeepBefore: ";(",
    types:
      "bigint bigserial binary bit blob bool boolean bytea char cidr citext clob date datetime decimal double float float4 float8 inet int int2 int4 int8 integer json jsonb macaddr money nchar numeric nvarchar real serial smallint smallserial text time timestamp timestamptz timetz tsquery tsvector uuid varbinary varchar void xml",
    constants: "true false null",
  },
  comments: { line: ["--", "#"], block: ["/*", "*/"] },
  strings: [
    // PostgreSQL C-style escape string (E'it\'s ok\n')
    { quote: "'", prefix: { text: "e", fold: true }, multiline: true, escape: esc.backslash("hex2", "u4", "u8", "oct3") },
    { quote: "'", multiline: true, escape: esc.doubled },
    { quote: '"', multiline: true, escape: esc.doubled },
  ],
});
