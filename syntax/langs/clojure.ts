import { esc, cs, lispLang, lit, sigilIdent, string } from "../dsl/index.ts";

const CLJ_CONT = cs.identCont.union("-?!*+/<>=.");

export default lispLang({
  name: "clojure",
  aliases: ["clj", "cljs", "cljc", "edn"],
  group: "functional",
  extensions: ["clj", "cljs", "cljc", "edn"],
  words: {
    keywords:
      "def defn defn- defmacro defmulti defmethod defprotocol defrecord deftype defonce ns require import use refer fn let letfn loop recur do if if-let if-not when when-let when-not cond condp case try catch finally throw quote var set! new for doseq dotimes while with-open binding declare",
    constants: "true false nil",
    cont: CLJ_CONT,
  },
  charPrefix: "\\",
  rules: [
    string('"', { prefix: "#", multiline: true, escape: esc.backslash("u4", "oct3") }),
    // Keywords (:foo, ::bar/baz)
    sigilIdent("::", { cont: CLJ_CONT, emit: "const" }),
    sigilIdent(":", { cont: CLJ_CONT, prevNot: CLJ_CONT, emit: "const" }),
    // Metadata (^String, ^:private)
    sigilIdent("^", { cont: CLJ_CONT, emit: "var" }),
    lit(["#_", "#{", "#(", "#?@", "#?"], "kwd"),
  ],
  punct: ["[", "]", "{", "}", ")", "'", "`", "~@", "~", "@"],
});
