import { codeLang, cs, esc, interp, lit } from "../dsl/index.ts";

export default codeLang({
  name: "hack",
  group: "app",
  extensions: ["hack", "hhi"],
  afterDot: false,
  words: {
    keywords:
      "abstract as async attribute await break case catch category children class clone concurrent const continue ctx default do echo else elseif enum extends final finally for foreach function if implements inout instanceof insteadof interface is list match namespace new newtype parent print private protected public readonly reify require require_once return self shape static super switch this throw trait try tuple type unset use using var while xhp yield",
    types:
      "arraykey bool classname dict dynamic float int keyset mixed nonnull noreturn nothing num resource string vec void Awaitable Vector Map Set Pair",
    constants: "true false null",
    typeAfter: "class interface trait enum extends new instanceof is as",
    typeListAfter: "implements",
    typeAliasAfter: "type newtype",
    typePathSep: "\\",
    typeParams: "<>",
    funcAfter: "function",
  },
  comments: { line: ["//", "#"], block: ["/*", "*/"] },
  strings: [
    {
      quote: '"',
      multiline: true,
      escape: esc.backslash("hex2", "uBrace", "oct3"),
      interp: interp.dollar(),
      extraRules: (g, { interpExpr }) => [
        lit("{", "kwd", { nextIn: cs.of("$"), trans: g.push(interpExpr!) }),
      ],
    },
    { quote: "'", multiline: true, escLits: ["\\'", "\\\\"] },
  ],
  sigils: { prefixes: "$" },
  rules: (g, ctx) => {
    const afterArrow = g.afterDot({ name: "afterArrow", start: ctx.start, cont: ctx.cont });
    const hackAttr = g.mode("hackAttr").skipSpaces().onNewline(g.stay());
    ctx.inheritRoot(hackAttr, {
      prefix: [lit(">>", "punct", { trans: g.pop() })],
    });
    return [
      lit("<?hh", "section"),
      lit("<<", "punct", { nextIn: cs.identStart, trans: g.push(hackAttr) }),
      lit(["?->", "->"], "oper", { trans: g.push(afterArrow) }),
      lit(["===", "!==", "<=>", "|>", "??", "::", "=>"], "oper"),
    ];
  },
});
