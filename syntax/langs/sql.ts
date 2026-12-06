import { codeLang, cs, esc, lineComment, lit, p, rule, string, strSpec } from "../dsl/index.ts";

export default codeLang({
  name: "sql",
  aliases: ["postgres", "postgresql", "pgsql", "psql", "plsql", "tsql", "sqlite", "mysql"],
  group: "data",
  extensions: ["sql"],
  rules: [
    // MySQL / BigQuery backtick-quoted identifiers (`select`, `user`)
    string("`", { escape: esc.doubled, emit: "var" }),
    // PostgreSQL JSONB/array operators (#>, #>>, #-, @>, <@); must not trigger MySQL # comments.
    lit(["#>>", "#>", "#-", "@>", "<@"], "oper"),
    // MySQL line-start `#` comments, T-SQL `#temp`/`##global` temp tables, and inline MySQL `#` comments.
    lineComment("#", { atLineStart: true }),
    rule(p.seq(p.choice("##", "#"), p.char(cs.identStart), p.span(cs.identCont)).emit("var"), {
      prevIn: cs.allWs.union("(,="),
    }),
    lineComment("#"),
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
  comments: { line: "--", block: ["/*", "*/"], nested: true },
  strings: [
    // PostgreSQL C-style escape string (E'it\'s ok\n')
    strSpec("'").prefix("e", { fold: true }).multiline().escape(esc.backslash("hex2", "u4", "u8", "oct3")),
    strSpec("'", '"').multiline().escape(esc.doubled),
  ],
});
