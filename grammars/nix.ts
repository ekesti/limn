import {
  CCBit,
  codeLang,
  escapeRule,
  interpStringMode,
  type LangSpec,
  lit,
  type ModeDef,
  pat,
  patRule,
  prefixIdent,
  type RuleDef,
  tr,
} from "../tools/compiler/dsl/index.ts";

const NIX_EXTRA_RULES: readonly RuleDef[] = [
  lit(["''"], "str", tr.push("nixStr")),
  prefixIdent("<", {
    extraContBytes: "-./",
    closeByte: ">".charCodeAt(0),
    emit: "str",
  }),
  patRule(
    { firstBytes: "." },
    pat.token(
      pat.seq(
        pat.choice(pat.lit("./"), pat.lit("../")),
        pat.span(CCBit.IdentCont, "/.-+"),
      ),
      "str",
    ),
  ),
  patRule(
    { firstBytes: "/" },
    pat.token(
      pat.seq(
        pat.lit("/"),
        pat.notLook(pat.bytes("*/")),
        pat.span(CCBit.IdentCont, "/.-+", 1),
      ),
      "str",
    ),
    { boundaryBytes: " \t\n=[(" },
  ),
];

const NIX_EXTRA_MODES: readonly ModeDef[] = [
  interpStringMode({
    name: "nixStr",
    close: "''",
    multiline: true,
    exprOpener: "${",
    escLits: ["'''", "''$"],
    extraRules: [escapeRule("''\\", "esc")],
  }),
];

const nixLang: LangSpec = codeLang({
  name: "nix",
  group: "scripting",
  extensions: ["nix"],
  extraRules: NIX_EXTRA_RULES,
  extraModes: NIX_EXTRA_MODES,
  keywords: "assert else if import in inherit let or rec then with",
  constants: "true false null",
  lineComments: ["#"],
  blockComment: ["/*", "*/"],
  quotes: '"',
  multilineQuotes: '"',
  stringEscapes: true,
  interpolation: { kind: "dollarBrace", quotes: '"' },
  identContExtra: "-'",
});

export default nixLang;
