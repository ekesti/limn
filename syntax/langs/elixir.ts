import { codeLang, cs, esc, interp, p, pairedDelimBody, rule, sigilIdent } from "../dsl/index.ts";

export default codeLang({
  name: "elixir",
  aliases: ["ex", "exs"],
  group: "functional",
  extensions: ["ex", "exs"],
  words: {
    keywords:
      "after alias and bc case catch cond def defdelegate defexception defguard defguardp defimpl defmacro defmacrop defmodule defoverridable defp defprotocol defstruct do else end fn for if import in not or quote raise receive require rescue super throw try unless unquote unquote_splicing use when with",
    constants:
      "true false nil __MODULE__ __DIR__ __ENV__ __CALLER__ __STACKTRACE__",
    cont: cs.identCont.union("?!"),
    typeAfter: "defmodule defprotocol defimpl defstruct alias",
    funcAfter: "def defp defmacro defmacrop defguard defguardp",
  },
  comments: { line: "#" },
  strings: [
    { quote: '"', triple: true, multiline: true, escape: esc.backslash("hex2", "u4", "uBrace"), interp: interp.expr("#{") },
    { quote: "'", triple: true, multiline: true, escape: esc.backslash("hex2", "u4", "uBrace"), interp: interp.expr("#{") },
    { quote: '"', multiline: true, escape: esc.backslash("hex2", "u4", "uBrace"), interp: interp.expr("#{") },
    { quote: "'", multiline: true, escape: esc.backslash("hex2", "u4", "uBrace"), interp: interp.expr("#{") },
  ],
  sigils: { prefixes: "@" },
  rules: [
    // Elixir codepoint literal (`?a`, `?"`, `?'`, `?\n`, `?\x41`)
    rule(
      p
        .seq(
          "?",
          p.choice(
            p.seq(p.look("\\"), p.escape(esc.backslash("hex2", "u4", "uBrace"))),
            p.seq(p.notLook(p.char(cs.of(" \t\r\n"))), p.anyUtf8()),
          ),
        )
        .emit("num"),
      { prevNot: cs.identCont },
    ),
    // Elixir sigils (~r/.../, ~s"...", ~w(...)a, ~r<...>i, ~s|...|)
    rule(
      p
        .seq(
          "~",
          p.char(cs.alpha),
          pairedDelimBody({ flat: ["/", '"', "'", "|"], singleLineFlat: true }),
          p.span(cs.alpha),
        )
        .emit("str"),
    ),
    sigilIdent(":", {
      cont: cs.identCont.union("?!@"),
      prevNot: cs.identCont.union(":"),
      emit: "const",
    }),
  ],
});
