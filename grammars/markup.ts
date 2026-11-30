import {
  CCBit,
  commentBlock,
  commentEol,
  type LangSpec,
  lit,
  type ModeDef,
  numberRule,
  patRule,
  quoted,
  type RuleDef,
  type TokenKey,
  tr,
  type TransSpec,
  word,
} from "../compiler/ir.ts";
import { pat, type PatNode, WS_BYTES } from "../compiler/pat.ts";
import {
  bareword,
  hyphenWord,
  prefixed,
  prefixAlpha,
  prefixHyphen,
  spanToEol,
  stylesheetLang,
} from "../compiler/wrappers.ts";

const HYPHEN_IDENT_CONT = CCBit.IdentCont | CCBit.Hyphen;
const ASCII_UPPER = "ABCDEFGHIJKLMNOPQRSTUVWXYZ";
const ASCII_LOWER = "abcdefghijklmnopqrstuvwxyz";
const MARKUP_NAME_START = ASCII_UPPER + ASCII_LOWER + "_";
const ATTR_STOP = " \t\n\r=>/{";
const DIRECTIVE_PREFIXES = [
  "v-",
  "on:",
  "bind:",
  "use:",
  "class:",
  "client:",
  "set:",
  "is:",
];

const simpleFloatPat: PatNode = pat.token(
  pat.seq(
    pat.span(CCBit.Digit, undefined, 1),
    pat.opt(pat.seq(pat.lit("."), pat.span(CCBit.Digit, undefined, 1))),
  ),
  "num",
);

const mermaidShared = [
  commentEol(["%%"], { emitTodo: true }),
  lit(
    [
      "-.->",
      "<-->",
      "-->>",
      "o--o",
      "x--x",
      "-->",
      "==>",
      "---",
      "->>",
      "--x",
      "-x",
      "--o",
      "-o",
      ":::",
      "->",
    ],
    "oper",
  ),
  quoted('"', { escapes: true, emit: "str" }),
  quoted("'", { escapes: true, emit: "str" }),
  patRule(
    { firstBytes: "|" },
    pat.token(
      pat.seq(
        pat.lit("|"),
        pat.choice(pat.seq(pat.spanNot("|\n"), pat.lit("|")), pat.spanNot("\n", 1)),
      ),
      "str",
    ),
  ),
  lit(["{", "(", "["], "punct", tr.push("label")),
  lit(["}", ")", "]"], "punct", tr.pop("root")),
  lit([".", ",", ";", ":"], "punct"),
  lit(["=", "+", "-", "*", "/", "<", ">"], "oper"),
  numberRule(),
] as const;

const texMathShared = [
  commentEol(["%"], { emitTodo: true }),
  prefixAlpha("\\", { emit: "func" }),
  prefixed("\\", 0, 0, { nextRune: true, emit: "esc" }),
  patRule({ firstCC: CCBit.Digit }, simpleFloatPat),
  lit(["{", "}", "[", "]", "(", ")"], "punct"),
  lit(["^", "_", "+", "-", "=", "<", ">", "*", "/", "&", "|", "!"], "oper"),
] as const;

const typstKwds = [
  "let",
  "set",
  "show",
  "import",
  "include",
  "if",
  "else",
  "for",
  "in",
  "while",
  "break",
  "continue",
  "return",
  "and",
  "or",
  "not",
  "as",
  "context",
] as const;
const typstConsts = ["true", "false", "none", "auto"] as const;

const typstShared = [
  spanToEol("=", "section", {
    atLineStart: true,
    repeatPrefix: true,
    requireSpaceAfter: true,
  }),
  commentEol(["//"], { emitTodo: true }),
  commentBlock("/*", "*/", { emitTodo: true, nested: true }),
  quoted("`", { triple: true, multiline: true, raw: true, emit: "str" }),
  quoted("`", { multiline: true, raw: true, emit: "str" }),
  quoted('"', { multiline: true, escapes: true, emit: "str" }),
  lit(["$"], "kwd", tr.push("math")),
  prefixHyphen("@", { emit: "var" }),
  patRule(
    { firstBytes: "#" },
    pat.token(
      pat.seq(
        pat.lit("#"),
        pat.choice(...typstKwds.map((k) => pat.lit(k))),
        pat.notLook(pat.cls(HYPHEN_IDENT_CONT)),
      ),
      "kwd",
    ),
    { trans: tr.resetIfEmpty("stmtCode") },
  ),
  patRule(
    { firstBytes: "#" },
    pat.token(
      pat.seq(
        pat.lit("#"),
        pat.choice(...typstConsts.map((k) => pat.lit(k))),
        pat.notLook(pat.cls(HYPHEN_IDENT_CONT)),
      ),
      "const",
    ),
  ),
  prefixHyphen("#", {
    emit: "func",
    table: 0,
    trans: tr.push("afterHash"),
  }),
  lit(["#"], "kwd", tr.push("afterHash")),
] as const;

const typstCodeShared = [
  ...typstShared,
  lit(["(", "{"], "punct", tr.push("code")),
  lit(["["], "punct", tr.push("markupArg")),
  lit([")", "}", "]"], "punct", tr.pop("markup")),
  hyphenWord({
    prevNot: HYPHEN_IDENT_CONT,
    table: 0,
    callParenSpaces: true,
  }),
  patRule(
    { firstCC: CCBit.Digit },
    pat.token(
      pat.seq(
        pat.stdNum(),
        pat.opt(
          pat.choice(
            ...["pt", "mm", "cm", "in", "em", "fr", "deg", "rad", "%"].map((u) => pat.lit(u)),
          ),
        ),
      ),
      "num",
    ),
    { prevNot: HYPHEN_IDENT_CONT },
  ),
  lit([".", ",", ":"], "punct"),
  lit(["+", "-", "*", "/", "=", "<", ">", "!", "&", "|"], "oper"),
] as const;

export const MARKUP_LANGS: readonly LangSpec[] = [
  {
    name: "mermaid",
    aliases: ["mmd"],
    group: "markup",
    extensions: ["mermaid", "mmd"],
    tables: [
      {
        groups: [
          [
            "section",
            "graph flowchart sequenceDiagram classDiagram stateDiagram stateDiagram-v2 erDiagram gantt pie gitGraph journey mindmap timeline quadrantChart xychart-beta block-beta sankey-beta C4Context C4Container C4Component",
          ],
        ],
      },
      {
        groups: [
          [
            "kwd",
            "subgraph end direction participant actor activate deactivate note loop alt else opt par and critical break rect state class style classDef linkStyle click title section dateFormat axisFormat accTitle accDescr TB TD BT RL LR over left right of as",
          ],
        ],
      },
    ],
    modes: [
      {
        name: "root",
        skipSpaces: true,
        newlineTrans: tr.reset("root"),
        rules: [
          ...mermaidShared,
          hyphenWord({ atLineStart: true, table: 0, requireTableHit: true }),
          hyphenWord({ table: 1 }),
        ],
      },
      {
        name: "label",
        skipSpaces: true,
        newlineTrans: tr.reset("root"),
        rules: [...mermaidShared],
      },
    ],
  },
  stylesheetLang({ name: "css", group: "markup", extensions: ["css"] }, false),
  stylesheetLang(
    {
      name: "scss",
      group: "markup",
      extensions: ["scss", "sass", "less"],
    },
    true,
  ),
  {
    name: "tex",
    aliases: ["latex"],
    group: "markup",
    extensions: ["tex", "latex"],
    tables: [
      {
        groups: [
          [
            "section",
            "part chapter section subsection subsubsection paragraph subparagraph title",
          ],
          [
            "kwd",
            "documentclass documentstyle usepackage begin end newcommand renewcommand providecommand def let input include if else fi item label ref eqref pageref cite footnote caption author date maketitle",
          ],
        ],
      },
    ],
    modes: [
      {
        name: "text",
        rules: [
          commentEol(["%"], { emitTodo: true }),
          prefixAlpha("\\", { emit: "func", table: 0 }),
          prefixed("\\", 0, 0, { nextRune: true, emit: "esc" }),
          lit(["$$"], "kwd", tr.push("mathDisplay")),
          lit(["$"], "kwd", tr.push("mathInline")),
          lit(["{", "}", "[", "]", "(", ")"], "punct"),
          lit(["&"], "oper"),
          patRule({ firstCC: CCBit.Digit }, simpleFloatPat, {
            prevNot: CCBit.IdentCont,
          }),
        ],
      },
      {
        name: "mathInline",
        newlineTrans: tr.pop("text"),
        rules: [lit(["$"], "kwd", tr.pop("text")), ...texMathShared],
      },
      {
        name: "mathDisplay",
        rules: [lit(["$$"], "kwd", tr.pop("text")), ...texMathShared],
      },
    ],
  },
  {
    name: "typst",
    aliases: ["typ"],
    group: "markup",
    extensions: ["typ", "typst"],
    tables: [
      {
        groups: [
          ["kwd", typstKwds.join(" ")],
          ["const", typstConsts.join(" ")],
        ],
      },
    ],
    modes: [
      {
        name: "markup",
        skipSpaces: true,
        rules: [
          ...typstShared,
          lit(["(", "{", "["], undefined, tr.push("markup")),
          lit([")", "}", "]"], undefined, tr.pop("markup")),
          hyphenWord({ prevNot: HYPHEN_IDENT_CONT }),
        ],
      },
      {
        name: "markupArg",
        skipSpaces: true,
        rules: [
          ...typstShared,
          lit(["(", "{", "["], undefined, tr.push("markup")),
          lit([")", "}", "]"], "punct", tr.pop("markup")),
          hyphenWord({ prevNot: HYPHEN_IDENT_CONT }),
        ],
      },
      {
        name: "afterHash",
        defaultTrans: tr.popReconsume(),
        rules: [
          lit(["(", "{"], "punct", tr.set("code")),
          lit(["["], "punct", tr.set("markup")),
        ],
      },
      {
        name: "code",
        skipSpaces: true,
        rules: [lit([";"], "punct"), ...typstCodeShared],
      },
      {
        name: "stmtCode",
        skipSpaces: true,
        newlineTrans: tr.set("markup"),
        rules: [lit([";"], "punct", tr.set("markup")), ...typstCodeShared],
      },
      {
        name: "math",
        rules: [
          lit(["$"], "kwd", tr.pop("markup")),
          commentEol(["//"], { emitTodo: true }),
          quoted('"', { multiline: true, escapes: true, emit: "str" }),
          numberRule(),
          hyphenWord({ callParenSpaces: true, fallbackKind: "var" }),
          lit(
            ["^", "_", "+", "-", "=", "<", ">", "*", "/", "&", "|", "!"],
            "oper",
          ),
          lit(["(", ")", "[", "]", "{", "}", ",", ";"], "punct"),
        ],
      },
    ],
  },
  ...buildMarkupGroupLangs(),
];

function buildMarkupLang(opts: {
  name: string;
  aliases?: readonly string[];
  extensions: readonly string[];
  htmlMode?: boolean;
  xmlMode?: boolean;
  mustacheJS?: boolean;
  braceExprJS?: boolean;
  svelteBlocks?: boolean;
  frontmatter?: boolean;
  directives?: boolean;
}): LangSpec {
  const {
    name,
    aliases,
    extensions,
    htmlMode = false,
    xmlMode = false,
    mustacheJS = false,
    braceExprJS = false,
    svelteBlocks = false,
    frontmatter = false,
    directives = false,
  } = opts;

  const braceEmbedRule = (sveltePrefix: boolean, trans?: TransSpec): RuleDef =>
    patRule(
      { firstBytes: "{" },
      pat.seq(
        pat.mark(0),
        pat.lit("{"),
        pat.mark(1),
        pat.emit(0, 1, "punct"),
        ...(sveltePrefix
          ? [
              pat.opt(
                pat.seq(
                  pat.bytes("#:/@"),
                  pat.span(CCBit.IdentCont),
                  pat.mark(4),
                  pat.emit(1, 4, "kwd"),
                ),
              ),
              pat.mark(5),
            ]
          : [pat.mark(5)]),
        pat.balanced("{", "}", 2, 3, { quotes: true }),
        pat.embedLookup(5, 2, "js"),
        pat.emit(2, 3, "punct"),
      ),
      trans ? { trans } : undefined,
    );

  const rootRules: RuleDef[] = [];
  if (frontmatter) {
    rootRules.push(
      patRule(
        { firstBytes: "-" },
        pat.seq(
          pat.atByte0(),
          pat.mark(0),
          pat.lit("---"),
          pat.mark(1),
          pat.choice(pat.atLimit(), pat.look(pat.bytes("\r\n"))),
          pat.opt(pat.lit("\r")),
          pat.opt(pat.lit("\n")),
          pat.mark(2),
          pat.emit(0, 1, "section"),
          pat.until("\n---", 3),
          pat.choice(
            pat.seq(
              pat.lit("\n"),
              pat.mark(3),
              pat.mark(4),
              pat.lit("---"),
              pat.mark(5),
              pat.embedLookup(2, 3, "ts"),
              pat.emit(4, 5, "section"),
            ),
            pat.embedLookup(2, 3, "ts"),
          ),
        ),
      ),
    );
  }
  if (mustacheJS) {
    rootRules.push(
      patRule(
        { firstBytes: "{" },
        pat.seq(
          pat.mark(0),
          pat.lit("{{"),
          pat.mark(1),
          pat.until("}}", 2, { fallbackStop: "</" }),
          pat.emit(0, 1, "punct"),
          pat.embedLookup(1, 2, "js"),
          pat.opt(
            pat.seq(pat.mark(3), pat.lit("}}"), pat.mark(4), pat.emit(3, 4, "punct")),
          ),
        ),
      ),
    );
  }
  if (braceExprJS) {
    rootRules.push(braceEmbedRule(svelteBlocks));
  }
  rootRules.push(
    prefixed("&", 0, CCBit.IdentCont, {
      extraContBytes: "#",
      closeByte: 0x3b,
      maxLen: 12,
      requireNonEmptyBody: true,
      emit: "esc",
    }),
    commentBlock("<!--", "-->", { emitTodo: true }),
  );
  if (xmlMode) {
    rootRules.push(lit(["<![CDATA["], "kwd", tr.push("cdata")));
  }
  rootRules.push(
    patRule(
      { firstBytes: "<" },
      pat.token(pat.seq(pat.lit("<!"), pat.spanNot(">"), pat.opt(pat.lit(">"))), "section"),
    ),
    patRule(
      { firstBytes: "<" },
      pat.token(pat.seq(pat.lit("<?"), pat.spanNot(">"), pat.opt(pat.lit(">"))), "section"),
    ),
    lit(["</"], "punct", tr.push("closeTagName"), {
      nextBytes: MARKUP_NAME_START,
    }),
    lit(["<"], "punct", tr.push("openTagName"), {
      nextBytes: MARKUP_NAME_START,
    }),
  );

  const attrRules: RuleDef[] = [];
  if (braceExprJS) {
    attrRules.push(braceEmbedRule(false));
  }
  if (directives) {
    for (const dp of DIRECTIVE_PREFIXES) {
      attrRules.push(
        prefixed(dp[0]!, 0, 0, {
          prefix: dp,
          stopBytes: ATTR_STOP,
          emit: "kwd",
          trans: tr.push("attrEq"),
        }),
      );
    }
    for (const ch of [":", "@", "#"]) {
      attrRules.push(
        prefixed(ch, 0, 0, {
          stopBytes: ATTR_STOP,
          emit: "kwd",
          trans: tr.push("attrEq"),
        }),
      );
    }
  }
  attrRules.push(
    bareword(ATTR_STOP, {
      fallbackKind: "prop",
      trans: tr.push("attrEq"),
    }),
  );

  const attrValRules: RuleDef[] = [
    quoted('"', { emit: "str", trans: tr.pop() }),
    quoted("'", { emit: "str", trans: tr.pop() }),
  ];
  if (braceExprJS || directives) {
    attrValRules.push(braceEmbedRule(false, tr.pop()));
  }
  attrValRules.push(
    bareword(" \t\n>", {
      fallbackKind: "str",
      trans: tr.pop(),
    }),
  );

  const modes: ModeDef[] = [
    { name: "root", rules: rootRules },
    {
      name: "closeTagName",
      defaultTrans: tr.popReconsume(),
      rules: [
        word(0, CCBit.IdentCont, {
          extraStartBytes: ASCII_UPPER,
          extraContBytes: "-:.",
          fallbackKind: "type",
          trans: tr.set("tagAttrs"),
        }),
        word(CCBit.Under, CCBit.IdentCont, {
          extraStartBytes: ASCII_LOWER,
          extraContBytes: "-:.",
          fallbackKind: "kwd",
          trans: tr.set("tagAttrs"),
        }),
      ],
    },
    {
      name: "openTagName",
      defaultTrans: tr.popReconsume(),
      rules: [
        word(0, CCBit.IdentCont, {
          extraStartBytes: ASCII_UPPER,
          extraContBytes: "-:.",
          fallbackKind: "type",
          trans: tr.set("tagAttrs"),
        }),
        htmlMode
          ? word(CCBit.Under, CCBit.IdentCont, {
              extraStartBytes: ASCII_LOWER,
              extraContBytes: "-:.",
              table: 0,
              fallbackKind: "kwd",
              wordTrans: [
                { word: "script", trans: tr.set("scriptTag") },
                { word: "SCRIPT", trans: tr.set("scriptTag") },
                { word: "style", trans: tr.set("styleTag") },
                { word: "STYLE", trans: tr.set("styleTag") },
              ],
              trans: tr.set("tagAttrs"),
            })
          : word(CCBit.Under, CCBit.IdentCont, {
              extraStartBytes: ASCII_LOWER,
              extraContBytes: "-:.",
              fallbackKind: "kwd",
              trans: tr.set("tagAttrs"),
            }),
      ],
    },
    {
      name: "tagAttrs",
      skipSpaces: true,
      rules: [lit(["/>", ">"], "punct", tr.pop()), ...attrRules],
    },
    {
      name: "attrEq",
      skipSpaces: true,
      defaultTrans: tr.popReconsume(),
      rules: [lit(["="], "oper", tr.set("attrVal"))],
    },
    {
      name: "attrVal",
      skipSpaces: true,
      defaultTrans: tr.popReconsume(),
      rules: attrValRules,
    },
  ];

  if (xmlMode) {
    modes.push({
      name: "cdata",
      rules: [lit(["]]>"], "kwd", tr.pop())],
    });
  }

  if (htmlMode) {
    const tagBodyEmbed = (closeTag: string, targetLookup: string): RuleDef =>
      patRule(
        { firstBytes: ">" },
        pat.seq(
          pat.mark(0),
          pat.lit(">"),
          pat.mark(1),
          pat.until(closeTag, 2, { fold: true, tagBoundary: true }),
          pat.emit(0, 1, "punct"),
          pat.embedLookup(1, 2, targetLookup),
        ),
        { trans: tr.pop() },
      );
    const scriptClose = (targetLookup: string): RuleDef =>
      tagBodyEmbed("</script", targetLookup);
    const styleClose = (targetLookup: string): RuleDef =>
      tagBodyEmbed("</style", targetLookup);

    modes.push(
      {
        name: "scriptTag",
        skipSpaces: true,
        rules: [
          lit(["/>"], "punct", tr.pop()),
          scriptClose("js"),
          lit(["lang"], "prop", tr.set("scriptLangEq"), {
            caseInsensitive: true,
            nextBytes: " \t\n\r=",
          }),
          ...attrRules,
        ],
      },
      {
        name: "scriptLangEq",
        skipSpaces: true,
        defaultTrans: tr.setReconsume("scriptTag"),
        rules: [lit(["="], "oper", tr.set("scriptLangVal"))],
      },
      {
        name: "scriptLangVal",
        skipSpaces: true,
        defaultTrans: tr.setReconsume("scriptTag"),
        rules: [
          lit(['"ts"', "'ts'", '"typescript"', "'typescript'"], "str", tr.set("scriptTagTS"), {
            caseInsensitive: true,
          }),
          quoted('"', { emit: "str", trans: tr.set("scriptTag") }),
          quoted("'", { emit: "str", trans: tr.set("scriptTag") }),
        ],
      },
      {
        name: "scriptTagTS",
        skipSpaces: true,
        rules: [
          lit(["/>"], "punct", tr.pop()),
          scriptClose("ts"),
          ...attrRules,
        ],
      },
      {
        name: "styleTag",
        skipSpaces: true,
        rules: [
          lit(["/>"], "punct", tr.pop()),
          styleClose("css"),
          lit(["lang"], "prop", tr.set("styleLangEq"), {
            caseInsensitive: true,
            nextBytes: " \t\n\r=",
          }),
          ...attrRules,
        ],
      },
      {
        name: "styleLangEq",
        skipSpaces: true,
        defaultTrans: tr.setReconsume("styleTag"),
        rules: [lit(["="], "oper", tr.set("styleLangVal"))],
      },
      {
        name: "styleLangVal",
        skipSpaces: true,
        defaultTrans: tr.setReconsume("styleTag"),
        rules: [
          lit(
            ['"scss"', "'scss'", '"sass"', "'sass'", '"less"', "'less'"],
            "str",
            tr.set("styleTagSCSS"),
            { caseInsensitive: true },
          ),
          quoted('"', { emit: "str", trans: tr.set("styleTag") }),
          quoted("'", { emit: "str", trans: tr.set("styleTag") }),
        ],
      },
      {
        name: "styleTagSCSS",
        skipSpaces: true,
        rules: [
          lit(["/>"], "punct", tr.pop()),
          styleClose("scss"),
          ...attrRules,
        ],
      },
    );
  }

  return {
    name,
    aliases,
    group: "markup",
    extensions,
    tables: htmlMode ? [{ foldCase: true, groups: [["kwd", "script style"]] }] : [],
    modes,
  };
}

function buildMarkupGroupLangs(): LangSpec[] {
  return [
    buildMarkupLang({
      name: "html",
      aliases: ["htm"],
      extensions: ["html", "htm"],
      htmlMode: true,
    }),
    buildMarkupLang({
      name: "xml",
      aliases: ["svg", "plist"],
      extensions: ["xml", "svg"],
      xmlMode: true,
    }),
    buildMarkupLang({
      name: "vue",
      extensions: ["vue"],
      htmlMode: true,
      mustacheJS: true,
      directives: true,
    }),
    buildMarkupLang({
      name: "svelte",
      extensions: ["svelte"],
      htmlMode: true,
      braceExprJS: true,
      svelteBlocks: true,
      directives: true,
    }),
    buildMarkupLang({
      name: "astro",
      extensions: ["astro"],
      htmlMode: true,
      braceExprJS: true,
      frontmatter: true,
      directives: true,
    }),
    {
      name: "md",
      aliases: ["markdown"],
      group: "markup",
      extensions: ["md", "markdown"],
      tables: [],
      modes: [
        {
          name: "lineStart",
          newlineTrans: tr.set("lineStart"),
          defaultTrans: tr.setReconsume("lineAfterIndent"),
          rules: [
            patRule(
              { firstBytes: " `~" },
              pat.seq(
                pat.mark(0),
                pat.spanBytes(" ", 0, 3),
                pat.capRun("`~", 3),
                pat.mark(1),
                pat.notInLine("`", true),
                pat.spanNot("\n"),
                pat.mark(2),
                pat.emit(0, 1, "kwd"),
                pat.emit(1, 2, "type"),
                pat.opt(pat.lit("\n")),
                pat.mark(3),
                pat.scanCapClose(3, 4, 5),
                pat.embedFirstWord(3, 4, 1, 2),
                pat.emit(4, 5, "kwd"),
                pat.opt(pat.lit("\n")),
              ),
              { atLineStart: true },
            ),
            lit(["   ", "  ", " "], "plain", tr.set("lineAfterIndent")),
          ],
        },
        {
          name: "lineAfterIndent",
          newlineTrans: tr.set("lineStart"),
          defaultTrans: tr.setReconsume("inline"),
          rules: [
            spanToEol("#", "section", {
              repeatPrefix: true,
              maxRepeat6: true,
              requireSpaceAfter: true,
            }),
            patRule(
              { firstBytes: "-*_" },
              pat.token(
                pat.choice(
                  ...["-", "*", "_"].map((ch) =>
                    pat.seq(
                      pat.lit(ch),
                      pat.spanBytes(WS_BYTES),
                      pat.lit(ch),
                      pat.spanBytes(WS_BYTES),
                      pat.lit(ch),
                      pat.spanBytes(ch + WS_BYTES),
                      pat.atEol(),
                    ),
                  ),
                ),
                "cmnt",
              ),
            ),
            spanToEol(">", "cmnt"),
            lit(["-", "*", "+"], "oper", tr.set("inline"), { nextBytes: " " }),
            patRule(
              { firstCC: CCBit.Digit },
              pat.seq(
                pat.mark(0),
                pat.span(CCBit.Digit, undefined, 1),
                pat.bytes(".)"),
                pat.mark(1),
                pat.lit(" "),
                pat.emit(0, 1, "oper"),
              ),
              { trans: tr.set("inline") },
            ),
          ],
        },
        {
          name: "inline",
          newlineTrans: tr.set("lineStart"),
          rules: [
            lit(["\\"], "plain", undefined, { nextBytes: "\n" }),
            prefixed("\\", 0, 0, { nextRune: true, emit: "esc" }),
            patRule(
              { firstBytes: "`" },
              pat.seq(
                pat.mark(0),
                pat.capRun("`", 1),
                pat.scanCapInline(1, 2),
                pat.emit(0, 1, "str"),
              ),
            ),
            ...(["*", "~"] as const).map((q): RuleDef => {
              const dd = q + q;
              const kind: TokenKey = q === "*" ? "kwd" : "del";
              return patRule(
                { firstBytes: q },
                pat.token(
                  pat.seq(
                    pat.lit(dd),
                    pat.choice(
                      pat.seq(
                        pat.notLook(pat.lit(dd)),
                        pat.notCls("\n"),
                        pat.repeat(
                          pat.seq(
                            pat.notLook(pat.choice(pat.lit(dd), pat.lit("\n"))),
                            pat.notCls(""),
                          ),
                        ),
                        pat.lit(dd),
                      ),
                      pat.seq(pat.notCls(" \t\n" + q), pat.spanNot("\n")),
                    ),
                  ),
                  kind,
                ),
              );
            }),
            patRule(
              { firstBytes: "*" },
              pat.token(pat.seq(pat.lit("*"), pat.spanNot("*\n", 1), pat.lit("*")), "type"),
            ),
            patRule(
              { firstBytes: "[" },
              pat.seq(
                pat.mark(0),
                pat.lit("["),
                pat.spanNot("]\n"),
                pat.lit("]"),
                pat.mark(1),
                pat.lit("("),
                pat.mark(2),
                pat.spanNot(")\n"),
                pat.mark(3),
                pat.emit(0, 1, "func"),
                pat.emit(1, 2, "punct"),
                pat.emit(2, 3, "str"),
                pat.opt(pat.seq(pat.lit(")"), pat.mark(4), pat.emit(3, 4, "punct"))),
              ),
            ),
          ],
        },
      ],
    },
  ];
}
