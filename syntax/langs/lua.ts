import {
  codeLang,
  type LangSpec,
  pat,
  patRule,
  type RuleDef,
} from "../dsl/compat-index.ts";

const LUA_EXTRA_RULES: readonly RuleDef[] = [
  patRule(
    { firstBytes: "-" },
    pat.token(
      pat.seq(
        pat.lit("--["),
        pat.mark("eqStart"),
        pat.spanBytes("="),
        pat.mark("eqEnd"),
        pat.lit("["),
        pat.scanDelimClose("eqStart", "eqEnd", "]", "]"),
      ),
      "cmnt",
      { todo: true },
    ),
  ),
  patRule(
    { firstBytes: "[" },
    pat.token(
      pat.seq(
        pat.lit("["),
        pat.mark("eqStart"),
        pat.spanBytes("="),
        pat.mark("eqEnd"),
        pat.lit("["),
        pat.scanDelimClose("eqStart", "eqEnd", "]", "]"),
      ),
      "str",
    ),
  ),
];

const luaLang: LangSpec = codeLang({
  name: "lua",
  group: "scripting",
  extensions: ["lua"],
  extraRules: LUA_EXTRA_RULES,
  keywords:
    "and break do else elseif end for function goto if in local not or repeat return then until while",
  constants: "true false nil",
  lineComments: ["--"],
  quotes: "\"'",
  stringEscapes: true,
});

export default luaLang;
