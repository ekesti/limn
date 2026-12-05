import { esc, codeLang, cs, lineBlockComment, lineComment, lit, p, string } from "../dsl/index.ts";

export default codeLang({
  name: "matlab",
  aliases: ["octave"],
  group: "scripting",
  extensions: ["m"],
  afterDot: "noSpace",
  words: {
    keywords:
      "arguments break case catch classdef continue else elseif end enumeration events for function global if methods otherwise parfor persistent properties return spmd switch try while",
    types:
      "double single int8 int16 int32 int64 uint8 uint16 uint32 uint64 logical char string cell struct table categorical function_handle",
    constants: "true false pi inf Inf nan NaN eps i j",
    typeAfter: "classdef",
  },
  comments: { line: "%" },
  strings: [{ quote: '"', escape: esc.doubled }],
  numberSuffix: p.char(cs.of("ij")),
  rules: (g) => [
    lineBlockComment(g, "%{", "%}", { nested: true }),
    // Ellipsis line continuation treats the rest of the line as a comment.
    lineComment("..."),
    // Single-quoted char vector only when not following a value (where ' is matrix transpose).
    string("'", {
      escape: esc.doubled,
      prevNot: cs.identCont.union(")]}.'"),
    }),
    lit("'", "oper"),
  ],
});
