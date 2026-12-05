import { esc, codeLang, cs, p, rule, sigilIdent, strSpec, string } from "../dsl/index.ts";

function erlangSigilDelims() {
  const escHead = p.seq("~", p.opt(p.char(cs.of("bs"))));
  const rawHead = p.seq("~", p.char(cs.of("BS")));
  const anyHead = p.seq("~", p.opt(p.char(cs.of("bBsS"))));
  const escPair = (open: string, close: string) =>
    p.seq(
      escHead,
      open,
      p.repeat(
        p.choice(
          p.seq("\\", p.char(cs.any)),
          p.span(cs.not(close + "\\"), { min: 1 }),
        ),
      ),
      p.opt(close),
    );
  const rawPair = (open: string, close: string) =>
    p.seq(rawHead, open, p.until(close, { consumeClose: true }));
  const delims: readonly [string, string][] = [
    ['"', '"'],
    ["'", "'"],
    ["/", "/"],
    ["|", "|"],
    ["#", "#"],
    ["`", "`"],
    ["(", ")"],
    ["[", "]"],
    ["{", "}"],
    ["<", ">"],
  ];
  return [
    // Triple-quoted sigil (~"""...""", ~B"""...""", ~s"""...""")
    rule(p.seq(anyHead, '"""', p.until('"""', { consumeClose: true })).emit("str")),
    // Verbatim single/paired sigils (~B[...], ~S"...", ~B<...>)
    rule(p.choice(...delims.map(([o, c]) => rawPair(o, c))).emit("str")),
    // Escaped single/paired sigils (~s"...", ~'...', ~/.../, ~{...}, ~(...), ~<...>)
    rule(p.choice(...delims.map(([o, c]) => escPair(o, c))).emit("str")),
  ];
}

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
  strings: [
    strSpec('"').triple().multiline(),
    strSpec('"').multiline().escape(esc.backslash("hex2", "oct3")),
  ],
  rules: [
    // Escript shebang
    rule(p.seq(p.atStart(), "#!", p.span(cs.not("\n"))).emit("cmnt")),
    // Erlang 27 sigils
    ...erlangSigilDelims(),
    // Module attributes (-module, -export, -define, -record, -spec, -type)
    sigilIdent("-", { atLineStart: true, emit: "kwd" }),
    // Base-N integer literals (16#FF, 2#1010_0101, 36#Z)
    rule(
      p.seq(p.span(cs.digit, { min: 1 }), "#", p.span(cs.alnum.union("_"), { min: 1 })).emit("num"),
    ),
    // Character literal ($a, $\n, $\x1B, $\x{1F600}, $\040)
    rule(
      p
        .seq(
          "$",
          p.choice(
            p.seq("\\x{", p.span(cs.hex, { min: 1 }), "}"),
            p.seq(p.look("\\"), p.escape(esc.backslash("hex2", "oct3"))),
            p.char(cs.nonSpace),
          ),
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
