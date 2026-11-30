import { codeLang, cs, lit } from "../dsl/index.ts";

export default codeLang({
  name: "php",
  group: "clike",
  extensions: ["php"],
  bracketAttr: ["#["],
  interpExpr: "dollarBrace",
  extraRules: [lit(["<?php", "<?=", "?>"], "kwd")],
  extend: (g, { interpExpr }) => {
    const phpDblStr = g.interpString("phpDblStr", {
      close: '"',
      multiline: true,
      exprOpener: "${",
      exprMode: interpExpr,
      bareDollarIdent: true,
      backslashEscapes: true,
      extraRules: [lit("{", "kwd", { nextIn: cs.of("$"), trans: g.push(interpExpr!) })],
    });
    const phpSingleStr = g.interpString("phpSingleStr", {
      close: "'",
      multiline: true,
      escLits: ["\\'", "\\\\"],
    });
    return [
      lit('"', "str", { trans: g.push(phpDblStr) }),
      lit("'", "str", { trans: g.push(phpSingleStr) }),
    ];
  },
  words: {
    keywords:
      "abstract and array as break callable case catch class clone const continue declare default die do echo else elseif empty enddeclare endfor endforeach endif endswitch endwhile enum eval exit extends final finally fn for foreach function global goto if implements include include_once instanceof insteadof interface isset list match namespace new or print private protected public readonly require require_once return static switch throw trait try unset use var while xor yield",
    types: "bool float int iterable mixed never object string void self parent",
    constants: "true false null TRUE FALSE NULL",
    typeAfter: "class interface trait enum extends implements new instanceof",
  },
  comments: { line: ["//", "#"], block: ["/*", "*/"] },
  sigils: { prefixes: "$" },
});
