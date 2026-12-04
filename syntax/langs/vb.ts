import { esc, codeLang, cs, p, rule } from "../dsl/index.ts";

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
  strings: [{ quote: '"', escape: esc.doubled }],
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
    // Hex (&HFF) and octal (&O77) literals
    rule(p.seq("&", p.char(cs.of("hHoO")), p.span(cs.hex, { min: 1 })).emit("num")),
  ],
});
