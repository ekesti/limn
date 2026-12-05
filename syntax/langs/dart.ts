import { codeLang, cs, esc, interp, strSpec } from "../dsl/index.ts";

export default codeLang({
  name: "dart",
  group: "app",
  extensions: ["dart"],
  words: {
    keywords:
      "assert await break case catch class const continue default do else enum extends final finally for if import in is new rethrow return static super switch this throw try var void while with yield",
    softKeywords:
      "abstract as async base covariant deferred export extension external factory get hide implements interface late library mixin on operator part required sealed set show sync type typedef when",
    softKeywordKeepBefore: "(",
    types:
      "bool double int num String Object List Map Set Future Stream Iterable dynamic Never",
    constants: "true false null",
    typeAfter:
      "class mixin enum interface extension typedef extends implements new as is",
    typeModifiers: "type",
    varAfter: "var",
    start: cs.identStart.union("$"),
    cont: cs.identCont.union("$"),
    genericCall: "<>",
  },
  comments: { line: "//", block: ["/*", "*/"], nested: true },
  strings: [
    strSpec('"', "'").withTriple().prefix("r"),
    strSpec('"', "'").withTriple().escape(esc.backslash("hex2", "u4", "uBrace")).interp(interp.dollar()),
  ],
  sigils: { prefixes: "@" },
});
