import { defineLang } from "../builder.ts";
import { cs } from "../charset.ts";
import { softDemotePattern } from "../constructs.ts";
import { esc } from "../escape.ts";
import { regexLiteral, sigilIdent } from "../helpers.ts";
import { p } from "../pattern.ts";
import {
  blockComment,
  ident,
  lineComment,
  lit,
  type ModeRef,
  number,
  rule,
  string,
  type SyntaxLang,
  type SyntaxRule,
  type SyntaxWordTrans,
  type Trans,
  trans,
} from "../rules.ts";
import { words } from "../words.ts";
import {
  jsAfterIdentPat,
  jsFuncRhsPat,
  jsPropColonPat,
  tsAfterIdentPat,
} from "./js-patterns.ts";
import { addJsxModes, JSX_TAG_START } from "./jsx.ts";

const JS_HARD_KEYWORDS =
  "await break case catch class const continue debugger default delete do else enum export extends finally for function if import in instanceof let new return static super switch this throw try typeof var while with yield";
const JS_SOFT_PREFIX_KEYWORDS = "as async";
const JS_SOFT_IDENT_KEYWORDS = "from get of set";
const TS_HARD_KEYWORDS =
  JS_HARD_KEYWORDS + " implements interface private protected public";
const TS_SOFT_PREFIX_KEYWORDS =
  JS_SOFT_PREFIX_KEYWORDS + " asserts infer is keyof readonly satisfies";
const TS_SOFT_IDENT_KEYWORDS =
  JS_SOFT_IDENT_KEYWORDS +
  " abstract accessor declare module namespace override type using";
const TS_TYPES =
  "any bigint boolean never number object string symbol unknown void";
const JS_CONSTS = "true false null undefined NaN Infinity";
const CONST_ENUM_TABLE = words({ kwd: "enum" });
const IMPORT_TYPE_TABLE = words({ kwd: "type" });

const JS_COMMENTS_SPEC = {
  blockComment: ["/*", "*/"] as const,
  lineComment: "//",
};
const jsSoftPrefixDemotePat = softDemotePattern("=:,;)]}.?+-/^%&|!>\r\n", JS_COMMENTS_SPEC);
const jsSoftIdentDemotePat = softDemotePattern("=:,;)]}.?+-*/^%&|!<>([\r\n", JS_COMMENTS_SPEC);
const jsObjDemotePat = softDemotePattern("=:,;)]}.?+-/^%&|!<>(\r\n", JS_COMMENTS_SPEC);

const JS_ESCAPES = esc.backslash("hex2", "u4", "uBrace", "oct3");

const JS_CLASS_INTRO = ["class", "enum"];
const TS_CLASS_INTRO = [...JS_CLASS_INTRO, "interface"];
const JS_TYPE_INTRO = ["extends", "new", "instanceof"];
const TS_TYPE_INTRO = [...JS_TYPE_INTRO, "implements", "type", "as", "satisfies"];
const JS_COND_KWDS = ["if", "while", "for", "with", "catch"];
const JS_BLOCK_KWDS = ["try", "else", "finally", "do"];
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
  const hardKwds = typed ? TS_HARD_KEYWORDS : JS_HARD_KEYWORDS + " void";
  const softPrefixKwds = typed ? TS_SOFT_PREFIX_KEYWORDS : JS_SOFT_PREFIX_KEYWORDS;
  const softIdentKwds = typed ? TS_SOFT_IDENT_KEYWORDS : JS_SOFT_IDENT_KEYWORDS;
  const hardTable = words({
    kwd: hardKwds,
    type: typed ? TS_TYPES : undefined,
    const: JS_CONSTS,
  });
  const hardAndPrefixTable = words({
    kwd: hardKwds + " " + softPrefixKwds,
    type: typed ? TS_TYPES : undefined,
    const: JS_CONSTS,
  });
  const mainTable = words({
    kwd: hardKwds + " " + softPrefixKwds + " " + softIdentKwds,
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

      const typeName = g.expectIdent("typeName", {
        start: JS_START,
        cont: JS_CONT,
        table: mainTable,
        fallback: "type",
        prefixRules: [
          ...comments,
          lit("{", "punct", { trans: g.to(modeOf("objKey")) }),
        ],
      });

      // Class / interface / enum header: highlights the declared & extended type names and
      // routes the body `{` directly to `objKey` (member body) rather than statement `expr`.
      const classHead = g.mode("classHead");
      const classTail = g.mode("classTail");
      const typeAngle = g.mode("typeAngle");

      classHead
        .skipSpaces()
        .onDefault(g.toReconsume(classTail))
        .rules(
          ...comments,
          lit("{", "punct", { trans: g.to(modeOf("objKey")) }),
          ident({
            start: JS_START,
            cont: JS_CONT,
            table: mainTable,
            fallback: "type",
            wordTrans: [
              { word: "extends", trans: g.stay() },
              ...(typed ? [{ word: "implements", trans: g.stay() }] : []),
            ],
            trans: g.to(classTail),
          }),
        );

      typeAngle
        .skipSpaces()
        .onDefault(g.popReconsume())
        .rules(
          ...comments,
          lit(">", "oper", { trans: g.pop() }),
          lit("<", "oper", { trans: g.push(typeAngle) }),
          lit("{", "punct", { trans: g.push(modeOf("objKey")) }),
          lit(["(", "["], "punct", { trans: g.push(modeOf("expr")) }),
          lit([",", ".", ":", ";"], "punct"),
          lit(["=", "&", "|", "?", "+", "-"], "oper"),
          string('"', { escape: JS_ESCAPES }),
          string("'", { escape: JS_ESCAPES }),
          number({ suffix: "n" }),
          ident({
            start: JS_START,
            cont: JS_CONT,
            table: mainTable,
            fallback: "plain",
          }),
        );

      classTail
        .skipSpaces()
        .onDefault(g.popReconsume())
        .rules(
          ...comments,
          lit("{", "punct", { trans: g.to(modeOf("objKey")) }),
          lit(";", "punct", { trans: g.pop() }),
          lit("<", "oper", { trans: g.push(typeAngle) }),
          lit(["(", "["], "punct", { trans: g.push(modeOf("expr")) }),
          lit(",", "punct", { trans: g.to(classHead) }),
          lit(".", "punct"),
          ident({
            start: JS_START,
            cont: JS_CONT,
            table: mainTable,
            wordTrans: [
              { word: "extends", trans: g.to(classHead) },
              ...(typed ? [{ word: "implements", trans: g.to(classHead) }] : []),
            ],
            fallback: "plain",
          }),
        );

      const varExpect = g.expectIdent("varExpect", {
        start: JS_START,
        cont: JS_CONT,
        table: CONST_ENUM_TABLE,
        wordTrans: [{ word: "enum", trans: g.to(classHead) }],
        checks: [{ when: "onFallback", match: jsFuncRhsPat, emit: "func" }],
        fallback: "plain",
        prefixRules: [
          ...comments,
          lit("{", "punct", { trans: g.to(modeOf("objKey")) }),
        ],
      });

      const funcExpect = g.expectIdent("funcExpect", {
        start: JS_START,
        cont: JS_CONT,
        fallback: "func",
        prefixRules: [...comments, lit("*", "oper")],
      });

      const importExportExpect = typed
        ? g.expectIdent("importExportExpect", {
            start: JS_START,
            cont: JS_CONT,
            table: IMPORT_TYPE_TABLE,
            requireTableHit: true,
            trans: g.to(typeName),
            prefixRules: comments,
          })
        : undefined;

      // Statement-block opener: after `try`, `else`, `finally`, `do`, `=>`, `if (...)`, `static`, etc.,
      // `{` opens a statement block (`expr`), while any other token falls back cleanly.
      const blockHead = g.mode("blockHead");
      blockHead
        .skipSpaces()
        .onDefault(g.popReconsume())
        .rules(
          ...comments,
          lit("{", "punct", { trans: g.to(modeOf("expr")) }),
        );

      const condHead = g.mode("condHead");
      condHead
        .skipSpaces()
        .onDefault(g.popReconsume())
        .rules(
          ...comments,
          lit("(", "punct", { trans: g.push(modeOf("expr"), { returnTo: blockHead }) }),
          lit("{", "punct", { trans: g.to(modeOf("expr")) }),
        );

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
        escape: JS_ESCAPES,
      });

      const jsxModes = jsx ? addJsxModes(g, modeOf("expr"), typed, typeName) : undefined;

      for (const mi of JS_CODE_MODES) {
        const cur = modeOf(mi.name);
        const exprTarget = modeOf(mi.exprState);
        const valTarget = modeOf(mi.valState);
        const toExpr = optSet(cur, exprTarget);
        const toVal = optSet(cur, valTarget);
        const isObjKey = mi.name === "objKey";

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
          lit("=>", "kwd", { trans: g.push(blockHead, { returnTo: exprTarget }) }),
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

        if (isObjKey) {
          // `*` in object/class member position starts a generator method (`*gen() {}`) — stay in `objKey`.
          rules.push(
            lit("*", "oper"),
            lit(
              ["/", "=", "+", "-", "%", "&", "|", "^", "~", "!", "<", ">", "?"],
              "oper",
              { trans: toExpr },
            ),
          );
        } else {
          rules.push(
            lit(
              ["/", "=", "+", "-", "*", "%", "&", "|", "^", "~", "!", "<", ">", "?"],
              "oper",
              { trans: toExpr },
            ),
          );
        }

        rules.push(
          string('"', { escape: JS_ESCAPES, trans: toVal }),
          string("'", { escape: JS_ESCAPES, trans: toVal }),
          lit("`", "str", { trans: g.push(template, { returnTo: valTarget }) }),
          number({ suffix: "n", trans: toVal }),
          number({ dotLeading: true, trans: toVal }),
          lit("...", "punct", { trans: toExpr }),
          lit(".", "punct", { trans: g.push(afterDot, { returnTo: valTarget }) }),
        );

        rules.push(
          sigilIdent("@", { emit: "var" }),
          sigilIdent("#", { cont: JS_CONT, emit: "prop", trans: toVal }),
          lit(["(", "["], "punct", {
            trans: g.push(modeOf("expr"), { returnTo: valTarget }),
          }),
          // `{` opens a statement block (`expr`) after values/methods and an object literal (`objKey`) in expressions.
          lit("{", "punct", {
            trans:
              mi.name === "objVal"
                ? g.push(modeOf("expr"), { returnTo: modeOf("objKey") })
                : !mi.isExpr
                  ? g.push(modeOf("expr"), { returnTo: exprTarget })
                  : isObjKey
                    ? g.push(modeOf("expr"), { returnTo: modeOf("objKey") })
                    : g.push(modeOf("objKey"), { returnTo: valTarget }),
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
              lit(":", "punct", { trans: g.push(blockHead, { returnTo: modeOf("switchExpr") }) }),
              lit([")", "]", ",", ";"], "punct", { trans: toExpr }),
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

        const classIntro = typed ? TS_CLASS_INTRO : JS_CLASS_INTRO;
        const typeIntro = typed ? TS_TYPE_INTRO : JS_TYPE_INTRO;
        const wordTrans: SyntaxWordTrans[] = isObjKey
          ? [{ word: "static", trans: g.push(blockHead, { returnTo: modeOf("objKey") }) }]
          : [
              { word: "switch", trans: g.push(switchHead) },
              { word: "function", trans: g.push(funcExpect, { returnTo: valTarget }) },
              ...(importExportExpect
                ? ["import", "export"].map((word) => ({
                    word,
                    trans: g.push(importExportExpect, { returnTo: exprTarget }),
                  }))
                : []),
              ...JS_COND_KWDS.map((word) => ({
                word,
                trans: g.push(condHead, { returnTo: exprTarget }),
              })),
              ...JS_BLOCK_KWDS.map((word) => ({
                word,
                trans: g.push(blockHead, { returnTo: exprTarget }),
              })),
              ...["const", "let", "var"].map((word) => ({
                word,
                trans: g.push(varExpect, { returnTo: valTarget }),
              })),
              ...classIntro.map((word) => ({
                word,
                trans: g.push(classHead, { returnTo: valTarget }),
              })),
              ...typeIntro.map((word) => ({
                word,
                trans: g.push(typeName, { returnTo: valTarget }),
              })),
              ...NO_REGEX_KWDS.map((word) => ({ word, trans: g.to(valTarget) })),
            ];

        const checks = isObjKey
          ? [
              { when: "beforeTable" as const, match: jsPropColonPat, emit: "plain" as const },
              { when: "onTableHit" as const, match: jsObjDemotePat, emit: "plain" as const },
              { when: "onFallback" as const, match: afterIdentPat, emit: "func" as const },
            ]
          : [
              {
                when: "onTableHit" as const,
                match: jsSoftIdentDemotePat,
                emit: "plain" as const,
                skipTable: hardAndPrefixTable,
              },
              {
                when: "onTableHit" as const,
                match: jsSoftPrefixDemotePat,
                emit: "plain" as const,
                skipTable: hardTable,
              },
              { when: "onFallback" as const, match: afterIdentPat, emit: "func" as const },
            ];

        rules.push(
          ident({
            start: JS_START,
            cont: JS_CONT,
            table: mainTable,
            callParen: true,
            checks,
            kindTrans: { kind: "kwd", trans: g.to(isObjKey ? cur : exprTarget) },
            wordTrans,
            trans: toVal,
          }),
        );

        cur.skipSpaces().rules(...rules);
      }
    },
  );
}
