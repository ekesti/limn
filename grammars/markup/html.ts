import {
  bareword,
  CCBit,
  commentBlock,
  type LangSpec,
  lit,
  type ModeDef,
  pat,
  patRule,
  prefixed,
  quoted,
  type RuleDef,
  tr,
  type TransSpec,
  word,
  WS_BYTES,
} from "../../tools/compiler/dsl/index.ts";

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

export const HTML_LANGS: readonly LangSpec[] = [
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
];
