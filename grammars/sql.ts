import { codeLang, type LangSpec } from "../tools/compiler/dsl/index.ts";

const sqlLang: LangSpec = codeLang({
  name: "sql",
  aliases: ["postgres", "postgresql", "sqlite", "mysql"],
  group: "clike",
  extensions: ["sql"],
  keywords:
    "add all alter and any as asc begin between by case check column commit constraint create cross default delete desc distinct drop else end except exists explain foreign from full group having if in index inner insert intersect into is join key left like limit not nullif offset on or order outer primary recursive references returning right rollback select set table then to transaction truncate union unique update using values view when where with",
  types:
    "bigint binary bit blob boolean char clob date datetime decimal double float int integer json jsonb nchar numeric nvarchar real serial smallint text time timestamp uuid varbinary varchar",
  constants: "true false null",
  caseInsensitive: true,
  lineComments: ["--", "#"],
  blockComment: ["/*", "*/"],
  quotes: "'\"",
  multilineQuotes: "'\"",
  doubledQuotes: "'\"",
});

export default sqlLang;
