import { esc, codeLang, cs, p, rule, sigilIdent, string } from "../dsl/index.ts";

export default codeLang({
  name: "erlang",
  aliases: ["erl", "hrl"],
  group: "functional",
  extensions: ["erl", "hrl", "escript"],
  afterDot: false,
  words: {
    keywords:
      "after and andalso band begin bnot bor bsl bsr bxor case catch cond div end fun if let maybe not of or orelse receive rem try when xor",
    constants: "true false ok error undefined",
  },
  comments: { line: "%" },
  strings: [{ quote: '"', multiline: true, escape: esc.backslash("hex2", "oct3") }],
  rules: [
    // Module attributes (-module, -export, -define, -record, -spec, -type)
    sigilIdent("-", { atLineStart: true, emit: "kwd" }),
    // Base-N integer literals (16#FF, 2#1010_0101, 36#Z)
    rule(
      p.seq(p.span(cs.digit, { min: 1 }), "#", p.span(cs.alnum.union("_"), { min: 1 })).emit("num"),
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
    sigilIdent("#", { prevNot: cs.digit, emit: "type" }),
    // Quoted atom ('foo-bar')
    string("'", { escape: esc.backslash("hex2", "oct3"), emit: "const" }),
  ],
});
