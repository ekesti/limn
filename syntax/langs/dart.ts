import { codeLang, cs } from "../dsl/index.ts";

const dartInterp = { open: "${", bareDollar: true } as const;

export default codeLang({
  name: "dart",
  group: "app",
  extensions: ["dart"],
  words: {
    keywords:
      "assert await break case catch class const continue default do else enum extends final finally for if import in is new rethrow return static super switch this throw try var void while with yield",
    softKeywords:
      "abstract as async base covariant deferred export extension external factory get hide implements interface late library mixin on operator part required sealed set show sync typedef when",
    softKeywordKeepBefore: "(",
    types:
      "bool double int num String Object List Map Set Future Stream Iterable dynamic Never",
    constants: "true false null",
    typeAfter:
      "class mixin enum interface extension typedef extends implements new as is",
    varAfter: "var",
    start: cs.identStart.union("$"),
    cont: cs.identCont.union("$"),
    genericCall: "<>",
  },
  comments: { line: "//", block: ["/*", "*/"], nested: true },
  strings: [
    { quote: '"', prefix: "r", triple: true, escape: "none" },
    { quote: "'", prefix: "r", triple: true, escape: "none" },
    { quote: '"', prefix: "r", escape: "none" },
    { quote: "'", prefix: "r", escape: "none" },
    { quote: '"', triple: true, escape: "backslash", interp: dartInterp },
    { quote: '"', escape: "backslash", interp: dartInterp },
    { quote: "'", triple: true, escape: "backslash", interp: dartInterp },
    { quote: "'", escape: "backslash", interp: dartInterp },
  ],
  sigils: { prefixes: "@" },
});
