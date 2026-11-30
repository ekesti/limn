import {
  codeLang,
  interpStringMode,
  type LangSpec,
  lit,
  type ModeDef,
  quoted,
  type RuleDef,
  tr,
} from "../tools/compiler/dsl/index.ts";

const CS_EXTRA_RULES: readonly RuleDef[] = [
  lit(['$@"', '@$"'], "str", tr.push("csInterpRaw")),
  lit(['$"'], "str", tr.push("csInterp")),
  quoted('"', {
    prefix: "@",
    multiline: true,
    raw: true,
    doubledQuote: true,
    escapes: true,
    emit: "str",
  }),
];

const CS_EXTRA_MODES: readonly ModeDef[] = [
  interpStringMode({
    name: "csInterp",
    close: '"',
    exprOpener: "{",
    escLits: ["{{", "}}"],
    backslashEscapes: true,
  }),
  interpStringMode({
    name: "csInterpRaw",
    close: '"',
    multiline: true,
    exprOpener: "{",
    escLits: ['""', "{{", "}}"],
  }),
];

const csLang: LangSpec = codeLang({
  name: "cs",
  aliases: ["csharp", "c#"],
  group: "clike",
  extensions: ["cs"],
  cPreproc: true,
  extraRules: CS_EXTRA_RULES,
  extraModes: CS_EXTRA_MODES,
  keywords:
    "abstract as async await base break case catch checked class const continue default delegate do else enum event explicit extern finally fixed for foreach get goto if implicit in init interface internal is lock namespace new operator out override params private protected public readonly record ref required return sealed set sizeof stackalloc static struct switch this throw try typeof unchecked unsafe using var virtual volatile when where while yield",
  types:
    "bool byte char decimal double float int long nint nuint object sbyte short string uint ulong ushort void dynamic Task List Dictionary",
  constants: "true false null",
  typeAfterKeywords: "class struct interface enum record new as is",
  lineComments: ["//"],
  blockComment: ["/*", "*/"],
  quotes: "\"'",
  stringEscapes: true,
  interpolation: { kind: "brace" },
});

export default csLang;
