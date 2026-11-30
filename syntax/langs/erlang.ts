import { codeLang, cs, p, rule, sigilIdent, string } from "../dsl/index.ts";

export default codeLang({
  name: "erlang",
  aliases: ["erl", "hrl"],
  group: "scripting",
  extensions: ["erl", "hrl", "escript"],
  words: {
    keywords:
      "after and andalso band begin bnot bor bsl bsr bxor case catch cond div end fun if let maybe not of or orelse receive rem try when xor",
    constants: "true false ok error undefined",
  },
  comments: { line: "%" },
  strings: [{ quote: '"', multiline: true, escape: "backslash" }],
  extraRules: [
    // Module attributes (-module, -export, -define, -record, -spec, -type)
    rule(
      p.seq("-", p.char(cs.identStart), p.span(cs.identCont)).emit("kwd"),
      { atLineStart: true },
    ),
    // Character literal ($a, $\n, $\x1b)
    rule(
      p
        .seq(
          "$",
          p.choice(p.seq("\\", p.anyUtf8()), p.char(cs.not(" \t\r\n"))),
        )
        .emit("str"),
    ),
    // Macro invocation (?MODULE, ?LINE, ?FOO)
    sigilIdent("?", { emit: "const" }),
    // Record name (#state, #user)
    sigilIdent("#", { emit: "type" }),
    // Quoted atom ('foo-bar')
    string("'", { escape: "backslash", emit: "const" }),
  ],
});
