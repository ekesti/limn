import type { Registry } from "limn-hl";
import { type HtmlOptions, HtmlRenderer } from "limn-hl/render";

/** Language detector compatible with detect and detectIn from "limn-hl/detect". */
export type DetectFn = (src: string, registry: Registry) => string;

/** Options configuring the @limn-hl/marked extension. */
export interface MarkedLimnOptions extends Omit<HtmlOptions, "wrapper"> {
  /** Grammar registry (e.g. all() from "limn-hl/lang" or a custom Registry). */
  registry: Registry;
  /** Optional detector for unlabeled code blocks (e.g. detectIn from "limn-hl/detect"). */
  detect?: DetectFn;
}

/** Minimal structural subset of a marked code token (marked v13+). */
export interface MarkedCodeToken {
  text: string;
  lang?: string;
}

/** Marked extension object accepted by `marked.use(...)`. */
export interface MarkedLimnExtension {
  renderer: {
    code(token: MarkedCodeToken): string;
  };
}

/**
 * Creates a synchronous marked extension that highlights code blocks with limn.
 * Register via `marked.use(markedLimn({ registry: all(), theme }))`.
 */
export function markedLimn(options: MarkedLimnOptions): MarkedLimnExtension {
  const { registry, detect } = options;
  const renderer = new HtmlRenderer({ ...options, wrapper: "pre" });

  return {
    renderer: {
      code({ text, lang: rawLang }: MarkedCodeToken): string {
        const src = text.replace(/\r?\n$/, "");
        let lang = (rawLang ?? "").trim().split(/\s/, 1)[0] ?? "";
        if (!lang && detect) {
          lang = detect(src, registry);
        }
        return `${renderer.highlight(registry, src, lang)}\n`;
      },
    },
  };
}

export default markedLimn;
