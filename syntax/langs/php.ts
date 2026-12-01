import { bracketAttr, codeLang, cs, lit } from "../dsl/index.ts";

export default codeLang({
  name: "php",
  group: "clike",
  extensions: ["php"],
  rules: (g, ctx) => [
    bracketAttr(g, ctx, ["#["]),
    lit(["<?php", "<?=", "?>"], "kwd"),
  ],
  words: {
    keywords:
      "abstract and array as break callable case catch class clone const continue declare default die do echo else elseif empty enddeclare endfor endforeach endif endswitch endwhile enum eval exit extends final finally fn for foreach function global goto if implements include include_once instanceof insteadof interface isset list match namespace new or print private protected public readonly require require_once return static switch throw trait try unset use var while xor yield",
    types: "bool float int iterable mixed never object string void self parent",
    constants: "true false null TRUE FALSE NULL",
    typeAfter: "class interface trait enum extends implements new instanceof",
  },
  comments: { line: ["//", "#"], block: ["/*", "*/"] },
  strings: [
    {
      quote: '"',
      multiline: true,
      escape: "backslash",
      interp: { open: "${", bareDollar: true },
      extraRules: (g, { interpExpr }) => [
        lit("{", "kwd", { nextIn: cs.of("$"), trans: g.push(interpExpr!) }),
      ],
    },
    { quote: "'", multiline: true, escLits: ["\\'", "\\\\"] },
  ],
  sigils: { prefixes: "$" },
});
