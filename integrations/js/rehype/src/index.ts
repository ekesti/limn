import {
  eachToken,
  KIND_COUNT,
  kindName,
  type Registry,
  TokenKind,
} from "limn-hl";
import { FontStyle } from "limn-hl/theme";
import type { HtmlOptions } from "limn-hl/render";

/** Language detector compatible with detect and detectIn from "limn-hl/detect". */
export type DetectFn = (src: string, registry: Registry) => string;

/** Options configuring the @limn-hl/rehype plugin. */
export interface RehypeLimnOptions extends Omit<HtmlOptions, "wrapper"> {
  /** Grammar registry (e.g. all() from "limn-hl/lang" or a custom Registry). */
  registry: Registry;
  /** Optional detector for unlabeled code blocks (e.g. detectIn from "limn-hl/detect"). */
  detect?: DetectFn;
}

export interface HastRoot {
  type: "root";
  children: HastNode[];
}

export interface HastElement {
  type: "element";
  tagName: string;
  properties?: HastProperties;
  children: HastNode[];
}

export type HastNode =
  | HastElement
  | { type: "text"; value: string }
  | { type: string; children?: HastNode[] };

interface HastProperties {
  [key: string]: unknown;
  className?: string | number | boolean | (string | number)[] | null;
  style?: string;
  dataLang?: string;
  ariaHidden?: string;
}

/**
 * Rehype plugin that highlights <pre><code> blocks directly in HAST
 * without HTML string serialization or re-parsing.
 */
export function rehypeLimn(options: RehypeLimnOptions): (tree: HastRoot) => void {
  const { registry, theme, detect } = options;
  const prefix = options.classPrefix || "limn";
  const classes = Boolean(options.classes);
  const lineNumbers = Boolean(options.lineNumbers);

  const NO_MERGE_GROUP = 0xff;
  const spanProps: (HastProperties | undefined)[] = Array(KIND_COUNT);
  const mergeGroups = new Uint8Array(KIND_COUNT);
  for (let k = 1; k < KIND_COUNT; k++) {
    const kind = k as TokenKind;
    if (classes) {
      spanProps[k] = { className: [`${prefix}-${kindName(kind)}`] };
      mergeGroups[k] = k;
      continue;
    }
    const col = theme?.tokens[k] ?? "";
    const styleBits = theme?.styles?.[k] ?? 0;
    if (col || styleBits) {
      const parts: string[] = [];
      if (col) parts.push(`color:${col}`);
      if (styleBits & FontStyle.Bold) parts.push("font-weight:bold");
      if (styleBits & FontStyle.Italic) parts.push("font-style:italic");
      if (styleBits & FontStyle.Underline) parts.push("text-decoration:underline");
      const style = parts.join(";");
      spanProps[k] = { style };
      if (styleBits & FontStyle.Underline) {
        mergeGroups[k] = NO_MERGE_GROUP;
        continue;
      }
      let grp = k;
      for (let j = 1; j < k; j++) {
        if (mergeGroups[j] !== 0 && mergeGroups[j] !== NO_MERGE_GROUP && spanProps[j]?.style === style) {
          grp = mergeGroups[j]!;
          break;
        }
      }
      mergeGroups[k] = grp;
    }
  }

  let blockStyle = "";
  let gutterStyle = "";
  if (!classes) {
    const parts = lineNumbers
      ? ["display:flex", "white-space:pre", "overflow:auto"]
      : ["white-space:pre", "overflow:auto"];
    if (theme?.scheme) parts.push(`color-scheme:${theme.scheme}`);
    if (theme?.bg) parts.push(`background:${theme.bg}`);
    if (theme?.fg) parts.push(`color:${theme.fg}`);
    blockStyle = parts.join(";");

    if (lineNumbers) {
      const numCol = theme?.numbers || theme?.tokens[TokenKind.Comment] || "";
      gutterStyle =
        "padding-right:1em;text-align:right;user-select:none" +
        (numCol ? `;color:${numCol}` : "");
    }
  }

  return function transform(tree: HastRoot): void {
    visit(tree);
  };

  function visit(node: { children?: HastNode[] }): void {
    if (!node.children) return;
    for (const child of node.children) {
      if (child.type === "element" && "tagName" in child) {
        if (child.tagName === "pre") {
          const code = findSingleCode(child);
          if (code) {
            highlightPreCode(child, code);
            continue;
          }
        }
        visit(child);
      } else if ("children" in child) {
        visit(child);
      }
    }
  }

  function highlightPreCode(pre: HastElement, code: HastElement): void {
    const src = extractText(code).replace(/\r?\n$/, "");
    let lang = extractLang(code.properties?.className);
    if (!lang && detect) {
      lang = detect(src, registry);
    }

    const out: HastNode[] = [];
    let openGroup = 0;
    let openText: { type: "text"; value: string } | null = null;
    let pendingWs = "";
    const flushOpen = () => {
      if (pendingWs !== "") {
        out.push({ type: "text", value: pendingWs });
        pendingWs = "";
      }
      openGroup = 0;
      openText = null;
    };
    eachToken(src, registry.lookup(lang), registry, (tok) => {
      const value = src.slice(tok.start, tok.end);
      const group = mergeGroups[tok.kind]!;
      if (group === 0) {
        if (openGroup !== 0 && isHspace(src, tok.start, tok.end)) {
          pendingWs += value;
          return;
        }
        flushOpen();
        out.push({ type: "text", value });
        return;
      }
      if (group === openGroup && openText !== null) {
        if (pendingWs !== "") {
          openText.value += pendingWs;
          pendingWs = "";
        }
        openText.value += value;
        return;
      }
      flushOpen();
      const props = spanProps[tok.kind]!;
      const textNode = { type: "text" as const, value };
      out.push({
        type: "element",
        tagName: "span",
        properties: { ...props },
        children: [textNode],
      });
      if (group !== NO_MERGE_GROUP) {
        openGroup = group;
        openText = textNode;
      }
    });
    flushOpen();
    code.children = out;

    const preProps = (pre.properties ??= {});
    const cls = new Set(toClassList(preProps.className));
    cls.add(prefix);
    if (lang) {
      cls.add(`${prefix}-lang-${lang}`);
      preProps.dataLang = lang;
    }
    if (lineNumbers) {
      cls.add(`${prefix}-numbered`);
    }
    preProps.className = [...cls];

    if (blockStyle) {
      const existing = preProps.style?.trim();
      preProps.style = existing
        ? `${existing.replace(/;$/, "")};${blockStyle}`
        : blockStyle;
    }

    if (lineNumbers) {
      const lineCount = src.split("\n").length;
      const nums = Array.from({ length: lineCount }, (_, i) => i + 1).join("\n");
      const gutterProps: HastProperties = {
        className: [`${prefix}-numbers`],
        ariaHidden: "true",
      };
      if (gutterStyle) gutterProps.style = gutterStyle;
      pre.children = [
        {
          type: "element",
          tagName: "span",
          properties: gutterProps,
          children: [{ type: "text", value: nums }],
        },
        code,
      ];
    }
  }
}

export default rehypeLimn;

function findSingleCode(pre: HastElement): HastElement | null {
  let code: HastElement | null = null;
  for (const child of pre.children) {
    if (child.type === "text" && "value" in child) {
      if (child.value.trim() !== "") return null;
      continue;
    }
    if (child.type === "element" && "tagName" in child && child.tagName === "code") {
      if (code) return null;
      code = child;
      continue;
    }
    return null;
  }
  return code;
}

function extractText(node: HastNode): string {
  if (node.type === "text" && "value" in node) return node.value;
  if (!("children" in node) || !node.children) return "";
  let out = "";
  for (const child of node.children) out += extractText(child);
  return out;
}

function extractLang(className: HastProperties["className"]): string {
  for (const cls of toClassList(className)) {
    if (cls.startsWith("language-")) return cls.slice(9);
    if (cls.startsWith("lang-")) return cls.slice(5);
  }
  return "";
}

function isHspace(src: string, start: number, end: number): boolean {
  if (start >= end) return false;
  for (let i = start; i < end; i++) {
    const c = src.charCodeAt(i);
    if (c !== 32 && c !== 9) return false;
  }
  return true;
}

function toClassList(value: HastProperties["className"]): string[] {
  if (Array.isArray(value)) return value.map(String).filter(Boolean);
  if (typeof value === "string") return value.split(/\s+/).filter(Boolean);
  return [];
}
