import {
  CCBit,
  commentBlock,
  commentEol,
  escapeRule,
  type LangSpec,
  lit,
  type ModeDef,
  numberRule,
  pat,
  type PatNode,
  patRule,
  prefixed,
  quoted,
  regexRule,
  type RuleDef,
  tr,
  type TransSpec,
  word,
  type WordTransDef,
  WS_BYTES,
} from "../tools/compiler/dsl/index.ts";

const JS_KEYWORDS =
  "as async await break case catch class const continue debugger default delete do else enum export extends finally for from function get if import in instanceof let new of return set static super switch this throw try typeof var void while with yield";
const TS_KEYWORDS =
  JS_KEYWORDS +
  " abstract asserts declare implements infer interface is keyof module namespace override private protected public readonly satisfies type using";
const TS_TYPES =
  "any bigint boolean never number object string symbol unknown void";
const JS_CONSTS = "true false null undefined NaN Infinity";
const JS_CONTROL_FLOW =
  "if for while switch catch with return throw typeof await yield new super import case";

const ASCII_UPPER = "ABCDEFGHIJKLMNOPQRSTUVWXYZ";
const ASCII_LOWER = "abcdefghijklmnopqrstuvwxyz";
const JSX_TAG_START = ASCII_UPPER + ASCII_LOWER + "_$";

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

// Declarative lookahead patterns (zero JS-specific code in VM!).
const jsPropColonPat: PatNode = pat.choice(
  pat.seq(pat.lit(":"), pat.notLook(pat.lit(":"))),
  pat.lit("?:"),
);

const jsOptCallPat: PatNode = pat.seq(
  pat.lit("?."),
  pat.spanBytes(WS_BYTES),
  pat.lit("("),
);

const jsCallParenPat: PatNode = pat.choice(pat.lit("("), jsOptCallPat);

const jsRetTypeAtom: PatNode = pat.choice(
  pat.seq(pat.lit("("), pat.balanced("(", ")", 6, 7, { skipCode: true })),
  pat.seq(pat.lit("["), pat.balanced("[", "]", 6, 7, { skipCode: true })),
  pat.seq(pat.lit("{"), pat.balanced("{", "}", 6, 7, { skipCode: true })),
  pat.seq(
    pat.lit("<"),
    pat.balanced("<", ">", 6, 7, { skipCode: true, stopBytes: "\n;{" }),
  ),
  pat.seq(pat.notLook(pat.lit("=>")), pat.notCls("\n;,)")),
);

const jsArrowTail: PatNode = pat.choice(
  pat.lit("=>"),
  pat.seq(pat.lit(":"), pat.repeat(jsRetTypeAtom), pat.lit("=>")),
);

const jsParenArrowPat: PatNode = pat.seq(
  pat.lit("("),
  pat.balanced("(", ")", 4, 5, { skipCode: true, stopBytes: ";" }),
  pat.spanBytes(WS_BYTES),
  jsArrowTail,
);

const jsGenericArrowPat: PatNode = pat.seq(
  pat.lit("<"),
  pat.balanced("<", ">", 4, 5, { skipCode: true, stopBytes: "\n;{" }),
  pat.spanBytes(WS_BYTES),
  jsParenArrowPat,
);

const jsFuncKwPat: PatNode = pat.seq(
  pat.lit("function"),
  pat.notLook(pat.cls(CCBit.IdentCont, "$")),
);

const jsIdentArrowPat: PatNode = pat.seq(
  pat.cls(CCBit.IdentStart, "$"),
  pat.span(CCBit.IdentCont, "$"),
  pat.spanBytes(WS_BYTES),
  pat.lit("=>"),
);

const jsIdentRhsPat: PatNode = pat.seq(
  pat.mark(0),
  pat.cls(CCBit.IdentStart, "$"),
  pat.span(CCBit.IdentCont, "$"),
  pat.mark(1),
  pat.choice(
    pat.seq(pat.spanBytes(WS_BYTES), pat.lit("=>")),
    pat.tableBranch(
      2,
      0,
      1,
      pat.seq(),
      pat.seq(
        pat.bytes(WS_BYTES),
        pat.spanBytes(WS_BYTES),
        pat.choice(jsParenArrowPat, jsGenericArrowPat, jsFuncKwPat, jsIdentArrowPat),
      ),
    ),
  ),
);

const jsFuncRhsPat: PatNode = pat.seq(
  pat.setLimit(256),
  pat.lit("="),
  pat.spanBytes(WS_BYTES),
  pat.look(pat.cls(CCBit.IdentStart, "$(<")),
  pat.choice(jsParenArrowPat, jsGenericArrowPat, jsIdentRhsPat),
);

const jsAfterIdentPat: PatNode = pat.choice(jsOptCallPat, jsFuncRhsPat);

function jsxBraceEmbed(target: string, trans?: TransSpec): RuleDef {
  return patRule(
    { firstBytes: "{" },
    pat.seq(
      pat.mark(0),
      pat.lit("{"),
      pat.mark(1),
      pat.balanced("{", "}", 2, 3, { quotes: true }),
      pat.emit(0, 1, "punct"),
      pat.embedDirect(1, 2, target),
      pat.emit(2, 3, "punct"),
    ),
    trans ? { trans } : undefined,
  );
}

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
  {
    name: "switchExpr",
    isExpr: true,
    exprState: "switchExpr",
    valState: "switchVal",
  },
  {
    name: "switchVal",
    isExpr: false,
    exprState: "switchExpr",
    valState: "switchVal",
  },
  { name: "tplExpr", isExpr: true, exprState: "tplExpr", valState: "tplVal" },
  { name: "tplVal", isExpr: false, exprState: "tplExpr", valState: "tplVal" },
];

function optSet(cur: string, target: string): TransSpec | undefined {
  return cur === target ? undefined : tr.set(target);
}

function buildJSWordTrans(
  typed: boolean,
  exprState: JSModeName,
  valState: JSModeName,
): WordTransDef[] {
  const typeIntro = typed ? TS_TYPE_INTRO : JS_TYPE_INTRO;
  const out: WordTransDef[] = [
    { word: "switch", trans: tr.push("switchHead") },
  ];
  for (const w of typeIntro) {
    out.push({ word: w, trans: tr.push("typeName") });
  }
  for (const w of NO_REGEX_KWDS) {
    out.push({ word: w, trans: tr.set(valState) });
  }
  out.push({ word: "*", trans: tr.set(exprState) });
  return out;
}

function buildJSLang(opts: {
  name: string;
  aliases?: readonly string[];
  extensions: readonly string[];
  typed: boolean;
  jsx: boolean;
}): LangSpec {
  const { name, aliases, extensions, typed, jsx } = opts;
  const keywords = typed ? TS_KEYWORDS : JS_KEYWORDS;
  const comments: RuleDef[] = [
    commentEol(["//"], { emitTodo: true }),
    commentBlock("/*", "*/", { emitTodo: true }),
  ];

  const modes: ModeDef[] = [];

  for (const mi of JS_CODE_MODES) {
    const rules: RuleDef[] = [...comments];
    const toExpr = optSet(mi.name, mi.exprState);
    const toVal = optSet(mi.name, mi.valState);

    if (mi.isExpr) {
      rules.push(regexRule("dgimsuvy", { trans: toVal }));
    }

    rules.push(
      lit(["=>"], "kwd", toExpr),
      lit(["++", "--"], "oper", toVal),
    );

    if (jsx) {
      if (mi.isExpr) {
        rules.push(lit(["<>"], "punct", tr.push("jsxBody", mi.valState)));
      }
      rules.push(
        lit(["</>"], "punct", toVal),
        lit(["</"], "punct", tr.push("jsxCloseTag", mi.valState), {
          nextBytes: JSX_TAG_START,
        }),
      );
      if (mi.isExpr) {
        rules.push(
          lit(["<"], "punct", tr.push("jsxOpenTag", mi.valState), {
            nextBytes: JSX_TAG_START,
          }),
        );
      }
    }

    rules.push(
      lit(
        ["/", "=", "+", "-", "*", "%", "&", "|", "^", "~", "!", "<", ">", "?"],
        "oper",
        toExpr,
      ),
      quoted('"', { emit: "str", escapes: true, trans: toVal }),
      quoted("'", { emit: "str", escapes: true, trans: toVal }),
      lit(["`"], "str", tr.push("template", mi.valState)),
      numberRule({ trans: toVal }),
      numberRule({ dotLeading: true, trans: toVal }),
      lit(["..."], "punct"),
      lit(["."], "punct", tr.push("afterDot", mi.valState)),
    );

    if (typed) {
      rules.push(
        prefixed("@", CCBit.IdentStart, CCBit.IdentCont, { emit: "var" }),
      );
    }
    rules.push(
      prefixed("#", CCBit.IdentStart, CCBit.IdentCont, {
        extraContBytes: "$",
        emit: "prop",
        trans: toVal,
      }),
    );

    rules.push(
      lit(["(", "["], "punct", tr.push("expr", mi.valState)),
      lit(["{"], "punct", tr.push("objKey", mi.valState)),
    );

    switch (mi.name) {
      case "expr":
      case "val":
        rules.push(
          lit([")", "]", "}"], "punct", tr.pop()),
          lit([",", ";", ":"], "punct", toExpr),
        );
        break;
      case "objKey":
        rules.push(
          lit([",", ";"], "punct"),
          lit([":"], "punct", tr.set("objExpr")),
          lit(["}"], "punct", tr.pop()),
          lit([")", "]"], "punct", tr.set("objExpr")),
        );
        break;
      case "objExpr":
      case "objVal":
        rules.push(
          lit([",", ";"], "punct", tr.set("objKey")),
          lit(["}"], "punct", tr.pop()),
          lit([")", "]", ":"], "punct", toExpr),
        );
        break;
      case "switchExpr":
      case "switchVal":
        rules.push(
          lit(["}"], "punct", tr.pop()),
          lit([")", "]", ",", ";", ":"], "punct", toExpr),
        );
        break;
      case "tplExpr":
      case "tplVal":
        rules.push(
          lit(["}"], "kwd", tr.pop()),
          lit([")", "]", ",", ";", ":"], "punct", toExpr),
        );
        break;
    }

    const wt = buildJSWordTrans(typed, mi.exprState, mi.valState);
    rules.push(
      word(CCBit.IdentStart, CCBit.IdentCont, {
        extraStartBytes: "$",
        extraContBytes: "$",
        table: 0,
        callParenSpaces: true,
        prePat:
          mi.name === "objKey"
            ? { guardBytes: "?:", node: jsPropColonPat }
            : undefined,
        afterPat: { guardBytes: "?=", node: jsAfterIdentPat },
        kwdCallPat:
          mi.name === "objKey"
            ? { skipTable: 1, guardBytes: "(?", node: jsCallParenPat }
            : undefined,
        wordTrans: wt,
        trans: toVal,
      }),
    );

    modes.push({ name: mi.name, skipSpaces: true, rules });
  }

  modes.push(
    {
      name: "afterDot",
      skipSpaces: true,
      defaultTrans: tr.popReconsume(),
      rules: [
        ...comments,
        prefixed("#", CCBit.IdentStart, CCBit.IdentCont, {
          extraContBytes: "$",
          emit: "prop",
          trans: tr.pop(),
        }),
        word(CCBit.IdentStart, CCBit.IdentCont, {
          extraStartBytes: "$",
          extraContBytes: "$",
          callParenSpaces: true,
          afterPat: { guardBytes: "?=", node: jsAfterIdentPat },
          trans: tr.pop(),
        }),
      ],
    },
    {
      name: "typeName",
      skipSpaces: true,
      defaultTrans: tr.popReconsume(),
      rules: [
        word(CCBit.IdentStart, CCBit.IdentCont, {
          extraStartBytes: "$",
          extraContBytes: "$",
          table: 0,
          fallbackKind: "type",
          trans: tr.pop(),
        }),
      ],
    },
    {
      name: "switchHead",
      skipSpaces: true,
      defaultTrans: tr.popReconsume(),
      rules: [
        ...comments,
        lit(["("], "punct", tr.push("expr")),
        lit(["{"], "punct", tr.set("switchExpr")),
      ],
    },
    {
      name: "template",
      defaultKind: "str",
      rules: [
        lit(["`"], "str", tr.pop()),
        lit(["${"], "kwd", tr.push("tplExpr")),
        escapeRule("\\", "esc"),
      ],
    },
  );

  if (jsx) {
    modes.push(
      {
        name: "jsxCloseTag",
        defaultTrans: tr.popReconsume(),
        rules: [
          word(0, CCBit.IdentCont, {
            extraStartBytes: ASCII_UPPER,
            extraContBytes: ".-",
            fallbackKind: "type",
            trans: tr.set("jsxCloseEnd"),
          }),
          word(CCBit.Under | CCBit.NonASCII, CCBit.IdentCont, {
            extraStartBytes: ASCII_LOWER + "$",
            extraContBytes: ".-",
            fallbackKind: "var",
            trans: tr.set("jsxCloseEnd"),
          }),
        ],
      },
      {
        name: "jsxCloseEnd",
        skipSpaces: true,
        defaultTrans: tr.popReconsume(),
        rules: [lit([">"], "punct", tr.pop())],
      },
      {
        name: "jsxOpenTag",
        defaultTrans: tr.popReconsume(),
        rules: [
          word(0, CCBit.IdentCont, {
            extraStartBytes: ASCII_UPPER,
            extraContBytes: ".-",
            fallbackKind: "type",
            trans: tr.set("jsxAttrs"),
          }),
          word(CCBit.Under | CCBit.NonASCII, CCBit.IdentCont, {
            extraStartBytes: ASCII_LOWER + "$",
            extraContBytes: ".-",
            fallbackKind: "var",
            trans: tr.set("jsxAttrs"),
          }),
        ],
      },
      {
        name: "jsxAttrs",
        skipSpaces: true,
        rules: [
          lit(["/>"], "punct", tr.pop()),
          lit([">"], "punct", tr.set("jsxBody")),
          jsxBraceEmbed(name),
          word(CCBit.IdentCont, CCBit.IdentCont, {
            extraStartBytes: "-:",
            extraContBytes: "-:",
            fallbackKind: "prop",
            trans: tr.set("jsxAttrEq"),
          }),
        ],
      },
      {
        name: "jsxBody",
        rules: [
          lit(["<>"], "punct", tr.push("jsxBody")),
          lit(["</>"], "punct", tr.pop()),
          lit(["</"], "punct", tr.set("jsxCloseTag"), {
            nextBytes: JSX_TAG_START,
          }),
          lit(["<"], "punct", tr.push("jsxOpenTag"), {
            nextBytes: JSX_TAG_START,
          }),
          jsxBraceEmbed(name),
        ],
      },
      {
        name: "jsxAttrEq",
        skipSpaces: true,
        defaultTrans: tr.setReconsume("jsxAttrs"),
        rules: [lit(["="], "oper", tr.set("jsxAttrVal"))],
      },
      {
        name: "jsxAttrVal",
        skipSpaces: true,
        defaultTrans: tr.setReconsume("jsxAttrs"),
        rules: [
          quoted('"', { emit: "str", trans: tr.set("jsxAttrs") }),
          quoted("'", { emit: "str", trans: tr.set("jsxAttrs") }),
          jsxBraceEmbed(name, tr.set("jsxAttrs")),
        ],
      },
    );
  }

  return {
    name,
    aliases,
    group: "js",
    extensions,
    tables: [
      {
        groups: typed
          ? [
              ["kwd", keywords],
              ["type", TS_TYPES],
              ["const", JS_CONSTS],
            ]
          : [
              ["kwd", keywords],
              ["const", JS_CONSTS],
            ],
      },
      { groups: [["kwd", JS_CONTROL_FLOW]] },
      {
        groups: [
          ["kwd", "function"],
          ["const", "async"],
        ],
      },
    ],
    modes,
  };
}

export const JS_LANGS: readonly LangSpec[] = [
  buildJSLang({
    name: "js",
    aliases: ["javascript", "mjs", "cjs"],
    extensions: ["js", "mjs", "cjs"],
    typed: false,
    jsx: false,
  }),
  buildJSLang({
    name: "ts",
    aliases: ["typescript", "mts", "cts"],
    extensions: ["ts", "mts", "cts"],
    typed: true,
    jsx: false,
  }),
  buildJSLang({
    name: "jsx",
    extensions: ["jsx"],
    typed: false,
    jsx: true,
  }),
  buildJSLang({
    name: "tsx",
    extensions: ["tsx"],
    typed: true,
    jsx: true,
  }),
];
