import { defineLang } from "../builder.ts";
import { cs } from "../charset.ts";
import { docCommentRule, softDemoteCheck } from "../constructs.ts";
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
  jsGenericArrowPat,
  jsParenArrowPat,
  jsPropColonPat,
  tsAfterIdentPat,
  tsMethodHeadPat,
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

const JS_COMMENTS_SPEC = {
  blockComment: ["/*", "*/"] as const,
  lineComment: "//",
};
const jsObjDemote = softDemoteCheck("=:,;)]}.?+-/^%&|!<>(\r\n", JS_COMMENTS_SPEC);
const JS_ESCAPES = esc.backslash("hex2", "u4", "uBrace", "oct3");

const JS_CLASS_INTRO = ["class", "enum"];
const JS_TYPE_INTRO = ["extends", "new", "instanceof"];
const TS_TYPE_INTRO = [...JS_TYPE_INTRO, "implements"];
const TS_TYPE_EXPR_INTRO = ["as", "satisfies", "is"];
const TS_TYPE_PREFIX_KWDS = [
  "keyof",
  "typeof",
  "readonly",
  "infer",
  "asserts",
  "new",
  "abstract",
  "is",
  "import",
];
const JS_COND_KWDS = ["if", "while", "for", "with", "catch"];
const JS_BLOCK_KWDS = ["try", "else", "finally", "do"];
const NO_REGEX_KWDS = ["this", "super", "debugger"];
const JS_START = cs.identStart.union("$");
const JS_CONT = cs.identCont.union("$");
const JS_IDENT_PAT = p.seq(p.char(JS_START), p.span(JS_CONT));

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

export interface JSLangOpts {
  readonly name: string;
  readonly aliases?: readonly string[];
  readonly extensions: readonly string[];
  readonly typed: boolean;
  readonly jsx: boolean;
  readonly baseLang?: string;
  readonly extraKeywords?: string;
  readonly extraClassIntro?: readonly string[];
}

export function jsLang(opts: JSLangOpts): SyntaxLang {
  const { name, aliases, extensions, typed, jsx, baseLang, extraKeywords, extraClassIntro } = opts;
  const baseHardKwds = typed ? TS_HARD_KEYWORDS : JS_HARD_KEYWORDS + " void";
  const softPrefixKwds = typed ? TS_SOFT_PREFIX_KEYWORDS : JS_SOFT_PREFIX_KEYWORDS;
  const softIdentKwds = typed ? TS_SOFT_IDENT_KEYWORDS : JS_SOFT_IDENT_KEYWORDS;
  const baseHardTable = words({
    kwd: baseHardKwds,
    type: typed ? TS_TYPES : undefined,
    const: JS_CONSTS,
  });
  const baseHardAndPrefixTable = baseHardTable.add({ kwd: softPrefixKwds });
  const baseMainTable = baseHardAndPrefixTable.add({ kwd: softIdentKwds });

  if (baseLang) {
    const extra = extraKeywords ? { kwd: extraKeywords } : undefined;
    return {
      name,
      aliases,
      group: "js",
      extensions,
      baseLang,
      tableOverrides: extra
        ? [
            { replace: baseHardTable, with: baseHardTable.add(extra) },
            { replace: baseHardAndPrefixTable, with: baseHardAndPrefixTable.add(extra) },
            { replace: baseMainTable, with: baseMainTable.add(extra) },
          ]
        : undefined,
      modes: [],
    };
  }

  const hardTable = extraKeywords ? baseHardTable.add({ kwd: extraKeywords }) : baseHardTable;
  const hardAndPrefixTable = extraKeywords
    ? baseHardAndPrefixTable.add({ kwd: extraKeywords })
    : baseHardAndPrefixTable;
  const mainTable = extraKeywords ? baseMainTable.add({ kwd: extraKeywords }) : baseMainTable;
  const jsSoftIdentDemote = softDemoteCheck("=:,;)]}.?+-*/^%&|!<>([\r\n", {
    ...JS_COMMENTS_SPEC,
    skipTable: hardAndPrefixTable,
  });
  const jsSoftPrefixDemote = softDemoteCheck("=:,;)]}.?+-/^%&|!>\r\n", {
    ...JS_COMMENTS_SPEC,
    allowUnary: true,
    skipTable: hardTable,
  });

  return defineLang({ name, aliases, group: "js", extensions }, (g) => {
    const codeModes = new Map<JSModeName, ReturnType<typeof g.mode>>();
    for (const mi of JS_CODE_MODES) codeModes.set(mi.name, g.mode(mi.name));
    const modeOf = (n: JSModeName) => codeModes.get(n)!;

    const comments: SyntaxRule[] = [
      lineComment("//"),
      docCommentRule(g, "doc-comment"),
      blockComment("/*", "*/"),
    ];
    const afterIdentPat = typed ? tsAfterIdentPat : jsAfterIdentPat;

    const afterDot = g.afterDot({
      start: JS_START,
      cont: JS_CONT,
      prefixRules: [...comments, sigilIdent("#", { cont: JS_CONT, emit: "prop", trans: g.pop() })],
      checks: [{ when: "onFallback", match: afterIdentPat, emit: "func" }],
    });

    const jsIdent = identRule({ start: JS_START, cont: JS_CONT, table: mainTable });
    const extendsWords = typed ? ["extends", "implements"] : ["extends"];

    const template = g.interpString("template", {
      close: "`",
      multiline: true,
      exprOpener: "${",
      exprMode: modeOf("tplExpr"),
      escape: JS_ESCAPES,
    });

    const typeAngle = g.mode("typeAngle");
    const typeAngleExpect = typed
      ? g.expect("typeAngleExpect", ...comments, lit("<", "oper", { trans: g.to(typeAngle) }))
      : undefined;

    const typeName = g.expect(
      "typeName",
      ...comments,
      lit("{", "punct", { trans: g.to(modeOf("objKey")) }),
      jsIdent.fallback("type").trans(typeAngleExpect ? g.to(typeAngleExpect) : g.pop()).toRule(),
    );

    // Statement-block opener: after `try`, `else`, `finally`, `do`, `=>`, `if (...)`, `static`, etc.
    const blockHead = g.mode("blockHead");
    blockHead
      .skipSpaces()
      .onDefault(g.popReconsume())
      .rules(...comments, lit("{", "punct", { trans: g.to(modeOf("expr")) }));

    // TypeScript type-expression & signature modes (allocated only for typed dialects).
    const tsTypeExpect = typed ? g.mode("tsTypeExpect") : undefined;
    const tsTypeAfter = typed ? g.mode("tsTypeAfter") : undefined;
    const tsTypeObj = typed ? g.mode("tsTypeObj") : undefined;
    const tsTypeParen = typed ? g.mode("tsTypeParen") : undefined;
    const tsTypeBracket = typed ? g.mode("tsTypeBracket") : undefined;
    const tsParamList = typed ? g.mode("tsParamList") : undefined;
    const tsColon = typed ? g.mode("tsColon") : undefined;
    const tsMethodAfterName = typed ? g.mode("tsMethodAfterName") : undefined;
    const tsTypeAliasHead = typed ? g.mode("tsTypeAliasHead") : undefined;
    const tsArrowAngle = typed ? g.mode("tsArrowAngle") : undefined;
    const tsClsKey = typed ? g.mode("tsClsKey") : undefined;

    const makeHeader = (prefix: string, bodyMode: ModeRef, allowExprDelims: boolean) => {
      const head = g.mode(`${prefix}Head`);
      const tail = g.mode(`${prefix}Tail`);
      head
        .skipSpaces()
        .onDefault(g.toReconsume(tail))
        .rules(
          ...comments,
          lit("{", "punct", { trans: g.to(bodyMode) }),
          jsIdent.fallback("type").onWords(extendsWords, g.stay()).trans(g.to(tail)),
        );
      tail
        .skipSpaces()
        .onDefault(g.popReconsume())
        .rules(
          ...comments,
          lit("{", "punct", { trans: g.to(bodyMode) }),
          lit(";", "punct", { trans: g.pop() }),
          lit("<", "oper", { trans: g.push(typeAngle) }),
          ...(allowExprDelims ? [lit(["(", "["], "punct", { trans: g.push(modeOf("expr")) })] : []),
          lit(",", "punct", { trans: g.to(head) }),
          lit(".", "punct"),
          jsIdent.onWords(extendsWords, g.to(head)).fallback("plain"),
        );
      return head;
    };

    const classHead = makeHeader("class", typed ? tsClsKey! : modeOf("objKey"), true);
    const ifaceHead = typed ? makeHeader("iface", tsTypeObj!, false) : undefined;

    const makeTypeContainer = (
      m: ReturnType<typeof g.mode>,
      close: string,
      closeKind: "oper" | "punct",
      closeTrans: Trans,
      containerOpts: { readonly paramColons?: boolean; readonly multiline?: boolean },
    ) => {
      m.skipSpaces();
      if (containerOpts.multiline) m.onNewline(g.stay());
      m.onDefault(g.popReconsume()).rules(
        ...comments,
        lit(close, closeKind, { trans: closeTrans }),
        lit("<", "oper", { trans: g.push(typeAngle) }),
        lit("{", "punct", { trans: g.push(typed ? tsTypeObj! : modeOf("objKey")) }),
        lit("(", "punct", { trans: g.push(typed ? tsTypeParen! : modeOf("expr")) }),
        lit("[", "punct", { trans: g.push(typed ? tsTypeBracket! : modeOf("expr")) }),
        ...(containerOpts.paramColons
          ? [
              lit([",", "..."], "punct"),
              lit(":", "punct", { trans: g.push(tsTypeExpect!) }),
            ]
          : [lit([",", ".", ":", ";"], "punct")]),
        lit(["=", "&", "|", "?", "+", "-"], "oper"),
        string('"', { escape: JS_ESCAPES }),
        string("'", { escape: JS_ESCAPES }),
        ...(typed ? [lit("`", "str", { trans: g.push(template) })] : []),
        number({ suffix: "n" }),
        ...(containerOpts.paramColons ? [number({ dotLeading: true })] : []),
        containerOpts.paramColons
          ? jsIdent.beforeTable(jsPropColonPat, "var").fallback("type")
          : jsIdent.fallback(typed ? "type" : "plain"),
      );
    };

    makeTypeContainer(typeAngle, ">", "oper", g.pop(), {});

    const decArgs = g.mode("decArgs");
    const decReturn = typed ? tsClsKey! : modeOf("objKey");
    decArgs
      .skipSpaces()
      .onDefault(g.toReconsume(decReturn))
      .rules(...comments, lit("(", "punct", { trans: g.push(modeOf("expr"), { returnTo: decReturn }) }));

    const tsMethodRule = typed
      ? rule(
          p.seq(
            p.notLook(p.seq("new", p.notLook(p.char(JS_CONT)))),
            JS_IDENT_PAT.emit("func"),
            p.look(tsMethodHeadPat),
          ),
          { trans: g.push(tsMethodAfterName!) },
        )
      : undefined;

    if (typed) {
      const tsTypeNewline = g
        .mode("tsTypeNewline")
        .skipSpaces()
        .onNewline(g.stay())
        .onDefault(g.popReconsume())
        .rules(...comments, lit(["|", "&"], "oper", { trans: g.to(tsTypeExpect!) }));

      tsColon!
        .skipSpaces()
        .onNewline(g.stay())
        .onDefault(g.popReconsume())
        .rules(...comments, lit("!", "oper"), lit(":", "punct", { trans: g.to(tsTypeExpect!) }));

      const tsCondQuest = g
        .mode("tsCondQuest")
        .skipSpaces()
        .onNewline(g.stay())
        .onDefault(g.popReconsume())
        .rules(...comments, lit("?", "oper", { trans: g.push(tsTypeExpect!, { returnTo: tsColon! }) }));

      const tsTypeAfterParen = g
        .mode("tsTypeAfterParen")
        .skipSpaces()
        .onNewline(g.to(tsTypeNewline))
        .onDefault(g.toReconsume(tsTypeAfter!))
        .rules(...comments, lit("=>", "kwd", { trans: g.to(tsTypeExpect!) }));

      tsTypeExpect!
        .skipSpaces()
        .onNewline(g.stay())
        .onDefault(g.popReconsume())
        .rules(
          ...comments,
          lit(["|", "&", "-", "+"], "oper"),
          lit("...", "punct"),
          lit("<", "oper", { trans: g.push(typeAngle) }),
          lit("{", "punct", { trans: g.push(tsTypeObj!, { returnTo: tsTypeAfter! }) }),
          lit("(", "punct", { trans: g.push(tsTypeParen!, { returnTo: tsTypeAfter! }) }),
          lit("[", "punct", { trans: g.push(tsTypeBracket!, { returnTo: tsTypeAfter! }) }),
          string('"', { escape: JS_ESCAPES, trans: g.to(tsTypeAfter!) }),
          string("'", { escape: JS_ESCAPES, trans: g.to(tsTypeAfter!) }),
          lit("`", "str", { trans: g.push(template, { returnTo: tsTypeAfter! }) }),
          number({ suffix: "n", trans: g.to(tsTypeAfter!) }),
          number({ dotLeading: true, trans: g.to(tsTypeAfter!) }),
          jsIdent.fallback("type").onWords(TS_TYPE_PREFIX_KWDS, g.stay()).trans(g.to(tsTypeAfter!)).toRule(),
        );

      tsTypeAfter!
        .skipSpaces()
        .onNewline(g.to(tsTypeNewline))
        .onDefault(g.popReconsume())
        .rules(
          ...comments,
          lit("<", "oper", { trans: g.push(typeAngle) }),
          lit("[", "punct", { trans: g.push(tsTypeBracket!) }),
          lit(".", "punct", { trans: g.to(tsTypeExpect!) }),
          lit(["|", "&"], "oper", { trans: g.to(tsTypeExpect!) }),
          rule(p.seq(p.lit("extends").emit("kwd"), p.notLook(p.char(JS_CONT))), {
            trans: g.push(tsTypeExpect!, { returnTo: tsCondQuest }),
          }),
          rule(p.seq(p.lit("is").emit("kwd"), p.notLook(p.char(JS_CONT))), { trans: g.to(tsTypeExpect!) }),
        );

      makeTypeContainer(tsTypeParen!, ")", "punct", g.to(tsTypeAfterParen), { paramColons: true, multiline: true });
      makeTypeContainer(tsTypeBracket!, "]", "punct", g.pop(), { paramColons: true, multiline: true });

      const tsArrowAfterAngle = g.expect("tsArrowAfterAngle", ...comments, lit("(", "punct", { trans: g.to(tsParamList!) }));
      makeTypeContainer(tsArrowAngle!, ">", "oper", g.to(tsArrowAfterAngle), {});

      tsMethodAfterName!
        .skipSpaces()
        .onNewline(g.pop())
        .onDefault(g.popReconsume())
        .rules(
          ...comments,
          lit("?", "oper"),
          lit("<", "oper", { trans: g.push(typeAngle) }),
          lit("(", "punct", { trans: g.to(tsParamList!) }),
        );

      const lightExprRules = (endRules: readonly SyntaxRule[]): readonly SyntaxRule[] => [
        ...comments,
        regexLiteral("dgimsuvy"),
        lit("=>", "kwd", { trans: g.push(blockHead) }),
        ...endRules,
        string('"', { escape: JS_ESCAPES }),
        string("'", { escape: JS_ESCAPES }),
        lit("`", "str", { trans: g.push(template) }),
        number({ suffix: "n" }),
        number({ dotLeading: true }),
        lit("...", "punct"),
        lit(".", "punct", { trans: g.push(afterDot) }),
        sigilIdent("#", { cont: JS_CONT, emit: "prop" }),
        lit(["(", "["], "punct", { trans: g.push(modeOf("expr")) }),
        lit("{", "punct", { trans: g.push(modeOf("objKey")) }),
        lit([",", ";", ":"], "punct"),
        lit(["/", "=", "+", "-", "*", "%", "&", "|", "^", "~", "!", "<", ">", "?"], "oper"),
        jsIdent
          .callParen()
          .onWords(TS_TYPE_EXPR_INTRO, g.push(tsTypeExpect!))
          .onWords(TS_TYPE_INTRO, g.push(typeName))
          .checks(jsSoftIdentDemote, jsSoftPrefixDemote)
          .onFallback(tsAfterIdentPat, "func")
          .fallback("var")
          .toRule(),
      ];

      const tsParamDef = g.mode("tsParamDef");
      tsParamDef.skipSpaces().rules(
        ...lightExprRules([
          lit(",", "punct", { trans: g.to(tsParamList!) }),
          lit(")", "punct", { trans: g.to(tsColon!) }),
        ]),
      );

      tsParamList!
        .skipSpaces()
        .onNewline(g.stay())
        .onDefault(g.popReconsume())
        .rules(
          ...comments,
          lit(")", "punct", { trans: g.to(tsColon!) }),
          lit([",", "..."], "punct"),
          lit("?", "oper"),
          lit(":", "punct", { trans: g.push(tsTypeExpect!) }),
          lit("=", "oper", { trans: g.to(tsParamDef) }),
          lit(["(", "[", "{"], "punct", { trans: g.push(modeOf("expr")) }),
          sigilIdent("@", { emit: "var" }),
          jsIdent.checks(jsSoftIdentDemote, jsSoftPrefixDemote).fallback("var"),
        );

      const tsClsInit = g.mode("tsClsInit");
      tsClsInit
        .skipSpaces()
        .onNewline(g.to(tsClsKey!))
        .rules(
          ...lightExprRules([
            lit("}", "punct", { trans: g.pop() }),
            lit([";", ","], "punct", { trans: g.to(tsClsKey!) }),
          ]),
        );

      tsClsKey!
        .skipSpaces()
        .onNewline(g.stay())
        .rules(
          ...comments,
          lit("}", "punct", { trans: g.pop() }),
          lit([";", ","], "punct"),
          lit(["*", "?", "!"], "oper"),
          lit("=", "oper", { trans: g.to(tsClsInit) }),
          lit(":", "punct", { trans: g.push(tsTypeExpect!) }),
          lit("{", "punct", { trans: g.push(modeOf("expr")) }),
          lit(["(", "["], "punct", { trans: g.push(modeOf("expr")) }),
          sigilIdent("@", { emit: "var", trans: g.to(decArgs) }),
          sigilIdent("#", { cont: JS_CONT, emit: "prop" }),
          string('"', { escape: JS_ESCAPES }),
          string("'", { escape: JS_ESCAPES }),
          number({ suffix: "n" }),
          tsMethodRule!,
          jsIdent
            .callParen()
            .onWord("static", g.push(blockHead))
            .beforeTable(jsPropColonPat, "prop")
            .checks(jsObjDemote)
            .onFallback(jsFuncRhsPat, "func")
            .fallback("prop")
            .toRule(),
        );

      tsTypeObj!
        .skipSpaces()
        .onNewline(g.stay())
        .onDefault(g.popReconsume())
        .rules(
          ...comments,
          lit("}", "punct", { trans: g.pop() }),
          lit([";", ","], "punct"),
          lit("?", "oper"),
          lit(":", "punct", { trans: g.push(tsTypeExpect!) }),
          lit("<", "oper", { trans: g.push(typeAngle) }),
          lit("(", "punct", { trans: g.push(tsParamList!) }),
          lit("[", "punct", { trans: g.push(tsTypeBracket!) }),
          string('"', { escape: JS_ESCAPES }),
          string("'", { escape: JS_ESCAPES }),
          number({ suffix: "n" }),
          tsMethodRule!,
          jsIdent.fallback("prop").beforeTable(jsPropColonPat, "prop").checks(jsObjDemote).toRule(),
        );

      const tsTypeAliasTail = g.expect(
        "tsTypeAliasTail",
        ...comments,
        lit("<", "oper", { trans: g.push(typeAngle) }),
        lit("=", "oper", { trans: g.to(tsTypeExpect!) }),
      );
      tsTypeAliasHead!
        .skipSpaces()
        .onNewline(g.pop())
        .onDefault(g.popReconsume())
        .rules(...comments, jsIdent.fallback("type").trans(g.to(tsTypeAliasTail)).toRule());
    }

    const varExpect = g.expectIdent("varExpect", {
      start: JS_START,
      cont: JS_CONT,
      table: CONST_ENUM_TABLE,
      wordTrans: [{ word: "enum", trans: g.to(classHead) }],
      checks: [{ when: "onFallback", match: jsFuncRhsPat, emit: "func" }],
      fallback: "var",
      trans: typed ? g.to(tsColon!) : g.pop(),
      prefixRules: [...comments, lit("{", "punct", { trans: g.to(modeOf("objKey")) })],
    });

    const funcExpect = g.expect(
      "funcExpect",
      ...comments,
      lit("*", "oper"),
      ...(typed
        ? [
            lit("<", "oper", { trans: g.push(typeAngle) }),
            lit("(", "punct", { trans: g.to(tsParamList!) }),
          ]
        : []),
      identRule({ start: JS_START, cont: JS_CONT, fallback: "func" })
        .trans(typed ? g.to(tsMethodAfterName!) : g.pop())
        .toRule(),
    );

    const importExportExpect = typed
      ? g.expect(
          "importExportExpect",
          ...comments,
          rule(p.seq(p.lit("type").emit("kwd"), p.notLook(p.char(JS_CONT))), {
            trans: g.to(typeName),
          }),
        )
      : undefined;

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

    const jsxModes = jsx ? addJsxModes(g, modeOf("expr"), typed, typeName, typeAngle) : undefined;

    for (const mi of JS_CODE_MODES) {
      const cur = modeOf(mi.name);
      const exprTarget = modeOf(mi.exprState);
      const valTarget = modeOf(mi.valState);
      const toExpr = trans.to(exprTarget);
      const toVal = trans.to(valTarget);
      const isObjKey = mi.name === "objKey";

      const rules: SyntaxRule[] = [
        ...(mi.name === "expr"
          ? [rule(p.seq(p.atStart(), "#!", p.span(cs.not("\n"))).emit("cmnt"))]
          : []),
        ...comments,
      ];
      if (mi.isExpr) rules.push(regexLiteral("dgimsuvy", { trans: toVal }));
      rules.push(
        lit("=>", "kwd", { trans: g.push(blockHead, { returnTo: exprTarget }) }),
        lit(["++", "--"], "oper", { trans: toVal }),
      );

      if (typed && mi.isExpr && !isObjKey) {
        rules.push(
          rule(p.seq(p.look(p.limit(256, jsGenericArrowPat)), p.lit("<").emit("oper")), {
            trans: g.push(tsArrowAngle!),
          }),
          rule(p.seq(p.look(p.limit(256, jsParenArrowPat)), p.lit("(").emit("punct")), {
            trans: g.push(tsParamList!),
          }),
        );
      }

      if (jsxModes) {
        if (mi.isExpr && !isObjKey) {
          rules.push(lit("<>", "punct", { trans: g.push(jsxModes.jsxBody, { returnTo: valTarget }) }));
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
        rules.push(
          lit("*", "oper"),
          lit(["/", "=", "+", "-", "%", "&", "|", "^", "~", "!", "<", ">", "?"], "oper", { trans: toExpr }),
        );
      } else {
        if (typed && !mi.isExpr) {
          rules.push(lit(["!==", "!="], "oper", { trans: toExpr }), lit("!", "oper"));
        }
        if (typed && mi.name === "objVal") {
          rules.push(rule(p.seq(p.lit(">").emit("oper"), p.look(p.seq(p.span(cs.ws), "{")))));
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
        sigilIdent("@", { emit: "var", trans: isObjMember ? g.to(decArgs) : undefined }),
        sigilIdent("#", { cont: JS_CONT, emit: "prop", trans: toVal }),
        lit(["(", "["], "punct", { trans: g.push(modeOf("expr"), { returnTo: valTarget }) }),
        lit("{", "punct", {
          trans:
            mi.name === "objVal" || isObjKey
              ? g.push(modeOf("expr"), { returnTo: modeOf("objKey") })
              : !mi.isExpr
                ? g.push(modeOf("expr"), { returnTo: exprTarget })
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

      if (typed && isObjKey) rules.push(tsMethodRule!);

      const classIntro = extraClassIntro ? [...JS_CLASS_INTRO, ...extraClassIntro] : JS_CLASS_INTRO;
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
        if (mi.name === "objExpr" || mi.name === "objVal") {
          modeIdent = modeIdent.onWord("static", g.push(blockHead, { returnTo: modeOf("objKey") }));
        }
        if (importExportExpect) {
          modeIdent = modeIdent.onWords(["import", "export"], g.push(importExportExpect, { returnTo: exprTarget }));
        }
        if (typed) {
          modeIdent = modeIdent
            .onWord("type", g.push(tsTypeAliasHead!, { returnTo: valTarget }))
            .onWord("interface", g.push(ifaceHead!, { returnTo: valTarget }))
            .onWords(TS_TYPE_EXPR_INTRO, g.push(tsTypeExpect!, { returnTo: valTarget }));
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

      cur.skipSpaces();
      if (mi.name === "objVal") cur.onNewline(g.to(modeOf("objKey")));
      cur.rules(...rules, modeIdent);
    }
  });
}
