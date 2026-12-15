import { codeLang, cs, esc, interp, lit, p, pairedDelimBody, rule, sigilIdent, string, strSpec } from "../dsl/index.ts";

const exEsc = esc.backslash("hex2", "u4", "uBrace");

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
    camelType: true,
  },
  comments: { line: "#" },
  strings: [
    strSpec('"', "'")
      .withTriple()
      .multiline()
      .escape(exEsc)
      .interp(interp.expr("#{")),
  ],
  sigils: { prefixes: "@" },
  rules: (g, ctx) => {
    const sigilPairs: readonly [string, string, string][] = [
      ["Pipe", "|", "|"],
      ["Paren", "(", ")"],
      ["Slash", "/", "/"],
      ["Dbl", '"', '"'],
    ];
    const interpSigilRules = sigilPairs.map(([name, open, close]) => {
      const m = g
        .mode(`exSigil${name}`)
        .defaultKind("str")
        .onNewline(g.stay())
        .rules(
          rule(p.seq(close, p.span(cs.alpha)).emit("str"), { trans: g.pop() }),
          rule(p.seq(p.look("\\"), p.escape(exEsc)).emit("esc")),
          lit("#{", "kwd", { trans: g.push(ctx.interpExpr!) }),
        );
      return rule(
        p.seq("~", p.char(cs.of("scw")), open).emit("str"),
        { trans: g.push(m) },
      );
    });
    return [
      // Elixir codepoint literal (`?a`, `?"`, `?'`, `?\n`, `?\x41`)
      rule(
        p
          .seq(
            "?",
            p.choice(
              p.seq(p.look("\\"), p.escape(exEsc)),
              p.seq(p.notLook(p.char(cs.allWs)), p.anyUtf8()),
            ),
          )
          .emit("num"),
        { prevNot: cs.identCont },
      ),
      // Triple-quoted Elixir sigils (~s"""...""", ~S"""...""", ~r'''...''')
      rule(
        p
          .seq(
            "~",
            p.span(cs.alpha, { min: 1 }),
            p.choice(
              p.seq('"""', p.until('"""', { consumeClose: true })),
              p.seq("'''", p.until("'''", { consumeClose: true })),
            ),
            p.span(cs.alpha),
          )
          .emit("str"),
      ),
      // Interpolated lowercase sigils (~s|...|, ~s(...), ~s/.../, ~s"...") supporting `#{...}`
      ...interpSigilRules,
      // Remaining Elixir sigils (~r/.../, ~S"...", ~W(...)a, ~r<...>i, etc.)
      rule(
        p
          .seq(
            "~",
            p.span(cs.alpha, { min: 1 }),
            pairedDelimBody({ flat: ["/", '"', "'", "|"], singleLineFlat: true }),
            p.span(cs.alpha),
          )
          .emit("str"),
      ),
      // Quoted atoms (`:"user-id"`, `:'user-id'`)
      string('"', { prefix: ":", escape: exEsc, emit: "const" }),
      string("'", { prefix: ":", escape: exEsc, emit: "const" }),
      sigilIdent(":", {
        cont: cs.identCont.union("?!@"),
        prevNot: cs.identCont.union(":"),
        emit: "const",
      }),
    ];
  },
});
