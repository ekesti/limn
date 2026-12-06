import {
  cs,
  defineLang,
  esc,
  heredoc,
  ident,
  identRule,
  lineComment,
  lit,
  number,
  p,
  rule,
  sigilIdent,
  STRICT_NUM,
  string,
  words,
} from "../dsl/index.ts";

const VIM_HARD_KWDS = [
  "vim9script",
  "function",
  "endfunction",
  "endf",
  "fun",
  "func",
  "def",
  "enddef",
  "class",
  "endclass",
  "interface",
  "endinterface",
  "enum",
  "endenum",
  "export",
  "import",
  "from",
  "as",
  "abstract",
  "static",
  "final",
  "public",
  "const",
  "var",
  "let",
  "unlet",
  "if",
  "elseif",
  "else",
  "endif",
  "for",
  "in",
  "endfor",
  "while",
  "endwhile",
  "break",
  "continue",
  "try",
  "catch",
  "finally",
  "endtry",
  "throw",
  "return",
  "finish",
  "call",
  "execute",
  "exe",
  "echo",
  "echom",
  "echomsg",
  "echoerr",
  "echohl",
  "normal",
  "norm",
  "silent",
  "unsilent",
  "set",
  "setlocal",
  "setl",
  "setglobal",
  "setg",
  "setfiletype",
  "setf",
  "filetype",
  "syntax",
  "syn",
  "highlight",
  "hi",
  "autocmd",
  "au",
  "augroup",
  "aug",
  "command",
  "com",
  "delcommand",
  "delfunction",
  "map",
  "nmap",
  "vmap",
  "smap",
  "xmap",
  "imap",
  "lmap",
  "cmap",
  "tmap",
  "omap",
  "noremap",
  "nnoremap",
  "vnoremap",
  "snoremap",
  "xnoremap",
  "inoremap",
  "lnoremap",
  "cnoremap",
  "tnoremap",
  "onoremap",
  "unmap",
  "nunmap",
  "vunmap",
  "iunmap",
  "cunmap",
  "tunmap",
  "source",
  "so",
  "runtime",
  "packadd",
  "colorscheme",
  "colo",
  "Plug",
  "is",
  "isnot",
  "new",
  "extends",
  "implements",
  "abort",
  "closure",
];

const vimHardTable = words({ kwd: VIM_HARD_KWDS });

const vimTable = vimHardTable.add({
  type: "any bool number float string blob list dict job channel void tuple object",
  const: "true false null none this super",
});

const vimKeycodes = words({
  foldCase: true,
  const: [
    "cr",
    "return",
    "enter",
    "esc",
    "tab",
    "space",
    "bs",
    "backspace",
    "del",
    "delete",
    "insert",
    "ins",
    "home",
    "end",
    "pageup",
    "pagedown",
    "up",
    "down",
    "left",
    "right",
    "bar",
    "bslash",
    "nl",
    "nop",
    "lt",
    "leader",
    "localleader",
    "silent",
    "buffer",
    "expr",
    "nowait",
    "script",
    "unique",
    "special",
    "cmd",
    "sid",
    "snr",
    "plug",
    "f1",
    "f2",
    "f3",
    "f4",
    "f5",
    "f6",
    "f7",
    "f8",
    "f9",
    "f10",
    "f11",
    "f12",
    "kenter",
    "kplus",
    "kminus",
    "kmultiply",
    "kdivide",
    "kpoint",
    "k0",
    "k1",
    "k2",
    "k3",
    "k4",
    "k5",
    "k6",
    "k7",
    "k8",
    "k9",
    "leftmouse",
    "rightmouse",
    "middlemouse",
    "scrollwheelup",
    "scrollwheeldown",
  ],
});

const vimAugroupEnd = words({ foldCase: true, kwd: "end" });
const vimVConsts = words({ const: "true false null none" });

const VIM_SCOPE = cs.of("gslbwtav");
const VIM_OPT_SCOPE = cs.of("lg");
const VIM_REG = cs.alnum.union('+*"/_%#:.-=');
const VIM_KEY_MOD = cs.of("CMASDcmasd");
const VIM_KEY_BODY = cs.not(cs.allWs, "<>");
const VIM_SET_VAL_STOP = cs.allWs.union("|");

const vimAutoloadTail = p.repeat(p.seq("#", p.char(cs.identStart), p.span(cs.identCont)));
const vimHeredocDelim = p.seq(p.char(cs.identStart), p.span(cs.identCont, { max: 31 }));

const vimDblStrPat = p.seq(
  p.lit('"').emit("str"),
  p.repeat(
    p.choice(
      p.seq("\\<", p.span(VIM_KEY_BODY, { min: 1, max: 24 }), ">").emit("esc"),
      p.seq(p.look("\\"), p.escape(esc.backslash("hex2", "u4", "u8", "oct3")).emit("esc")),
      p.span(cs.not('"\\\n'), { min: 1 }).emit("str"),
      p.lit("\\").emit("str"),
    ),
  ),
  p.lit('"').emit("str"),
);

const vimDotCloseLine = (stripWs: boolean) =>
  p.seq(...(stripWs ? [p.span(cs.ws)] : []), ".", p.span(cs.ws), p.atEol());

const vimDotHeredoc = (stripWs: boolean, lang: string) =>
  p.seq(
    p.lit("<<").emit("oper"),
    p.span(cs.ws),
    ...(stripWs ? [p.lit("trim").emit("kwd"), p.span(cs.ws)] : []),
    p.opt("\r"),
    "\n",
    p
      .repeat(
        p.seq(
          p.notLook(p.atLimit()),
          p.notLook(vimDotCloseLine(stripWs)),
          p.span(cs.not("\n")),
          p.opt("\n"),
        ),
      )
      .embed(lang),
    p.opt(vimDotCloseLine(stripWs).emit("kwd")),
  );

const vimEmbedHeredoc = (cmd: string | readonly string[], lang: string) =>
  rule(
    p.seq(
      p.opt(p.lit(":").emit("punct")),
      (typeof cmd === "string" ? p.lit(cmd) : p.choice(...cmd)).emit("kwd"),
      p.span(cs.ws, { min: 1 }),
      p.choice(
        heredoc("<<")
          .space(p.seq(p.span(cs.ws), p.lit("trim").emit("kwd"), p.span(cs.ws, { min: 1 })))
          .delim((cap) => cap(vimHeredocDelim))
          .restOfLine(p.span(cs.ws))
          .strip("ws")
          .bodyEmbed(lang),
        vimDotHeredoc(true, lang),
        heredoc("<<")
          .delim((cap) => cap(vimHeredocDelim))
          .restOfLine(p.span(cs.ws))
          .bodyEmbed(lang),
        vimDotHeredoc(false, lang),
      ),
    ),
    { atLineStart: true },
  );

export default defineLang(
  {
    name: "vim",
    aliases: ["viml", "vimscript", "vimrc"],
    group: "scripting",
    filenames: [".vimrc", "_vimrc", "vimrc", ".gvimrc"],
    extensions: ["vim"],
  },
  (g) => {
    const root = g.mode("root");
    const setLine = g.mode("setLine");
    const setVal = g.mode("setVal");
    const typeExpect = g.expectIdent("typeExpect", { fallback: "type" });
    const augroupExpect = g.expectIdent("augroupExpect", {
      table: vimAugroupEnd,
      fallback: "section",
    });

    root
      .skipSpaces()
      .onNewline(g.to(root))
      .rules(
        // Legacy Vim `"` comment at line start (after optional indent)
        lineComment('"', { atLineStart: true }),
        // Vim9 `#` line comment at line start or after whitespace (guard `#{` dict literal)
        rule(p.seq("#", p.notLook("{"), p.span(cs.not("\n"))).emit("cmnt"), { atLineStart: true }),
        rule(p.seq("#", p.notLook("{"), p.span(cs.not("\n"))).emit("cmnt"), { prevIn: cs.ws }),

        // Embedded language heredocs (`lua << EOF`, `python3 << EOF`, `ruby << EOF`, `perl << EOF`)
        vimEmbedHeredoc("lua", "lua"),
        vimEmbedHeredoc(["python3", "python", "py3", "py"], "py"),
        vimEmbedHeredoc("ruby", "rb"),
        vimEmbedHeredoc("perl", "perl"),

        // Vim list heredoc: `=<< trim END` (strips indent) vs `=<< END` (col-0 exact match)
        heredoc("=<<")
          .space(
            p.seq(
              p.span(cs.ws),
              p.opt(p.seq(p.lit("eval").emit("kwd"), p.span(cs.ws, { min: 1 }))),
              p.lit("trim").emit("kwd"),
              p.span(cs.ws, { min: 1 }),
              p.opt(p.seq(p.lit("eval").emit("kwd"), p.span(cs.ws, { min: 1 }))),
            ),
          )
          .delim((cap) => cap(vimHeredocDelim))
          .restOfLine(p.span(cs.ws))
          .strip("ws")
          .toRule(),
        heredoc("=<<")
          .space(
            p.seq(
              p.span(cs.ws),
              p.opt(p.seq(p.lit("eval").emit("kwd"), p.span(cs.ws, { min: 1 }))),
            ),
          )
          .delim((cap) => cap(vimHeredocDelim))
          .restOfLine(p.span(cs.ws))
          .toRule(),

        // Registers (`@a`, `@+`, `@"`, `@/`, `@_`, `@0`) — before `"` string/comment rules!
        rule(p.seq("@", p.char(VIM_REG)).emit("var"), { prevNot: cs.identCont }),

        // Single-quoted literal strings with `''` doubled-quote escape
        string("'", { escape: esc.doubled }),

        // Double-quoted strings (complete single-line `"..."`) vs trailing `"` comment fallback
        rule(vimDblStrPat),
        lineComment('"'),

        // Command separator `|` followed by `"` comment (guard `||`)
        lit("||", "oper"),
        rule(
          p.seq(
            p.lit("|").emit("punct"),
            p.span(cs.ws),
            p.seq('"', p.span(cs.not("\n"))).emit("cmnt"),
          ),
        ),

        // Keycodes: `<Plug>(...)`, `<C-w>`/`<M-x>`/`<S-Tab>`/`<C-\>`, and named `<CR>`/`<Leader>`/`<Silent>`
        rule(
          p
            .seq(
              "<",
              p.litFold("plug"),
              ">",
              p.opt(p.seq("(", p.span(cs.not(")\n")), ")")),
            )
            .emit("const"),
        ),
        rule(
          p
            .seq(
              "<",
              p.repeat(p.seq(p.char(VIM_KEY_MOD), "-"), 1),
              p.span(VIM_KEY_BODY, { min: 1, max: 16 }),
              ">",
            )
            .emit("const"),
        ),
        rule(
          p.classifySpan(
            (key) => p.seq("<", key(p.span(cs.alnum, { min: 1 })), ">"),
            vimKeycodes,
            "plain",
            { requireHit: true },
          ),
        ),

        // Options (`&tabstop`, `&l:filetype`, `&g:statusline`)
        rule(
          p
            .seq(
              "&",
              p.opt(p.seq(p.char(VIM_OPT_SCOPE), ":")),
              p.char(cs.identStart),
              p.span(cs.identCont),
            )
            .emit("prop"),
          { prevNot: cs.identCont },
        ),

        // Environment variables (`$HOME`, `$VIMRUNTIME`)
        sigilIdent("$", { emit: "var" }),

        // Builtin Vim boolean/null constants (`v:true`, `v:false`, `v:null`, `v:none`)
        rule(
          p.classifySpan(
            (key) => p.seq("v:", key(p.span(cs.alpha, { min: 1 })), p.notLook(p.char(cs.identCont))),
            vimVConsts,
            "plain",
            { requireHit: true },
          ),
          { prevNot: cs.identCont },
        ),

        // Scoped function calls & variables (`s:helper()`, `g:mapleader`, `a:000`, `b:did_ftplugin`)
        rule(
          p.seq(
            p.seq(p.char(VIM_SCOPE), ":").emit("var"),
            p.seq(p.char(cs.identStart), p.span(cs.identCont), vimAutoloadTail).emit("func"),
            p.look("("),
          ),
          { prevNot: cs.identCont },
        ),
        rule(
          p
            .seq(
              p.char(VIM_SCOPE),
              ":",
              p.char(cs.identCont),
              p.span(cs.identCont),
              vimAutoloadTail,
            )
            .emit("var"),
          { prevNot: cs.identCont },
        ),

        // Autoload function calls & variables (`plug#begin()`, `fzf#vim#files()`)
        rule(
          p.seq(
            p
              .seq(
                p.char(cs.identStart),
                p.span(cs.identCont),
                p.repeat(p.seq("#", p.char(cs.identStart), p.span(cs.identCont)), 1),
              )
              .emit("func"),
            p.look("("),
          ),
          { prevNot: cs.identCont },
        ),

        // Numbers (decimal, float, hex, binary, octal)
        number(),

        // Vim comparison operators with optional `#` / `?` case-sensitivity suffix
        rule(
          p
            .seq(
              p.choice("==", "!=", "=~", "!~", "<=", ">=", "<", ">"),
              p.opt(p.char(cs.of("#?"))),
            )
            .emit("oper"),
        ),
        lit(
          [
            "&&",
            "+=",
            "-=",
            "*=",
            "/=",
            "%=",
            "..=",
            ".=",
            "->",
            "=>",
            "..",
            "??",
            "+",
            "-",
            "*",
            "/",
            "%",
            "!",
            "=",
            "?",
            "&",
          ],
          "oper",
        ),
        lit(["#{", "{", "}", "(", ")", "[", "]", ",", ";", ":", "|", "."], "punct"),

        // Identifiers, keywords, Vim9 types, and function calls
        identRule({ table: vimTable, callParen: true })
          .onTableHit("(", "func", { skipTable: vimHardTable, noSpace: true })
          .onWords(["set", "setlocal", "setl", "setglobal", "setg"], g.to(setLine))
          .onWords(["class", "interface", "enum"], g.push(typeExpect))
          .onWords(["augroup", "aug"], g.push(augroupExpect))
          .toRule(),
      );

    setLine
      .skipSpaces()
      .onNewline(g.to(root))
      .rules(
        lineComment('"', { prevIn: cs.ws }),
        rule(p.seq("#", p.notLook("{"), p.span(cs.not("\n"))).emit("cmnt"), { prevIn: cs.ws }),
        lit("|", "punct", { trans: g.to(root) }),
        lit(["+=", "-=", "^=", "=", ":"], "oper", { trans: g.to(setVal) }),
        lit(["!", "?", "&"], "oper"),
        ident({ fallback: "prop" }),
      );

    setVal
      .onNewline(g.to(root))
      .rules(
        rule(p.span(cs.ws, { min: 1 }), { trans: g.to(setLine) }),
        lit("|", "punct", { trans: g.to(root) }),
        rule(p.seq("\\", p.notLook(p.char(cs.nl)), p.anyUtf8()).emit("esc")),
        rule(
          p.seq(STRICT_NUM, p.look(p.choice(p.atLimit(), p.char(VIM_SET_VAL_STOP)))).emit("num"),
        ),
        rule(p.span(VIM_SET_VAL_STOP.union("\\").invert(), { min: 1 }).emit("str")),
      );
  },
);
