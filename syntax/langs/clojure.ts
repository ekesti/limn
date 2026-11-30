import {
  cs,
  defineLang,
  ident,
  lineComment,
  lit,
  number,
  p,
  rule,
  sigilIdent,
  string,
  words,
} from "../dsl/index.ts";

const CLJ_CONT = cs.identCont.union("-?!*+/<>=.");

const cljTable = words({
  kwd: "def defn defn- defmacro defmulti defmethod defprotocol defrecord deftype defonce ns require import use refer fn let letfn loop recur do if if-let if-not when when-let when-not cond condp case try catch finally throw quote var set! new for doseq dotimes while with-open binding declare",
  const: "true false nil",
});

export default defineLang(
  {
    name: "clojure",
    aliases: ["clj", "cljs", "cljc", "edn"],
    group: "scripting",
    extensions: ["clj", "cljs", "cljc", "edn"],
  },
  (g) => {
    const root = g.mode("root");
    const afterOpen = g.mode("afterOpen");

    const shared = [
      lineComment(";"),
      string('"', { prefix: "#", multiline: true, escape: "backslash" }),
      string('"', { multiline: true, escape: "backslash" }),
      // Character literal (\a, \newline, \space, \u0041)
      rule(
        p.seq("\\", p.choice(p.span(cs.identCont, { min: 1 }), p.anyUtf8())).emit("str"),
      ),
      // Keywords (:foo, ::bar/baz)
      sigilIdent("::", { cont: CLJ_CONT, emit: "const" }),
      sigilIdent(":", { cont: CLJ_CONT, prevNot: CLJ_CONT, emit: "const" }),
      // Metadata (^String, ^:private)
      sigilIdent("^", { cont: CLJ_CONT, emit: "var" }),
      number(),
      lit(["#_", "#{", "#(", "#?@", "#?"], "kwd"),
      lit(["[", "]", "{", "}", ")", "'", "`", "~@", "~", "@"], "punct"),
    ];

    root.skipSpaces().rules(
      lit("(", "punct", { trans: g.push(afterOpen) }),
      ...shared,
      ident({ cont: CLJ_CONT, table: cljTable, fallback: "plain" }),
    );

    afterOpen
      .skipSpaces()
      .onDefault(g.popReconsume())
      .rules(
        lit("(", "punct", { trans: g.push(afterOpen) }),
        lit(")", "punct", { trans: g.pop() }),
        ident({
          start: cs.identStart.union("+-*/<>=!?"),
          cont: CLJ_CONT,
          table: cljTable,
          fallback: "func",
          trans: g.pop(),
        }),
      );
  },
);
