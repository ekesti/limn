import {
  codeLang,
  type LangSpec,
  lit,
  type RuleDef,
} from "../tools/compiler/dsl/index.ts";

const PHP_EXTRA_RULES: readonly RuleDef[] = [
  lit(["<?php", "<?=", "?>"], "kwd"),
];

const phpLang: LangSpec = codeLang({
  name: "php",
  group: "clike",
  extensions: ["php"],
  extraRules: PHP_EXTRA_RULES,
  keywords:
    "abstract and array as break callable case catch class clone const continue declare default die do echo else elseif empty enddeclare endfor endforeach endif endswitch endwhile enum eval exit extends final finally fn for foreach function global goto if implements include include_once instanceof insteadof interface isset list match namespace new or print private protected public readonly require require_once return static switch throw trait try unset use var while xor yield",
  types: "bool float int iterable mixed never object string void self parent",
  constants: "true false null TRUE FALSE NULL",
  typeAfterKeywords:
    "class interface trait enum extends implements new instanceof",
  lineComments: ["//", "#"],
  blockComment: ["/*", "*/"],
  quotes: "\"'",
  multilineQuotes: "\"'",
  rawQuotes: "'",
  stringEscapes: true,
  interpolation: { kind: "dollarBrace", quotes: '"', bareDollarIdent: true },
  prefixIdent: { prefixes: "$" },
});

export default phpLang;
