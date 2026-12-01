import { cs } from "../charset.ts";
import {
  blockComment,
  defineLang,
  ident,
  lineComment,
  lit,
  type ModeRef,
  number,
  regexLiteral,
  rule,
  sigilIdent,
  string,
  type SyntaxLang,
  type SyntaxRule,
  type SyntaxWordTrans,
  type Trans,
  trans,
} from "../lang.ts";
import { p } from "../pattern.ts";
import { words } from "../words.ts";
import {
  jsAfterIdentPat,
  jsCallParenPat,
  jsPropColonPat,
  tsAfterIdentPat,
  tsCallPat,
} from "./js-patterns.ts";
import { addJsxModes, JSX_TAG_START } from "./jsx.ts";

const JS_COMMON_KEYWORDS =
  "as async await break case catch class const continue debugger default delete do else enum export extends finally for from function get if import in instanceof let new of return set static super switch this throw try typeof var while with yield";
const JS_KEYWORDS = JS_COMMON_KEYWORDS + " void";
const TS_KEYWORDS =
  JS_COMMON_KEYWORDS +
  " abstract accessor asserts declare implements infer interface is keyof module namespace override private protected public readonly satisfies type using";
const TS_TYPES =
  "any bigint boolean never number object string symbol unknown void";
const JS_CONSTS = "true false null undefined NaN Infinity";
const JS_CONTROL_FLOW = words({
  kwd: "if for while switch catch with return throw typeof await yield new super import case",
});

const JS_TYPE_INTRO = [
  "class",
  "enum",
  "extends",
  "implements",
  "new",
  "instanceof",
];
const TS_TYPE_INTRO = [
  ...JS_TYPE_INTRO,
  "interface",
  "type",
  "as",
  "satisfies",
];
const NO_REGEX_KWDS = ["this", "super", "debugger"];

const JS_START = cs.identStart.union("$");
const JS_CONT = cs.identCont.union("$");

type JSModeName =
  | "expr"
  | "val"
  | "objKey"
  | "objExpr"
  | "objVal"
  | "switchExpr"
  | "switchVal"
  | "tplExpr"
  | "tplVal";

interface JSModeInfo {
  readonly name: JSModeName;
  readonly isExpr: boolean;
  readonly exprState: JSModeName;
  readonly valState: JSModeName;
}

const JS_CODE_MODES: readonly JSModeInfo[] = [
  { name: "expr", isExpr: true, exprState: "expr", valState: "val" },
  { name: "val", isExpr: false, exprState: "expr", valState: "val" },
  { name: "objKey", isExpr: true, exprState: "objExpr", valState: "objVal" },
  { name: "objExpr", isExpr: true, exprState: "objExpr", valState: "objVal" },
  { name: "objVal", isExpr: false, exprState: "objExpr", valState: "objVal" },
  { name: "switchExpr", isExpr: true, exprState: "switchExpr", valState: "switchVal" },
  { name: "switchVal", isExpr: false, exprState: "switchExpr", valState: "switchVal" },
  { name: "tplExpr", isExpr: true, exprState: "tplExpr", valState: "tplVal" },
  { name: "tplVal", isExpr: false, exprState: "tplExpr", valState: "tplVal" },
];

function optSet(cur: ModeRef, target: ModeRef): Trans | undefined {
  return cur.name === target.name ? undefined : trans.to(target);
}

export interface JSLangOpts {
  readonly name: string;
  readonly aliases?: readonly string[];
  readonly extensions: readonly string[];
  readonly typed: boolean;
  readonly jsx: boolean;
}

export function jsLang(opts: JSLangOpts): SyntaxLang {
  const { name, aliases, extensions, typed, jsx } = opts;
  const mainTable = words({
    kwd: typed ? TS_KEYWORDS : JS_KEYWORDS,
    type: typed ? TS_TYPES : undefined,
    const: JS_CONSTS,
  });

  return defineLang(
    { name, aliases, group: "js", extensions },
    (g) => {
      const codeModes = new Map<JSModeName, ReturnType<typeof g.mode>>();
      for (const mi of JS_CODE_MODES) {
        codeModes.set(mi.name, g.mode(mi.name));
      }
      const modeOf = (n: JSModeName) => codeModes.get(n)!;

      const comments: SyntaxRule[] = [
        lineComment("//"),
        blockComment("/*", "*/"),
      ];

      const afterIdentPat = typed ? tsAfterIdentPat : jsAfterIdentPat;

      const afterDot = g.afterDot({
        start: JS_START,
        cont: JS_CONT,
        prefixRules: [
          ...comments,
          sigilIdent("#", { cont: JS_CONT, emit: "prop", trans: g.pop() }),
        ],
        checks: [{ when: "onFallback", match: afterIdentPat, emit: "func" }],
      });

      const typeName = g.typeExpect({
        name: "typeName",
        start: JS_START,
        cont: JS_CONT,
        table: mainTable,
      });

      const switchHead = g.mode("switchHead");
      switchHead
        .skipSpaces()
        .onDefault(g.popReconsume())
        .rules(
          ...comments,
          lit("(", "punct", { trans: g.push(modeOf("expr")) }),
          lit("{", "punct", { trans: g.to(modeOf("switchExpr")) }),
        );

      const template = g.interpString("template", {
        close: "`",
        multiline: true,
        exprOpener: "${",
        exprMode: modeOf("tplExpr"),
        backslashEscapes: true,
      });

      const jsxModes = jsx ? addJsxModes(g, name, typed, typeName) : undefined;

      for (const mi of JS_CODE_MODES) {
        const cur = modeOf(mi.name);
        const exprTarget = modeOf(mi.exprState);
        const valTarget = modeOf(mi.valState);
        const toExpr = optSet(cur, exprTarget);
        const toVal = optSet(cur, valTarget);

        const rules: SyntaxRule[] = [
          ...(mi.name === "expr"
            ? [rule(p.seq(p.atStart(), "#!", p.span(cs.not("\n"))).emit("cmnt"))]
            : []),
          ...comments,
        ];
        if (mi.isExpr) {
          rules.push(regexLiteral("dgimsuvy", { trans: toVal }));
        }
        rules.push(
          lit("=>", "kwd", { trans: toExpr }),
          lit(["++", "--"], "oper", { trans: toVal }),
        );

        if (jsxModes) {
          if (mi.isExpr) {
            rules.push(
              lit("<>", "punct", {
                trans: g.push(jsxModes.jsxBody, { returnTo: valTarget }),
              }),
            );
          }
          rules.push(
            lit("</>", "punct", { trans: toVal }),
            lit("</", "punct", {
              nextIn: JSX_TAG_START,
              trans: g.push(jsxModes.jsxCloseTag, { returnTo: valTarget }),
            }),
          );
          if (mi.isExpr) {
            rules.push(
              lit("<", "punct", {
                nextIn: JSX_TAG_START,
                trans: g.push(jsxModes.jsxOpenTag, { returnTo: valTarget }),
              }),
            );
          }
        }

        rules.push(
          lit(
            ["/", "=", "+", "-", "*", "%", "&", "|", "^", "~", "!", "<", ">", "?"],
            "oper",
            { trans: toExpr },
          ),
          string('"', { escape: "backslash", trans: toVal }),
          string("'", { escape: "backslash", trans: toVal }),
          lit("`", "str", { trans: g.push(template, { returnTo: valTarget }) }),
          number({ suffix: "n", trans: toVal }),
          number({ dotLeading: true, trans: toVal }),
          lit("...", "punct"),
          lit(".", "punct", { trans: g.push(afterDot, { returnTo: valTarget }) }),
        );

        rules.push(
          sigilIdent("@", { emit: "var" }),
          sigilIdent("#", { cont: JS_CONT, emit: "prop", trans: toVal }),
          lit(["(", "["], "punct", {
            trans: g.push(modeOf("expr"), { returnTo: valTarget }),
          }),
          lit("{", "punct", {
            trans: g.push(modeOf("objKey"), { returnTo: valTarget }),
          }),
        );

        switch (mi.name) {
          case "expr":
          case "val":
            rules.push(
              lit([")", "]", "}"], "punct", { trans: g.pop() }),
              lit([",", ";", ":"], "punct", { trans: toExpr }),
            );
            break;
          case "objKey":
            rules.push(
              lit([",", ";"], "punct"),
              lit(":", "punct", { trans: g.to(modeOf("objExpr")) }),
              lit("}", "punct", { trans: g.pop() }),
              lit([")", "]"], "punct", { trans: g.to(modeOf("objExpr")) }),
            );
            break;
          case "objExpr":
          case "objVal":
            rules.push(
              lit([",", ";"], "punct", { trans: g.to(modeOf("objKey")) }),
              lit("}", "punct", { trans: g.pop() }),
              lit([")", "]", ":"], "punct", { trans: toExpr }),
            );
            break;
          case "switchExpr":
          case "switchVal":
            rules.push(
              lit("}", "punct", { trans: g.pop() }),
              lit([")", "]", ",", ";", ":"], "punct", { trans: toExpr }),
            );
            break;
          case "tplExpr":
          case "tplVal":
            rules.push(
              lit("}", "kwd", { trans: g.pop() }),
              lit([")", "]", ",", ";", ":"], "punct", { trans: toExpr }),
            );
            break;
        }

        const typeIntro = typed ? TS_TYPE_INTRO : JS_TYPE_INTRO;
        const wordTrans: SyntaxWordTrans[] = [
          { word: "switch", trans: g.push(switchHead) },
          ...typeIntro.map((word) => ({
            word,
            trans: g.push(typeName, { returnTo: valTarget }),
          })),
          ...NO_REGEX_KWDS.map((word) => ({ word, trans: g.to(valTarget) })),
        ];

        const checks =
          mi.name === "objKey"
            ? [
                { when: "beforeTable" as const, match: jsPropColonPat, emit: "plain" as const },
                {
                  when: "onTableHit" as const,
                  match: typed ? tsCallPat : jsCallParenPat,
                  emit: "func" as const,
                  skipTable: JS_CONTROL_FLOW,
                },
                { when: "onFallback" as const, match: afterIdentPat, emit: "func" as const },
              ]
            : [{ when: "onFallback" as const, match: afterIdentPat, emit: "func" as const }];

        rules.push(
          ident({
            start: JS_START,
            cont: JS_CONT,
            table: mainTable,
            callParen: true,
            checks,
            kindTrans: { kind: "kwd", trans: g.to(exprTarget) },
            wordTrans,
            trans: toVal,
          }),
        );

        cur.skipSpaces().rules(...rules);
      }
    },
  );
}
