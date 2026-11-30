import { codeLang, cs, lit, p, rule, sigilIdent } from "../dsl/index.ts";

const tclVarRules = [
  // Braced variable (${foo}, ${::ns::bar})
  rule(p.seq("${", p.span(cs.not("}\n")), "}").emit("var")),
  // Variable ($foo, $::ns::bar)
  sigilIdent("$", { cont: cs.identCont.union(":"), emit: "var" }),
] as const;

export default codeLang({
  name: "tcl",
  group: "scripting",
  extensions: ["tcl", "tk"],
  extend: (g) => {
    const tclStr = g.interpString("tclStr", {
      close: '"',
      multiline: true,
      backslashEscapes: true,
      extraRules: tclVarRules,
    });
    return [lit('"', "str", { trans: g.push(tclStr) }), ...tclVarRules];
  },
  words: {
    keywords:
      "after append apply array auto_execok binary break catch cd chan clock close concat continue coroutine dict encoding eof error eval exec exit expr fblocked fconfigure fcopy file fileevent flush for foreach format gets glob global if elseif else incr info interp join lappend lassign lindex linsert list llength lmap load lrange lrepeat lreplace lreverse lsearch lset lsort namespace open package pid proc puts pwd read regexp regsub rename return scan seek set socket source split string subst switch tailcall tell throw time trace try unload unset update uplevel upvar variable vwait while yield",
    constants: "true false yes no on off",
  },
  comments: { line: "#" },
});
