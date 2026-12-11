import { esc } from "../escape.ts";
import { defineLang, type GrammarBuilder } from "../builder.ts";
import { cs } from "../charset.ts";
import { barewordRule, sigil } from "../helpers.ts";
import { p } from "../pattern.ts";
import { jsExprSkip } from "./js-patterns.ts";
import {
  blockComment,
  ident,
  lit,
  type ModeRef,
  rule,
  string,
  type SyntaxLang,
  type SyntaxLangMeta,
  type SyntaxRule,
  type Trans,
  trans,
} from "../rules.ts";

const MARKUP_NAME_START = cs.alpha.union("_", cs.nonAscii);
const TAG_CONT = cs.identCont.union("-:.");
const ATTR_STOP = cs.allWs.union("=>/{<");

export interface MarkupContext {
  readonly rootRules: readonly SyntaxRule[];
  readonly attrEq: ModeRef;
}

export interface MarkupExtension {
  readonly root?: readonly SyntaxRule[];
  readonly attrs?: readonly SyntaxRule[];
  readonly attrVal?: readonly SyntaxRule[];
  readonly attrStrings?: readonly SyntaxRule[];
}

export interface MarkupLangOpts extends Omit<SyntaxLangMeta, "group"> {
  /** Enable `<script>` and `<style>` embedded language tags. */
  readonly embedTags?: boolean;
  /** Default embedded language for `<script>` tags without a `lang`/`type` attribute (default `"js"`). */
  readonly defaultScriptLang?: string;
  /** Handle XML `<![CDATA[...]]>` wrappers inside embedded `<script>` / `<style>` tags (e.g. SVG). */
  readonly cdataEmbed?: boolean;
  /** Additional `<tag>...</tag>` blocks whose bodies embed a target language (e.g. `<wxs>` -> `"js"`). */
  readonly extraEmbedTags?: readonly { readonly tag: string; readonly lang: string }[];
  /** Directive attribute prefixes highlighted as `kwd`. */
  readonly directives?: readonly string[];
  /** Composable hooks for root, tag attributes, and attribute values. */
  readonly extend?: (g: GrammarBuilder, ctx: MarkupContext) => MarkupExtension;
}

function braceEmbedRule(lang: string, svelteBlocks: boolean, tr?: Trans): SyntaxRule {
  return rule(
    p.seq(
      p.lit("{").emit("punct"),
      ...(svelteBlocks
        ? [p.opt(p.seq(p.char(cs.of("#:/@")), p.span(cs.identCont, { min: 1 })).emit("kwd"))]
        : []),
      p.balanced("{", "}", {
        skip: jsExprSkip,
        body: { embedLookup: lang },
        closeKind: "punct",
      }),
    ),
    tr ? { trans: tr } : undefined,
  );
}

/** Vue-style `{{ expr }}` interpolation rule (stops before `</` outside strings if unclosed). */
export function mustacheRule(lang: string): SyntaxRule {
  return rule(
    p.seq(
      p.lit("{{").emit("punct"),
      p
        .repeat(
          p.choice(
            p.seq('"', p.repeat(p.choice(p.span(cs.not('"\\\n'), { min: 1 }), p.seq("\\", p.char(cs.not("\n"))))), p.opt('"')),
            p.seq("'", p.repeat(p.choice(p.span(cs.not("'\\\n"), { min: 1 }), p.seq("\\", p.char(cs.not("\n"))))), p.opt("'")),
            p.seq("`", p.repeat(p.choice(p.span(cs.not("`\\"), { min: 1 }), p.seq("\\", p.anyUtf8()))), p.opt("`")),
            p.span(cs.not("}<\"'`"), { min: 1 }),
            p.seq(p.notLook(p.choice("}}", "</")), p.char(cs.of("}<"))),
          ),
        )
        .embedLookup(lang),
      p.opt(p.lit("}}").emit("punct")),
    ),
  );
}

/** Leading `---\n...\n---` frontmatter rule embedding `lang` (e.g. Astro). */
export function frontmatterRule(lang: string): SyntaxRule {
  return rule(
    p.seq(
      p.atStart(),
      p.lit("---").emit("section"),
      p.atEol(),
      p.opt(p.newline()),
      p.choice(
        p.lit("---").emit("section"),
        p.seq(
          p.until("\n---", { body: { embedLookup: lang } }),
          p.opt(p.seq("\n", p.lit("---").emit("section"))),
        ),
      ),
    ),
  );
}

/** `{ expr }` interpolation slots for root, tag attributes, and attribute values (Svelte/Astro). */
export function braceExprRules(
  lang: string,
  opts?: { readonly svelteBlocks?: boolean; readonly g?: GrammarBuilder },
): MarkupExtension {
  const attrStrings = opts?.g
    ? (() => {
        const g = opts.g;
        const brace = braceEmbedRule(lang, false);
        const attrDbl = g.mode("braceAttrDbl");
        const attrSgl = g.mode("braceAttrSgl");
        attrDbl.defaultKind("str").rules(lit('"', "str", { trans: g.pop() }), brace);
        attrSgl.defaultKind("str").rules(lit("'", "str", { trans: g.pop() }), brace);
        return [
          lit('"', "str", { trans: g.to(attrDbl) }),
          lit("'", "str", { trans: g.to(attrSgl) }),
        ];
      })()
    : undefined;
  return {
    root: [braceEmbedRule(lang, opts?.svelteBlocks ?? false)],
    attrs: [braceEmbedRule(lang, false)],
    attrVal: [braceEmbedRule(lang, false, trans.pop())],
    attrStrings,
  };
}

export function markupLang(opts: MarkupLangOpts): SyntaxLang {
  const {
    name,
    aliases,
    extensions,
    embedTags = false,
    defaultScriptLang = "js",
    cdataEmbed = false,
    extraEmbedTags = [],
    directives,
    extend,
  } = opts;

  return defineLang(
    { name, aliases, group: "web", extensions },
    (g) => {
      const root = g.mode("root");
      const cdata = g.mode("cdata");
      const decl = g.mode("decl");
      const declBracket = g.mode("declBracket");
      const pi = g.mode("pi");
      const closeTagName = g.mode("closeTagName");
      const openTagName = g.mode("openTagName");
      const tagAttrs = g.mode("tagAttrs");
      const attrEq = g.mode("attrEq");
      const attrVal = g.mode("attrVal");
      const scriptTag = embedTags ? g.mode("scriptTag") : undefined;
      const styleTag = embedTags ? g.mode("styleTag") : undefined;
      const extraTagModes = extraEmbedTags.map((et) => ({
        ...et,
        mode: g.mode(`${et.tag}EmbedTag`),
      }));
      const htmlRootRules: SyntaxRule[] = [
        rule(p.seq("&", p.span(cs.identCont.union("#"), { min: 1, max: 11 }), ";").emit("esc")),
        lit("<", "punct", {
          nextIn: MARKUP_NAME_START,
          trans: g.push(openTagName),
        }),
        lit("</", "punct", {
          nextIn: MARKUP_NAME_START,
          trans: g.push(closeTagName),
        }),
        blockComment("<!--", "-->"),
        lit("<![CDATA[", "kwd", { trans: g.push(cdata) }),
        lit("<!", "section", { trans: g.push(decl) }),
        lit("<?", "section", { trans: g.push(pi) }),
      ];
      const ext = extend?.(g, { rootRules: htmlRootRules, attrEq });

      root.rules(...(ext?.root ?? []), ...htmlRootRules);

      cdata.rules(lit("]]>", "kwd", { trans: g.pop() }));
      decl.defaultKind("section").rules(
        lit("[", "section", { trans: g.push(declBracket) }),
        lit(">", "section", { trans: g.pop() }),
      );
      declBracket.defaultKind("section").rules(
        lit("[", "section", { trans: g.push(declBracket) }),
        lit("]", "section", { trans: g.pop() }),
      );
      pi.defaultKind("section").rules(lit(">", "section", { trans: g.pop() }));

      const attrRules: SyntaxRule[] = [
        ...(ext?.attrs ?? []),
        ...(directives ?? []).map((dp) =>
          sigil(dp, { stop: ATTR_STOP, emit: "kwd", trans: g.push(attrEq) }),
        ),
        barewordRule(ATTR_STOP, { fallback: "prop", trans: g.push(attrEq) }),
      ];

      closeTagName.onDefault(g.popReconsume()).rules(
        ...(embedTags
          ? [
              lit(["script", "style"], "kwd", {
                foldCase: true,
                nextIn: cs.allWs.union(">"),
                trans: g.to(tagAttrs),
              }),
            ]
          : []),
        ident({
          start: cs.lower.union("_", cs.nonAscii),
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
        ...(embedTags && scriptTag && styleTag
          ? [
              lit("script", "kwd", {
                foldCase: true,
                nextIn: cs.allWs.union("/>"),
                trans: g.to(scriptTag),
              }),
              lit("style", "kwd", {
                foldCase: true,
                nextIn: cs.allWs.union("/>"),
                trans: g.to(styleTag),
              }),
            ]
          : []),
        ...extraTagModes.map((et) =>
          lit(et.tag, "kwd", {
            foldCase: true,
            nextIn: cs.allWs.union("/>"),
            trans: g.to(et.mode),
          }),
        ),
        ident({
          start: cs.lower.union("_", cs.nonAscii),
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
        ...(ext?.attrStrings ?? [
          string('"', { escape: esc.none, multiline: true, trans: g.pop() }),
          string("'", { escape: esc.none, multiline: true, trans: g.pop() }),
        ]),
        ...(ext?.attrVal ?? []),
        barewordRule(cs.allWs.union(">"), { fallback: "str", trans: g.pop() }),
      );

      const tagBodyEmbed = (closeTag: string, targetLookup: string): SyntaxRule =>
        rule(
          p.seq(
            p.lit(">").emit("punct"),
            ...(cdataEmbed
              ? [
                  p.choice(
                    p.seq(
                      p.span(cs.allWs),
                      p.lit("<![CDATA[").emit("kwd"),
                      p.until("]]>", { body: { embedLookup: targetLookup } }),
                      p.opt(p.lit("]]>").emit("kwd")),
                      p.until(closeTag, { fold: true, afterIn: cs.allWs.union(">/") }),
                    ),
                    p.until(closeTag, {
                      fold: true,
                      afterIn: cs.allWs.union(">/"),
                      body: { embedLookup: targetLookup },
                    }),
                  ),
                ]
              : [
                  p.until(closeTag, {
                    fold: true,
                    afterIn: cs.allWs.union(">/"),
                    body: { embedLookup: targetLookup },
                  }),
                ]),
          ),
          { trans: g.pop() },
        );

      for (const et of extraTagModes) {
        et.mode.skipSpaces().rules(
          lit("/>", "punct", { trans: g.pop() }),
          tagBodyEmbed(`</${et.tag}`, et.lang),
          ...attrRules,
        );
      }

      if (embedTags && scriptTag && styleTag) {

        interface EmbedTagVariant {
          readonly name: string;
          readonly lits: readonly string[];
          readonly bare?: readonly string[];
          readonly lang: string;
        }

        const buildEmbedTag = (
          base: typeof scriptTag,
          prefix: string,
          closeTag: string,
          defaultLang: string,
          attrNames: readonly string[],
          variants: readonly EmbedTagVariant[],
        ) => {
          const eq = g.mode(`${prefix}LangEq`);
          const val = g.mode(`${prefix}LangVal`);
          const variantRules: SyntaxRule[] = [];

          for (const v of variants) {
            const mode = g.mode(`${prefix}Tag_${v.name}`);
            mode.skipSpaces().rules(
              lit("/>", "punct", { trans: g.pop() }),
              tagBodyEmbed(closeTag, v.lang),
              ...attrRules,
            );
            variantRules.push(lit(v.lits, "str", { foldCase: true, trans: g.to(mode) }));
            if (v.bare && v.bare.length > 0) {
              variantRules.push(
                lit(v.bare, "str", {
                  foldCase: true,
                  nextIn: cs.allWs.union("/>"),
                  trans: g.to(mode),
                }),
              );
            }
          }

          base.skipSpaces().rules(
            lit("/>", "punct", { trans: g.pop() }),
            tagBodyEmbed(closeTag, defaultLang),
            lit(attrNames, "prop", {
              foldCase: true,
              nextIn: cs.allWs.union("="),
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
              ...variantRules,
              string('"', { escape: esc.none, trans: g.to(base) }),
              string("'", { escape: esc.none, trans: g.to(base) }),
            );
        };

        buildEmbedTag(
          scriptTag,
          "script",
          "</script",
          defaultScriptLang,
          ["lang", "type"],
          [
            { name: "tsx", lits: ['"tsx"', "'tsx'"], bare: ["tsx"], lang: "tsx" },
            { name: "jsx", lits: ['"jsx"', "'jsx'"], bare: ["jsx"], lang: "jsx" },
            {
              name: "ts",
              lits: ['"ts"', "'ts'", '"typescript"', "'typescript'"],
              bare: ["ts", "typescript"],
              lang: "ts",
            },
            {
              name: "json",
              lits: [
                '"application/json"',
                "'application/json'",
                '"application/ld+json"',
                "'application/ld+json'",
                '"importmap"',
                "'importmap'",
              ],
              bare: ["application/json", "application/ld+json", "importmap"],
              lang: "json",
            },
          ],
        );
        buildEmbedTag(
          styleTag,
          "style",
          "</style",
          "css",
          ["lang"],
          [
            {
              name: "scss",
              lits: ['"scss"', "'scss'", '"less"', "'less'"],
              bare: ["scss", "less"],
              lang: "scss",
            },
            {
              name: "sass",
              lits: ['"sass"', "'sass'"],
              bare: ["sass"],
              lang: "sass",
            },
          ],
        );
      }
    },
  );
}
