import { delimEmbed } from "../helpers/embed.ts";
import {
  CCBit,
  lit,
  type ModeDef,
  quoted,
  type RuleDef,
  tr,
  type TransSpec,
  word,
} from "../../../tools/compiler/ir.ts";
import { ASCII_LOWER, ASCII_UPPER } from "../pat.ts";

export const JSX_TAG_START = ASCII_UPPER + ASCII_LOWER + "_$";

function jsxBraceEmbed(target: string, trans?: TransSpec): RuleDef {
  return delimEmbed({ open: "{", close: "}", direct: target, trans });
}

export function buildJsxModes(langName: string): ModeDef[] {
  return [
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
        jsxBraceEmbed(langName),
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
        jsxBraceEmbed(langName),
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
        quoted('"', { emit: "str", multiline: true, trans: tr.set("jsxAttrs") }),
        quoted("'", { emit: "str", multiline: true, trans: tr.set("jsxAttrs") }),
        jsxBraceEmbed(langName, tr.set("jsxAttrs")),
      ],
    },
  ];
}
