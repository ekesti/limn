import {
  codeLang,
  type LangSpec,
  pat,
  patRule,
  type RuleDef,
} from "../tools/compiler/dsl/index.ts";

const LUA_EXTRA_RULES: readonly RuleDef[] = [
  patRule(
    { firstBytes: "-" },
    pat.seq(
      pat.mark(0),
      pat.lit("--["),
      pat.capRun("=", 0),
      pat.lit("["),
      pat.scanCapEnclosed("]", "]", 1, 2),
      pat.emit(0, 2, "cmnt", { todo: true }),
    ),
  ),
  patRule(
    { firstBytes: "[" },
    pat.seq(
      pat.mark(0),
      pat.lit("["),
      pat.capRun("=", 0),
      pat.lit("["),
      pat.scanCapEnclosed("]", "]", 1, 2),
      pat.emit(0, 2, "str"),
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
