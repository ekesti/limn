import { cs } from "../charset.ts";
import {
  barewordRule,
  blockComment,
  defineLang,
  ident,
  lit,
  rule,
  sigil,
  string,
  type SyntaxLang,
  type SyntaxRule,
  type Trans,
} from "../lang.ts";
import { BALANCED_QUOTES, p } from "../pattern.ts";

const MARKUP_NAME_START = cs.alpha.union("_");
const TAG_CONT = cs.identCont.union("-:.");
const ATTR_STOP = cs.of(" \t\n\r=>/{<");
const DIRECTIVE_PREFIXES = [
  "v-",
  "on:",
  "bind:",
  "use:",
  "class:",
  "client:",
  "set:",
  "is:",
] as const;

export interface MarkupLangOpts {
  readonly name: string;
  readonly aliases?: readonly string[];
  readonly extensions: readonly string[];
  readonly htmlMode?: boolean;
  readonly xmlMode?: boolean;
  readonly mustacheJS?: boolean;
  readonly braceExprJS?: boolean;
  readonly braceExprLang?: string;
  readonly svelteBlocks?: boolean;
  readonly frontmatter?: boolean;
  readonly directives?: boolean;
}

export function markupLang(opts: MarkupLangOpts): SyntaxLang {
  const {
    name,
    aliases,
    extensions,
    htmlMode = false,
    xmlMode = false,
    mustacheJS = false,
    braceExprJS = false,
    braceExprLang = "js",
    svelteBlocks = false,
    frontmatter = false,
    directives = false,
  } = opts;

  return defineLang(
    { name, aliases, group: "markup", extensions },
    (g) => {
      const root = g.mode("root");
      const closeTagName = g.mode("closeTagName");
      const openTagName = g.mode("openTagName");
      const tagAttrs = g.mode("tagAttrs");
      const attrEq = g.mode("attrEq");
      const attrVal = g.mode("attrVal");
      const cdata = xmlMode ? g.mode("cdata") : undefined;
      const scriptTag = htmlMode ? g.mode("scriptTag") : undefined;
      const styleTag = htmlMode ? g.mode("styleTag") : undefined;

      const braceEmbedRule = (sveltePrefix: boolean, tr?: Trans): SyntaxRule =>
        rule(
          p.seq(
            p.lit("{").emit("punct"),
            ...(sveltePrefix
              ? [p.opt(p.seq(p.char(cs.of("#:/@")), p.span(cs.identCont)).emit("kwd"))]
              : []),
            p.balanced("{", "}", {
              skip: BALANCED_QUOTES,
              body: { embedLookup: braceExprLang },
              closeKind: "punct",
            }),
          ),
          tr ? { trans: tr } : undefined,
        );

      const rootRules: SyntaxRule[] = [];
      if (frontmatter) {
        rootRules.push(
          rule(
            p.seq(
              p.atStart(),
              p.lit("---").emit("section"),
              p.choice(p.atLimit(), p.look(p.char(cs.of("\r\n")))),
              p.opt("\r"),
              p.opt("\n"),
              p.until("\n---", { body: { embedLookup: "ts" } }),
              p.opt(p.seq("\n", p.lit("---").emit("section"))),
            ),
          ),
        );
      }
      if (mustacheJS) {
        rootRules.push(
          rule(
            p.seq(
              p.lit("{{").emit("punct"),
              p.until("}}", { fallbackStop: "</", body: { embedLookup: "js" } }),
              p.opt(p.lit("}}").emit("punct")),
            ),
          ),
        );
      }
      if (braceExprJS) {
        rootRules.push(braceEmbedRule(svelteBlocks));
      }
      rootRules.push(
        sigil("&", {
          cont: cs.identCont.union("#"),
          close: ";",
          maxLen: 12,
          requireBody: true,
          emit: "esc",
        }),
        lit("<", "punct", {
          nextIn: MARKUP_NAME_START,
          trans: g.push(openTagName),
        }),
        lit("</", "punct", {
          nextIn: MARKUP_NAME_START,
          trans: g.push(closeTagName),
        }),
        blockComment("<!--", "-->"),
      );
      if (cdata) {
        rootRules.push(lit("<![CDATA[", "kwd", { trans: g.push(cdata) }));
      }
      rootRules.push(
        rule(p.seq("<!", p.span(cs.not(">")), p.opt(">")).emit("section")),
        rule(p.seq("<?", p.span(cs.not(">")), p.opt(">")).emit("section")),
      );
      root.rules(...rootRules);

      const attrRules: SyntaxRule[] = [];
      if (braceExprJS) attrRules.push(braceEmbedRule(false));
      if (directives) {
        for (const dp of DIRECTIVE_PREFIXES) {
          attrRules.push(
            sigil(dp, { stop: ATTR_STOP, emit: "kwd", trans: g.push(attrEq) }),
          );
        }
        for (const ch of [":", "@", "#"]) {
          attrRules.push(
            sigil(ch, { stop: ATTR_STOP, emit: "kwd", trans: g.push(attrEq) }),
          );
        }
      }
      attrRules.push(
        barewordRule(ATTR_STOP, { fallback: "prop", trans: g.push(attrEq) }),
      );

      closeTagName.onDefault(g.popReconsume()).rules(
        ...(htmlMode
          ? [
              lit(["script", "style"], "kwd", {
                foldCase: true,
                nextIn: cs.of(" \t\n\r>"),
                trans: g.to(tagAttrs),
              }),
            ]
          : []),
        ident({
          start: cs.lower.union("_"),
          cont: TAG_CONT,
          fallback: "kwd",
          trans: g.to(tagAttrs),
        }),
        ident({
          start: cs.upper,
          cont: TAG_CONT,
          fallback: "type",
          trans: g.to(tagAttrs),
        }),
      );

      openTagName.onDefault(g.popReconsume()).rules(
        ...(htmlMode && scriptTag && styleTag
          ? [
              lit("script", "kwd", {
                foldCase: true,
                nextIn: cs.of(" \t\n\r/>"),
                trans: g.to(scriptTag),
              }),
              lit("style", "kwd", {
                foldCase: true,
                nextIn: cs.of(" \t\n\r/>"),
                trans: g.to(styleTag),
              }),
            ]
          : []),
        ident({
          start: cs.lower.union("_"),
          cont: TAG_CONT,
          fallback: "kwd",
          trans: g.to(tagAttrs),
        }),
        ident({
          start: cs.upper,
          cont: TAG_CONT,
          fallback: "type",
          trans: g.to(tagAttrs),
        }),
      );

      tagAttrs.skipSpaces().rules(
        lit(["/>", ">"], "punct", { trans: g.pop() }),
        lit("</", "punct", {
          nextIn: MARKUP_NAME_START,
          trans: g.to(closeTagName),
        }),
        lit("<", "punct", {
          nextIn: MARKUP_NAME_START,
          trans: g.to(openTagName),
        }),
        ...attrRules,
      );

      attrEq
        .skipSpaces()
        .onDefault(g.popReconsume())
        .rules(lit("=", "oper", { trans: g.to(attrVal) }));

      attrVal.skipSpaces().onDefault(g.popReconsume()).rules(
        string('"', { escape: "backslash-skip", multiline: true, trans: g.pop() }),
        string("'", { escape: "backslash-skip", multiline: true, trans: g.pop() }),
        ...(braceExprJS || directives ? [braceEmbedRule(false, g.pop())] : []),
        barewordRule(cs.of(" \t\n>"), { fallback: "str", trans: g.pop() }),
      );

      if (cdata) {
        cdata.rules(lit("]]>", "kwd", { trans: g.pop() }));
      }

      if (htmlMode && scriptTag && styleTag) {
        const tagBodyEmbed = (closeTag: string, targetLookup: string): SyntaxRule =>
          rule(
            p.seq(
              p.lit(">").emit("punct"),
              p.until(closeTag, {
                fold: true,
                afterIn: cs.of("> \t\n\r/"),
                body: { embedLookup: targetLookup },
              }),
            ),
            { trans: g.pop() },
          );

        const buildEmbedTag = (
          base: typeof scriptTag,
          prefix: string,
          closeTag: string,
          defaultLang: string,
          altLits: readonly string[],
          altLang: string,
        ) => {
          const eq = g.mode(`${prefix}LangEq`);
          const val = g.mode(`${prefix}LangVal`);
          const alt = g.mode(`${prefix}TagAlt`);

          base.skipSpaces().rules(
            lit("/>", "punct", { trans: g.pop() }),
            tagBodyEmbed(closeTag, defaultLang),
            lit("lang", "prop", {
              foldCase: true,
              nextIn: cs.of(" \t\n\r="),
              trans: g.to(eq),
            }),
            ...attrRules,
          );
          eq.skipSpaces()
            .onDefault(g.toReconsume(base))
            .rules(lit("=", "oper", { trans: g.to(val) }));
          val
            .skipSpaces()
            .onDefault(g.toReconsume(base))
            .rules(
              lit(altLits, "str", { foldCase: true, trans: g.to(alt) }),
              string('"', { escape: "backslash-skip", trans: g.to(base) }),
              string("'", { escape: "backslash-skip", trans: g.to(base) }),
            );
          alt.skipSpaces().rules(
            lit("/>", "punct", { trans: g.pop() }),
            tagBodyEmbed(closeTag, altLang),
            ...attrRules,
          );
        };

        buildEmbedTag(
          scriptTag,
          "script",
          "</script",
          "js",
          ['"ts"', "'ts'", '"typescript"', "'typescript'", '"tsx"', "'tsx'"],
          "ts",
        );
        buildEmbedTag(
          styleTag,
          "style",
          "</style",
          "css",
          ['"scss"', "'scss'", '"sass"', "'sass'", '"less"', "'less'"],
          "scss",
        );
      }
    },
  );
}
