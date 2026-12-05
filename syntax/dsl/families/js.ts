import { defineLang } from "../builder.ts";
import { cs } from "../charset.ts";
import { softDemoteCheck } from "../constructs.ts";
import { esc } from "../escape.ts";
import { regexLiteral, sigilIdent } from "../helpers.ts";
import { p } from "../pattern.ts";
import {
  blockComment,
  identRule,
  lineComment,
  lit,
  type ModeRef,
  number,
  rule,
  string,
  type SyntaxLang,
  type SyntaxRule,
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
const jsObjDemote = softDemoteCheck("=:,;)]}.?+-/^%&|!<>(\r\n", JS_COMMENTS_SPEC);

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
  readonly extraKeywords?: string;
  readonly extraClassIntro?: readonly string[];
}

export function jsLang(opts: JSLangOpts): SyntaxLang {
  const { name, aliases, extensions, typed, jsx, extraKeywords, extraClassIntro } = opts;
  const baseHardKwds = typed ? TS_HARD_KEYWORDS : JS_HARD_KEYWORDS + " void";
  const hardKwds = extraKeywords ? `${baseHardKwds} ${extraKeywords}` : baseHardKwds;
  const softPrefixKwds = typed ? TS_SOFT_PREFIX_KEYWORDS : JS_SOFT_PREFIX_KEYWORDS;
  const softIdentKwds = typed ? TS_SOFT_IDENT_KEYWORDS : JS_SOFT_IDENT_KEYWORDS;
  const hardTable = words({
    kwd: hardKwds,
    type: typed ? TS_TYPES : undefined,
    const: JS_CONSTS,
  });
  const hardAndPrefixTable = hardTable.add({ kwd: softPrefixKwds });
  const mainTable = hardAndPrefixTable.add({ kwd: softIdentKwds });
  const jsSoftIdentDemote = softDemoteCheck("=:,;)]}.?+-*/^%&|!<>([\r\n", {
    ...JS_COMMENTS_SPEC,
    skipTable: hardAndPrefixTable,
  });
  const jsSoftPrefixDemote = softDemoteCheck("=:,;)]}.?+-/^%&|!>\r\n", {
    ...JS_COMMENTS_SPEC,
    allowUnary: true,
    skipTable: hardTable,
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

      const jsIdent = identRule({ start: JS_START, cont: JS_CONT, table: mainTable });
      const extendsWords = typed ? ["extends", "implements"] : ["extends"];

      // Class / interface / enum header: highlights the declared & extended type names and
      // routes the body `{` directly to `objKey` (member body) rather than statement `expr`.
      const classHead = g.mode("classHead");
      const classTail = g.mode("classTail");
      const typeAngle = g.mode("typeAngle");
      const typeAngleExpect = typed
        ? g
            .mode("typeAngleExpect")
            .skipSpaces()
            .onNewline(g.pop())
            .onDefault(g.popReconsume())
            .rules(...comments, lit("<", "oper", { trans: g.to(typeAngle) }))
        : undefined;

      const typeName = g.mode("typeName");
      typeName
        .skipSpaces()
        .onNewline(g.pop())
        .onDefault(g.popReconsume())
        .rules(
          ...comments,
          lit("{", "punct", { trans: g.to(modeOf("objKey")) }),
          jsIdent
            .fallback("type")
            .trans(typeAngleExpect ? g.to(typeAngleExpect) : g.pop())
            .toRule(),
        );

      classHead
        .skipSpaces()
        .onDefault(g.toReconsume(classTail))
        .rules(
          ...comments,
          lit("{", "punct", { trans: g.to(modeOf("objKey")) }),
          jsIdent.fallback("type").onWords(extendsWords, g.stay()).trans(g.to(classTail)),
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
          jsIdent.fallback(typed ? "type" : "plain"),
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
          jsIdent.onWords(extendsWords, g.to(classHead)).fallback("plain"),
        );

      const varExpect = g.expectIdent("varExpect", {
        start: JS_START,
        cont: JS_CONT,
        table: CONST_ENUM_TABLE,
        wordTrans: [{ word: "enum", trans: g.to(classHead) }],
        checks: [{ when: "onFallback", match: jsFuncRhsPat, emit: "func" }],
        fallback: "var",
        prefixRules: [
          ...comments,
          lit("{", "punct", { trans: g.to(modeOf("objKey")) }),
        ],
      });

      const funcExpect = g.mode("funcExpect");
      funcExpect
        .skipSpaces()
        .onNewline(g.pop())
        .onDefault(g.popReconsume())
        .rules(
          ...comments,
          lit("*", "oper"),
          identRule({ start: JS_START, cont: JS_CONT, fallback: "func" })
            .trans(typeAngleExpect ? g.to(typeAngleExpect) : g.pop())
            .toRule(),
        );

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

      // Decorator arguments in class/struct/object member position (`@Watch('x') count = 0`):
      // optional `(...)` call returns to `objKey` so the decorated member stays a property/method.
      const decArgs = g.mode("decArgs");
      decArgs
        .skipSpaces()
        .onDefault(g.toReconsume(modeOf("objKey")))
        .rules(
          ...comments,
          lit("(", "punct", { trans: g.push(modeOf("expr"), { returnTo: modeOf("objKey") }) }),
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
          if (mi.isExpr && !isObjKey) {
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
          if (mi.isExpr && !isObjKey) {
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
          if (typed && !mi.isExpr) {
            // In TS value position, postfix `!` (not `!=` / `!==`) is non-null assertion; stay in val mode.
            rules.push(
              lit(["!==", "!="], "oper", { trans: toExpr }),
              lit("!", "oper"),
            );
          }
          if (typed && mi.name === "objVal") {
            // Closing `>` of a generic method return type (`render(): Foo<T> { ... }`) stays in objVal
            // so the following `{` opens a statement block instead of an object literal.
            rules.push(
              rule(p.seq(p.lit(">").emit("oper"), p.look(p.seq(p.span(cs.ws), "{")))),
            );
          }
          rules.push(
            lit(
              typed && !mi.isExpr
                ? ["/", "=", "+", "-", "*", "%", "&", "|", "^", "~", "<", ">", "?"]
                : ["/", "=", "+", "-", "*", "%", "&", "|", "^", "~", "!", "<", ">", "?"],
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

        const isObjMember = isObjKey || mi.name === "objExpr" || mi.name === "objVal";
        rules.push(
          sigilIdent("@", {
            emit: "var",
            trans: isObjMember ? g.to(decArgs) : undefined,
          }),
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

        const baseClassIntro = typed ? TS_CLASS_INTRO : JS_CLASS_INTRO;
        const classIntro = extraClassIntro ? [...baseClassIntro, ...extraClassIntro] : baseClassIntro;
        const typeIntro = typed ? TS_TYPE_INTRO : JS_TYPE_INTRO;
        let modeIdent = jsIdent
          .callParen()
          .onKind("kwd", g.to(isObjKey ? cur : exprTarget))
          .trans(toVal);

        if (isObjKey) {
          modeIdent = modeIdent
            .fallback("prop")
            .onWord("static", g.push(blockHead, { returnTo: modeOf("objKey") }))
            .beforeTable(jsPropColonPat, "prop")
            .checks(jsObjDemote)
            .onFallback(afterIdentPat, "func");
        } else {
          modeIdent = modeIdent
            .fallback("var")
            .onWord("switch", g.push(switchHead))
            .onWord("function", g.push(funcExpect, { returnTo: valTarget }));
          if (mi.name === "objVal") {
            modeIdent = modeIdent.onWord(
              "static",
              g.push(blockHead, { returnTo: modeOf("objKey") }),
            );
          }
          if (importExportExpect) {
            modeIdent = modeIdent.onWords(
              ["import", "export"],
              g.push(importExportExpect, { returnTo: exprTarget }),
            );
          }
          modeIdent = modeIdent
            .onWords(JS_COND_KWDS, g.push(condHead, { returnTo: exprTarget }))
            .onWords(JS_BLOCK_KWDS, g.push(blockHead, { returnTo: exprTarget }))
            .onWords(["const", "let", "var"], g.push(varExpect, { returnTo: valTarget }))
            .onWords(classIntro, g.push(classHead, { returnTo: valTarget }))
            .onWords(typeIntro, g.push(typeName, { returnTo: valTarget }))
            .onWords(NO_REGEX_KWDS, g.to(valTarget))
            .checks(jsSoftIdentDemote, jsSoftPrefixDemote)
            .onFallback(afterIdentPat, "func");
        }

        cur.skipSpaces().rules(...rules, modeIdent);
      }
    },
  );
}
