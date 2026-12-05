import { esc, codeLang, cs, interp, p, rule, strSpec } from "../dsl/index.ts";

const VB_NUM_SUFFIX = p.choice(
  p.litFold("ui"),
  p.litFold("ul"),
  p.litFold("us"),
  p.char(cs.of("sSiIlLdDfFrR%&@!#")),
);

export default codeLang({
  name: "vb",
  aliases: ["vbnet", "vba", "vbs"],
  group: "app",
  extensions: ["vb", "vbs", "bas", "cls"],
  words: {
    foldCase: true,
    keywords:
      "addhandler addressof alias and andalso as async await byref byval call case catch class const continue declare default delegate dim directcast do each else elseif end endif enum erase error event exit finally for friend function get gettype getxmlnamespace global gosub goto handles if implements imports in inherits interface is isnot let lib like loop mod module mustinherit mustoverride mybase myclass namespace narrowing new next not notinheritable notoverridable of on operator option optional or orelse out overloads overridable overrides paramarray partial private property protected public raiseevent readonly redim rem removehandler resume return select set shadows shared static step stop structure sub synclock then throw to try trycast typeof using variant wend when while widening with withevents writeonly xor yield",
    types:
      "boolean byte char date decimal double integer long object sbyte short single string uinteger ulong ushort",
    constants: "true false nothing me",
    typeAfter: "class module interface structure enum namespace as",
  },
  comments: { line: "'" },
  strings: [
    strSpec('"').prefix("$").escape(esc.doubled).interp(interp.format()).escLits("{{", "}}"),
    strSpec('"').escape(esc.doubled),
  ],
  rules: [
    // REM line comment (must be a standalone word, not somREM / REM2)
    rule(
      p.seq(p.litFold("rem"), p.spaceOrEof(), p.span(cs.not("\n"))).emit("cmnt"),
      { prevNot: cs.identCont },
    ),
    // Preprocessor directive (#If, #Else, #End If, #Region, #End Region)
    rule(
      p.seq(
        p.seq("#", p.span(cs.ws), p.litFold("End")).emit("kwd"),
        p.span(cs.ws, { min: 1 }),
        p.choice(p.litFold("Region"), p.litFold("ExternalSource")).emit("kwd"),
        p.notLook(p.char(cs.identCont)),
      ),
      { atLineStart: true },
    ),
    rule(
      p.seq("#", p.span(cs.ws), p.char(cs.identStart), p.span(cs.identCont)).emit("kwd"),
      { atLineStart: true },
    ),
    // Date literals (`#1/15/2025#`, `#12:00:00 AM#`)
    rule(p.seq("#", p.span(cs.not("#\n"), { min: 1 }), "#").emit("str")),
    // Hex (&HFFFF_FFFFUI), octal (&O77), and binary (&B1111_0000) literals
    rule(
      p
        .seq(
          "&",
          p.choice(
            p.seq(p.char(cs.of("hH")), p.span(cs.hex.union("_"), { min: 1 })),
            p.seq(p.char(cs.of("oO")), p.span(cs.range("0", "7").union("_"), { min: 1 })),
            p.seq(p.char(cs.of("bB")), p.span(cs.of("01_"), { min: 1 })),
          ),
          p.opt(VB_NUM_SUFFIX),
        )
        .emit("num"),
    ),
  ],
  numberSuffix: VB_NUM_SUFFIX,
});
