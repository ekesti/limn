import {
  blockComment,
  cs,
  defineLang,
  identRule,
  lineComment,
  lit,
  number,
  p,
  rule,
  words,
} from "../dsl/index.ts";

const ahkWords = words({
  foldCase: true,
  kwd: "and as break byref case catch class contains continue default else extends finally for global goto if in is local loop new not or return static super switch this throw try until while",
  const: "true false unset",
});

const AHK_KEY_CHAR = cs.not(cs.allWs, ":\"'{}()");
const AHK_MOD_CHAR = cs.of("^!+#<>*~$");

const ahkHotstringPat = p.seq(
  ":",
  p.span(cs.alnum.union("*?BCKOPRSEXZ-"), { max: 16 }),
  ":",
  p.span(cs.not(":\r\n"), { min: 1, max: 64 }),
  "::",
);

const ahkHotkeyPat = p.choice(
  p.seq(
    p.span(AHK_MOD_CHAR, { max: 8 }),
    p.span(AHK_KEY_CHAR, { min: 1, max: 32 }),
    p.opt(
      p.seq(
        p.span(cs.ws, { min: 1 }),
        p.choice(
          p.seq("&", p.span(cs.ws, { min: 1 }), p.span(AHK_KEY_CHAR, { min: 1, max: 32 })),
          p.litFold("up"),
        ),
      ),
    ),
    "::",
  ),
  p.seq(p.span(AHK_MOD_CHAR, { min: 1, max: 8 }), "::"),
);

const ahkBacktickEsc = rule(p.seq("`", p.char(cs.not("\r\n"))).emit("esc"));

export default defineLang(
  {
    name: "ahk",
    aliases: ["autohotkey", "ahk1", "ahk2"],
    group: "scripting",
    extensions: ["ahk", "ah2"],
  },
  (g) => {
    const root = g.mode("root");
    const afterDot = g.afterDot({ skipSpaces: false });
    const typeExpect = g.expectIdent("typeExpect", { fallback: "type" });

    const ahkDblStr = g
      .mode("ahkDblStr")
      .defaultKind("str")
      .onNewline(g.pop())
      .rules(lit('""', "esc"), lit('"', "str", { trans: g.pop() }), ahkBacktickEsc);

    const ahkSglStr = g
      .mode("ahkSglStr")
      .defaultKind("str")
      .onNewline(g.pop())
      .rules(lit("'", "str", { trans: g.pop() }), ahkBacktickEsc);

    root.skipSpaces().rules(
      blockComment("/*", "*/"),
      lineComment(";", { atLineStart: true }),
      lineComment(";", { prevIn: cs.ws }),
      // Hotstrings (`::btw::`, `:*:addr::`) and hotkeys (`^!s::`, `+#Space::`, `CapsLock & j::`)
      rule(ahkHotstringPat.emit("section"), { atLineStart: true }),
      rule(ahkHotkeyPat.emit("section"), { atLineStart: true }),
      // Directives (`#Requires`, `#SingleInstance`, `#HotIf`, `#IfWinActive`, `#Include`, etc.)
      rule(
        p.seq("#", p.char(cs.alpha), p.span(cs.alnum), p.notLook("::")).emit("kwd"),
        { atLineStart: true },
      ),
      lit('"', "str", { trans: g.push(ahkDblStr) }),
      lit("'", "str", { trans: g.push(ahkSglStr) }),
      // Dereferenced variables (`%var%`)
      rule(p.seq("%", p.char(cs.identStart), p.span(cs.identCont), "%").emit("var")),
      // Built-in `A_*` variables (`A_ScriptDir`, `A_Clipboard`, `A_TickCount`)
      rule(p.seq(p.litFold("A_"), p.span(cs.identCont, { min: 1 })).emit("var"), {
        prevNot: cs.identCont,
      }),
      number({ dotLeading: true }),
      number(),
      identRule({ table: ahkWords, callParen: true, fallback: "var" })
        .onWords(["class", "extends"], g.push(typeExpect))
        .toRule(),
      lit(
        [
          ">>>=",
          ">>>",
          "===",
          "!==",
          "//=",
          "<<=",
          ">>=",
          "&&",
          "||",
          ":=",
          "+=",
          "-=",
          "*=",
          "/=",
          ".=",
          "|=",
          "&=",
          "^=",
          "**",
          "//",
          "==",
          "!=",
          "<=",
          ">=",
          "=>",
          "++",
          "--",
          "<<",
          ">>",
          "??",
          "~=",
        ],
        "oper",
      ),
      lit(".", "punct", { trans: g.push(afterDot) }),
      lit(["+", "-", "*", "/", "%", "&", "|", "^", "~", "!", "=", "<", ">", "?"], "oper"),
      lit(["{", "}", "(", ")", "[", "]", ",", ":"], "punct"),
    );
  },
);
