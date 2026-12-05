import { esc, cs, lispLang, lit, p, rule, sigil, skip, string } from "../dsl/index.ts";

const CLJ_CONT = cs.identCont.union("-?!*+/<>=.'");
const cljDiscardSkip = skip().quote('"', { multiline: true }).lineComment(";");

export default lispLang({
  name: "clojure",
  aliases: ["clj", "cljs", "cljc", "edn"],
  group: "functional",
  extensions: ["clj", "cljs", "cljc", "edn"],
  openers: ["(", "#("],
  words: {
    keywords:
      "def defn defn- defmacro defmulti defmethod defprotocol defrecord deftype defonce ns require import use refer fn let letfn loop recur do if if-let if-not when when-let when-not cond condp case try catch finally throw quote var set! new for doseq dotimes while with-open binding declare",
    constants: "true false nil",
    funcAfter: "defn defn- defmacro defmulti defmethod",
    typeAfter: "defprotocol defrecord deftype",
    cont: CLJ_CONT,
  },
  charPrefix: "\\",
  rules: [
    // Discard reader macro (`#_form`) comments out the next s-expression or atom.
    rule(
      p
        .seq(
          "#_",
          p.span(cs.allWs),
          p.choice(
            p.seq("(", p.balanced("(", ")", { skip: cljDiscardSkip })),
            p.seq("[", p.balanced("[", "]", { skip: cljDiscardSkip })),
            p.seq("{", p.balanced("{", "}", { skip: cljDiscardSkip })),
            p.seq('"', p.repeat(p.choice(p.seq("\\", p.anyUtf8()), p.span(cs.not('"\\'), { min: 1 }))), p.opt('"')),
            p.span(CLJ_CONT.union(":#"), { min: 1 }),
          ),
        )
        .emit("cmnt"),
    ),
    string('"', { prefix: "#", multiline: true, escape: esc.backslash("u4", "oct3") }),
    // Anonymous function parameters (`%`, `%1`, `%&`)
    rule(
      p
        .seq("%", p.opt(p.choice("&", p.span(cs.digit, { min: 1 }))), p.notLook(p.char(CLJ_CONT)))
        .emit("var"),
      { prevNot: CLJ_CONT },
    ),
    // Keywords (:foo, ::bar/baz, :+)
    sigil("::", { start: CLJ_CONT, cont: CLJ_CONT, emit: "const" }),
    sigil(":", { start: CLJ_CONT, cont: CLJ_CONT, prevNot: CLJ_CONT, emit: "const" }),
    // Metadata (^String, ^:private)
    sigil("^", { start: cs.identStart.union(":"), cont: CLJ_CONT.union(":"), emit: "var" }),
    lit(["#{", "#?@", "#?"], "kwd"),
  ],
  punct: ["[", "]", "{", "}", ")", "'", "`", "~@", "~", "@"],
});
