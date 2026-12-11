import { eachSpan, type Registry } from "../engine.js";
import { FontStyle, type Theme } from "../theme.js";
import { KIND_COUNT, kindName, type Token, TokenKind } from "../token.js";

/** Outer element emitted by HtmlRenderer. */
export type HtmlWrapper = "pre" | "code" | "none";

/** Options configuring an HtmlRenderer. */
export interface HtmlOptions {
  theme?: Theme;
  classes?: boolean;
  classPrefix?: string;
  wrapper?: HtmlWrapper;
  lineNumbers?: boolean;
}

const NO_MERGE_GROUP = 0xff;

/**
 * Reusable HTML renderer with precomputed per-token open tags.
 * Construct once per theme/style configuration and call highlight() or render().
 */
export class HtmlRenderer {
  private readonly prefix: string;
  private readonly wrapper: HtmlWrapper;
  private readonly lineNumbers: boolean;
  private readonly openTags: readonly string[];
  private readonly mergeGroups: Uint8Array;
  private readonly blockStyle: string;
  private readonly gutterStyle: string;

  constructor(opts: HtmlOptions = {}) {
    const prefix =
      opts.classPrefix && opts.classPrefix !== "" ? opts.classPrefix : "limn";
    const classes = Boolean(opts.classes);
    const wrapper: HtmlWrapper = opts.wrapper ?? "pre";
    const lineNumbers = Boolean(opts.lineNumbers) && wrapper === "pre";

    this.prefix = prefix;
    this.wrapper = wrapper;
    this.lineNumbers = lineNumbers;
    const { tags, groups } = buildOpenTags(prefix, classes, opts.theme);
    this.openTags = tags;
    this.mergeGroups = groups;
    this.blockStyle =
      !classes && wrapper !== "none"
        ? buildBlockStyle(opts.theme, wrapper, lineNumbers)
        : "";
    this.gutterStyle =
      !classes && lineNumbers ? buildGutterStyle(opts.theme) : "";
  }

  /** Tokenizes src using reg and returns HTML markup. */
  highlight(reg: Registry, src: string, lang: string): string {
    return this.renderBody(src, lang, (emit) => {
      eachSpan(src, reg.lookup(lang), reg, emit);
    });
  }

  /** Renders pre-computed tokens for src as HTML markup. */
  render(src: string, tokens: readonly Token[], lang = ""): string {
    return this.renderBody(src, lang, (emit) => {
      for (let i = 0; i < tokens.length; i++) {
        const tok = tokens[i]!;
        emit(tok.start, tok.end, tok.kind);
      }
    });
  }

  private renderBody(
    src: string,
    lang: string,
    feed: (emit: (start: number, end: number, kind: TokenKind) => void) => void,
  ): string {
    let out = this.buildOpen(src, lang);
    const openTags = this.openTags;
    const mergeGroups = this.mergeGroups;
    const n = src.length;
    let escPos = 0;
    let nextAmp = indexOfOrLen(src, "&", 0, n);
    let nextLt = indexOfOrLen(src, "<", 0, n);
    let nextGt = indexOfOrLen(src, ">", 0, n);
    let nextEsc = nextAmp < nextLt ? (nextAmp < nextGt ? nextAmp : nextGt) : nextLt < nextGt ? nextLt : nextGt;
    let openGroup = 0;
    let wsStart = 0;
    let wsEnd = 0;

    const flush = (): void => {
      if (openGroup === 0) return;
      out += "</span>";
      if (wsStart < wsEnd) {
        out += src.slice(wsStart, wsEnd);
        wsStart = wsEnd = 0;
      }
      openGroup = 0;
    };

    feed((start, end, kind) => {
      if (start >= end) return;
      const group = mergeGroups[kind]!;
      if (group === 0) {
        if (openGroup !== 0 && isHspace(src, start, end)) {
          if (wsStart === wsEnd) {
            wsStart = start;
            wsEnd = end;
            return;
          }
          if (wsEnd === start) {
            wsEnd = end;
            return;
          }
        }
        flush();
      } else if (group === openGroup) {
        if (wsStart < wsEnd) {
          out += src.slice(wsStart, wsEnd);
          wsStart = wsEnd = 0;
        }
      } else {
        flush();
        out += openTags[kind]!;
        if (group !== NO_MERGE_GROUP) {
          openGroup = group;
        }
      }

      if (start >= escPos && end <= nextEsc) {
        out += src.slice(start, end);
      } else {
        out += escapeHTML(src.slice(start, end));
        if (start >= escPos) {
          escPos = end;
          if (nextAmp < end) nextAmp = indexOfOrLen(src, "&", end, n);
          if (nextLt < end) nextLt = indexOfOrLen(src, "<", end, n);
          if (nextGt < end) nextGt = indexOfOrLen(src, ">", end, n);
          nextEsc = nextAmp < nextLt ? (nextAmp < nextGt ? nextAmp : nextGt) : nextLt < nextGt ? nextLt : nextGt;
        }
      }
      if (group === NO_MERGE_GROUP) {
        out += "</span>";
      }
    });

    flush();
    return out + this.buildClose();
  }

  private buildOpen(src: string, lang: string): string {
    if (this.wrapper === "none") {
      return "";
    }
    const tag = this.wrapper === "code" ? "code" : "pre";
    let out = `<${tag} class="${this.prefix}`;
    if (lang !== "") {
      out += ` ${this.prefix}-lang-${escapeAttr(lang)}`;
    }
    if (this.lineNumbers) {
      out += ` ${this.prefix}-numbered`;
    }
    out += '"';
    if (lang !== "") {
      out += ` data-lang="${escapeAttr(lang)}"`;
    }
    if (this.blockStyle !== "") {
      out += ` style="${this.blockStyle}"`;
    }
    out += ">";

    if (this.wrapper === "pre") {
      if (this.lineNumbers) {
        let lines = 1;
        let pos = 0;
        while ((pos = src.indexOf("\n", pos)) >= 0) {
          lines++;
          pos++;
        }
        out += this.buildGutter(lines);
      }
      out += "<code>";
    }
    return out;
  }

  private buildClose(): string {
    if (this.wrapper === "pre") return "</code></pre>";
    if (this.wrapper === "code") return "</code>";
    return "";
  }

  private buildGutter(lines: number): string {
    let out = `<span class="${this.prefix}-numbers" aria-hidden="true"`;
    if (this.gutterStyle !== "") {
      out += ` style="${this.gutterStyle}"`;
    }
    out += ">";
    for (let i = 1; i <= lines; i++) {
      if (i > 1) out += "\n";
      out += String(i);
    }
    return out + "</span>";
  }
}

function isHspace(src: string, start: number, end: number): boolean {
  if (start >= end) return false;
  for (let i = start; i < end; i++) {
    const c = src.charCodeAt(i);
    if (c !== 32 && c !== 9) return false;
  }
  return true;
}

function buildOpenTags(
  prefix: string,
  classes: boolean,
  theme: Theme | undefined,
): { tags: string[]; groups: Uint8Array } {
  const tags = new Array<string>(KIND_COUNT).fill("");
  const groups = new Uint8Array(KIND_COUNT);
  const cols = theme?.tokens;
  const styles = theme?.styles;
  for (let k = 1; k < KIND_COUNT; k++) {
    const kind = k as TokenKind;
    if (classes) {
      tags[k] = `<span class="${prefix}-${kindName(kind)}">`;
      groups[k] = k;
      continue;
    }
    const col = cols?.[k] ?? "";
    const style = styles?.[k] ?? 0;
    if (col === "" && style === 0) {
      continue;
    }
    const parts: string[] = [];
    if (col !== "") parts.push(`color:${col}`);
    if (style & FontStyle.Bold) parts.push("font-weight:bold");
    if (style & FontStyle.Italic) parts.push("font-style:italic");
    if (style & FontStyle.Underline) parts.push("text-decoration:underline");
    const tag = `<span style="${parts.join(";")}">`;
    tags[k] = tag;
    if (style & FontStyle.Underline) {
      groups[k] = NO_MERGE_GROUP;
      continue;
    }
    let grp = k;
    for (let j = 1; j < k; j++) {
      if (groups[j] !== 0 && groups[j] !== NO_MERGE_GROUP && tags[j] === tag) {
        grp = groups[j]!;
        break;
      }
    }
    groups[k] = grp;
  }
  return { tags, groups };
}

function buildBlockStyle(
  theme: Theme | undefined,
  wrapper: HtmlWrapper,
  lineNumbers: boolean,
): string {
  const parts: string[] = [];
  if (wrapper === "pre") {
    if (lineNumbers) parts.push("display:flex");
    parts.push("white-space:pre", "overflow:auto");
  }
  if (theme !== undefined) {
    if (theme.scheme) parts.push(`color-scheme:${theme.scheme}`);
    if (theme.bg !== "") parts.push(`background:${theme.bg}`);
    if (theme.fg !== "") parts.push(`color:${theme.fg}`);
  }
  return parts.join(";");
}

function buildGutterStyle(theme: Theme | undefined): string {
  let s = "padding-right:1em;text-align:right;user-select:none";
  if (theme !== undefined) {
    const col = themeNumColor(theme);
    if (col !== "") s += `;color:${col}`;
  }
  return s;
}

function themeNumColor(theme: Theme): string {
  return theme.numbers !== ""
    ? theme.numbers
    : (theme.tokens[TokenKind.Comment] ?? "");
}

/** Generates stylesheet rules for theme matching HtmlRenderer with classes: true. */
export function css(theme: Theme | undefined, prefix = ""): string {
  if (theme === undefined) {
    return "";
  }
  const p = prefix === "" ? "limn" : prefix;
  let out = "";
  if (theme.scheme || theme.bg !== "" || theme.fg !== "") {
    out += `.${p} {`;
    if (theme.scheme) out += ` color-scheme: ${theme.scheme};`;
    if (theme.bg !== "") out += ` background: ${theme.bg};`;
    if (theme.fg !== "") out += ` color: ${theme.fg};`;
    out += " }\n";
  }
  const num = themeNumColor(theme);
  if (num !== "") {
    out += `.${p}-numbers { color: ${num}; }\n`;
  }
  for (let k = 1; k < KIND_COUNT; k++) {
    const kind = k as TokenKind;
    const col = theme.tokens[k] ?? "";
    const style = theme.styles?.[k] ?? 0;
    if (col === "" && style === 0) {
      continue;
    }
    out += `.${p}-${kindName(kind)} {`;
    if (col !== "") out += ` color: ${col};`;
    if (style & FontStyle.Bold) out += " font-weight: bold;";
    if (style & FontStyle.Italic) out += " font-style: italic;";
    if (style & FontStyle.Underline) out += " text-decoration: underline;";
    out += " }\n";
  }
  return out;
}

/** Generates --<prefix>-* CSS custom property declarations for theme. */
export function cssVars(theme: Theme | undefined, prefix = ""): string {
  if (theme === undefined) {
    return "";
  }
  const p = prefix === "" ? "limn" : prefix;
  let out = "";
  if (theme.bg !== "") out += `--${p}-bg: ${theme.bg};\n`;
  if (theme.fg !== "") out += `--${p}-fg: ${theme.fg};\n`;
  const num = themeNumColor(theme);
  if (num !== "") out += `--${p}-numbers: ${num};\n`;
  for (let k = 1; k < KIND_COUNT; k++) {
    const col = theme.tokens[k] ?? "";
    if (col === "") continue;
    out += `--${p}-${kindName(k as TokenKind)}: ${col};\n`;
  }
  return out;
}

/**
 * Generates stylesheet rules referencing `--<prefix>-*` CSS custom properties
 * emitted by `cssVars`. Pairs with `HtmlRenderer` in `classes: true` mode for
 * zero-boilerplate light/dark or dynamic theme switching.
 */
export function cssVarRules(prefix = ""): string {
  const p = prefix === "" ? "limn" : prefix;
  let out = `.${p} { background: var(--${p}-bg); color: var(--${p}-fg); }\n`;
  out += `.${p}-numbers { color: var(--${p}-numbers); }\n`;
  for (let k = 1; k < KIND_COUNT; k++) {
    const kind = k as TokenKind;
    const name = kindName(kind);
    out +=
      kind === TokenKind.Comment
        ? `.${p}-${name} { color: var(--${p}-${name}); font-style: italic; }\n`
        : `.${p}-${name} { color: var(--${p}-${name}); }\n`;
  }
  return out;
}

function indexOfOrLen(src: string, needle: string, from: number, n: number): number {
  const i = src.indexOf(needle, from);
  return i >= 0 ? i : n;
}

function escapeHTML(s: string): string {
  let out = "";
  let last = 0;
  for (let i = 0; i < s.length; i++) {
    const ch = s.charCodeAt(i);
    if (ch > 62) continue;
    let rep: string;
    if (ch === 38) rep = "&amp;";
    else if (ch === 60) rep = "&lt;";
    else if (ch === 62) rep = "&gt;";
    else continue;
    out += s.slice(last, i) + rep;
    last = i + 1;
  }
  return last === 0 ? s : out + s.slice(last);
}

function escapeAttr(s: string): string {
  let out = "";
  let last = 0;
  for (let i = 0; i < s.length; i++) {
    const ch = s.charCodeAt(i);
    let rep: string;
    if (ch === 38) rep = "&amp;";
    else if (ch === 60) rep = "&lt;";
    else if (ch === 62) rep = "&gt;";
    else if (ch === 34) rep = "&#34;";
    else continue;
    out += s.slice(last, i) + rep;
    last = i + 1;
  }
  return last === 0 ? s : out + s.slice(last);
}
