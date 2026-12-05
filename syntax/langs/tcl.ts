import { esc, codeLang, cs, lineComment, lit, p, rule, sigil } from "../dsl/index.ts";

const tclVarRules = [
  // Braced variable (${foo}, ${::ns::bar})
  rule(p.seq("${", p.span(cs.not("}\n")), "}").emit("var")),
  // Variable ($foo, $::ns::bar)
  sigil("$", { start: cs.identStart.union(":"), cont: cs.identCont.union(":"), emit: "var" }),
] as const;

export default codeLang({
  name: "tcl",
  group: "scripting",
  extensions: ["tcl", "tk"],
  afterDot: false,
  rules: (g, ctx) => {
    const cmdSub = g.delimPair({
      name: "cmdSub",
      nestedName: "cmdSubNested",
      open: "[",
      close: "]",
    });
    ctx.inheritRoot(cmdSub.outer, { beforePunct: cmdSub.outerPrefix });
    ctx.inheritRoot(cmdSub.nested, { beforePunct: cmdSub.nestedPrefix });

    return [
      // In Tcl, `#` only starts a comment at command position (line start or after `;`, `[`).
      lineComment("#", { atLineStart: true }),
      rule(
        p.seq(
          p.char(cs.of(";[")).emit("punct"),
          p.span(cs.ws),
          p.seq("#", p.span(cs.not("\n"))).emit("cmnt"),
        ),
      ),
      ...tclVarRules,
    ];
  },
  words: {
    keywords:
      "after append apply array auto_execok binary break catch cd chan clock close concat continue coroutine dict encoding eof error eval exec exit expr fblocked fconfigure fcopy file fileevent flush for foreach format gets glob global if elseif else incr info interp join lappend lassign lindex linsert list llength lmap load lrange lrepeat lreplace lreverse lsearch lset lsort namespace open package pid proc puts pwd read regexp regsub rename return scan seek set socket source split string subst switch tailcall tell throw time trace try unload unset update uplevel upvar variable vwait while yield",
    constants: "true false yes no on off",
    funcAfter: "proc",
  },
  strings: [
    {
      quote: '"',
      multiline: true,
      escape: esc.backslash("hex2", "u4", "u8", "oct3"),
      extraRules: (g) => [
        ...tclVarRules,
        lit("[", "punct", { trans: g.push("cmdSub") }),
      ],
    },
  ],
});
