import { codeLang, cs, esc, lit, p, rule, strSpec } from "../dsl/index.ts";

const WL_START = cs.alpha.union("$");
const WL_CONT = cs.alnum.union("$");

export default codeLang({
  name: "wolfram",
  aliases: ["wl", "mathematica"],
  group: "scripting",
  extensions: ["wl", "wls"],
  afterDot: false,
  words: {
    start: WL_START,
    cont: WL_CONT,
    keywords:
      "Module Block With Function If Which Switch Do For While Table Map Apply Select Cases ReplaceAll ReplaceRepeated Rule RuleDelayed Set SetDelayed Clear ClearAll BeginPackage EndPackage Begin End Needs Get Put Return Break Continue Throw Catch Quiet Check Association Dataset Grid Plot ListPlot Integrate Solve DSolve Simplify FullSimplify Expand Factor Limit Sum Product",
    constants: "True False Null None Automatic All Pi E I Infinity Indeterminate",
    callChecks: [
      {
        when: "onFallback",
        match: p.seq("[", p.notLook("[")),
        emit: "func",
      },
    ],
  },
  comments: { block: ["(*", "*)"], nested: true },
  strings: [strSpec('"').multiline().escape(esc.backslash("hex2", "u4", "oct3"))],
  rules: [
    // Pure function slot variables (#, #1, #name, ##, ##2)
    rule(
      p
        .seq(
          p.choice("##", "#"),
          p.opt(p.choice(p.span(cs.digit, { min: 1 }), p.seq(p.char(WL_START), p.span(WL_CONT)))),
        )
        .emit("var"),
    ),
    // Pattern blanks (___, __, _)
    lit(["___", "__", "_"], "oper"),
    lit(
      [":=", ":>", "->", "/.", "/;", "//@", "/@", "@@@", "@@", "===", "=!=", "<=", ">=", "==", "!=", "&&", "||", ";;"],
      "oper",
    ),
  ],
});
