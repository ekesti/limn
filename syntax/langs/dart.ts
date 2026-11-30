import { codeLang, cs, string } from "../dsl/index.ts";

const dartInterp = { kind: "dollarBrace", bareDollarIdent: true } as const;

export default codeLang({
  name: "dart",
  group: "clike",
  extensions: ["dart"],
  extraRules: [
    string('"', { prefix: "r", triple: true, multiline: true, escape: "none" }),
    string("'", { prefix: "r", triple: true, multiline: true, escape: "none" }),
    string('"', { prefix: "r", escape: "none" }),
    string("'", { prefix: "r", escape: "none" }),
  ],
  words: {
    keywords:
      "abstract as assert async await base break case catch class const continue covariant default deferred do dynamic else enum export extends extension external factory final finally for get hide if implements import in interface is late library mixin new on operator part required rethrow return sealed set show static super switch sync this throw try typedef var void when while with yield",
    types:
      "bool double int num String Object List Map Set Future Stream Iterable dynamic Never",
    constants: "true false null",
    typeAfter:
      "class mixin enum interface extension typedef extends implements new as is",
    start: cs.identStart.union("$"),
    cont: cs.identCont.union("$"),
    genericCall: "<>",
  },
  comments: { line: "//", block: ["/*", "*/"], nested: true },
  strings: [
    { quote: '"', triple: true, escape: "backslash", interp: dartInterp },
    { quote: '"', escape: "backslash", interp: dartInterp },
    { quote: "'", triple: true, escape: "backslash", interp: dartInterp },
    { quote: "'", escape: "backslash", interp: dartInterp },
  ],
  sigils: { prefixes: "@" },
});
