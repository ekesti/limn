import type { Registry } from "limn-hl";
import { type HtmlOptions, HtmlRenderer } from "limn-hl/render";

/** Language detector compatible with detect and detectIn from "limn-hl/detect". */
export type DetectFn = (src: string, registry: Registry) => string;

/** Options configuring the @limn-hl/markdown-it plugin. */
export interface MarkdownItLimnOptions extends Omit<HtmlOptions, "wrapper"> {
  /** Grammar registry (e.g. all() from "limn-hl/lang" or a custom Registry). */
  registry: Registry;
  /** Optional detector for unlabeled fenced code blocks (e.g. detectIn from "limn-hl/detect"). */
  detect?: DetectFn;
}

/** Minimal structural subset of a markdown-it instance. */
export interface MarkdownItLike {
  options: {
    highlight?: ((str: string, lang: string, attrs: string) => string) | null;
  };
}

/**
 * markdown-it plugin that highlights fenced code blocks synchronously with limn.
 * Register via `md.use(markdownItLimn, { registry: all(), theme })`.
 */
export function markdownItLimn(
  md: MarkdownItLike,
  options: MarkdownItLimnOptions,
): void {
  const { registry, detect } = options;
  const renderer = new HtmlRenderer({ ...options, wrapper: "pre" });

  md.options.highlight = (str: string, rawLang: string): string => {
    const src = str.replace(/\r?\n$/, "");
    let lang = rawLang.trim().split(/\s/, 1)[0] ?? "";
    if (!lang && detect) {
      lang = detect(src, registry);
    }
    return renderer.highlight(registry, src, lang);
  };
}

export default markdownItLimn;
