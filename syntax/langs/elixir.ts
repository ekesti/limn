import { codeLang, cs, p, rule, sigilIdent } from "../dsl/index.ts";

export default codeLang({
  name: "elixir",
  aliases: ["ex", "exs"],
  group: "scripting",
  extensions: ["ex", "exs"],
  words: {
    keywords:
      "after alias and bc case catch cond def defdelegate defexception defguard defguardp defimpl defmacro defmacrop defmodule defoverridable defp defprotocol defstruct do else end fn for if import in not or quote raise receive require rescue super throw try unless unquote unquote_splicing use when with",
    constants:
      "true false nil __MODULE__ __DIR__ __ENV__ __CALLER__ __STACKTRACE__",
    cont: cs.identCont.union("?!"),
    typeAfter: "defmodule defprotocol defimpl defstruct alias",
  },
  comments: { line: "#" },
  strings: [
    { quote: '"', triple: true, multiline: true, escape: "backslash", interp: "hashBrace" },
    { quote: "'", triple: true, multiline: true, escape: "backslash", interp: "hashBrace" },
    { quote: '"', multiline: true, escape: "backslash", interp: "hashBrace" },
    { quote: "'", multiline: true, escape: "backslash", interp: "hashBrace" },
  ],
  interpExpr: "hashBrace",
  sigils: { prefixes: "@" },
  extraRules: [
    // Elixir sigils (~r/.../, ~s"...", ~w(...)a, ~S"...")
    rule(
      p
        .seq(
          "~",
          p.char(cs.alpha),
          p.choice(
            p.seq("/", p.repeat(p.choice(p.seq("\\", p.anyUtf8()), p.char(cs.not("/\n")))), "/"),
            p.seq('"', p.repeat(p.choice(p.seq("\\", p.anyUtf8()), p.char(cs.not('"\n')))), '"'),
            p.seq("(", p.balanced("(", ")", { quotes: false })),
            p.seq("[", p.balanced("[", "]", { quotes: false })),
            p.seq("{", p.balanced("{", "}", { quotes: false })),
          ),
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
