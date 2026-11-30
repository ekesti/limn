import { interpStringMode } from "../helpers/interp.ts";
import { afterDotMode, typeExpectMode } from "../helpers/modes.ts";
import {
  CCBit,
  commentBlock,
  commentEol,
  type LangSpec,
  lit,
  type ModeDef,
  numberRule,
  quoted,
  type RuleDef,
  tr,
  type TransSpec,
  word,
  type WordTransDef,
} from "../../../tools/compiler/ir.ts";
import { prefixed, regexRule } from "../rules.ts";
import {
  jsAfterIdentPat,
  jsCallParenPat,
  jsPropColonPat,
} from "./js-patterns.ts";
import { buildJsxModes, JSX_TAG_START } from "./jsx.ts";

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
  return out;
}

export interface JSLangOpts {
  readonly name: string;
  readonly aliases?: readonly string[];
  readonly extensions: readonly string[];
  readonly typed: boolean;
  readonly jsx: boolean;
}

export function jsLang(opts: JSLangOpts): LangSpec {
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

    const wt = buildJSWordTrans(typed, mi.valState);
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
        kwdTrans: tr.set(mi.exprState),
        wordTrans: wt,
        trans: toVal,
      }),
    );

    modes.push({ name: mi.name, skipSpaces: true, rules });
  }

  modes.push(
    afterDotMode({
      extraStartBytes: "$",
      extraContBytes: "$",
      prefixRules: [
        ...comments,
        prefixed("#", CCBit.IdentStart, CCBit.IdentCont, {
          extraContBytes: "$",
          emit: "prop",
          trans: tr.pop(),
        }),
      ],
      afterPat: { guardBytes: "?=", node: jsAfterIdentPat },
    }),
    typeExpectMode({
      name: "typeName",
      extraStartBytes: "$",
      extraContBytes: "$",
    }),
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
    interpStringMode({
      name: "template",
      close: "`",
      multiline: true,
      exprOpener: "${",
      exprMode: "tplExpr",
      backslashEscapes: true,
    }),
  );

  if (jsx) {
    modes.push(...buildJsxModes(name));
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
    ],
    modes,
  };
}
