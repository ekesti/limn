import { type Registry, tokenize } from "../engine.js";
import type { Theme } from "../theme/index.js";
import { KIND_COUNT, kindName, type Token, TokenKind } from "../token.js";

const DEFAULT_FONT =
  "normal 15px ui-monospace,SFMono-Regular,Menlo,Monaco,Consolas,monospace";

/** Options configuring HTML rendering. */
export interface HtmlOptions {
  lang?: string;
  theme?: Theme;
  classes?: boolean;
  classPrefix?: string;
  inline?: boolean;
  hideLineNumbers?: boolean;
}

/** Tokenizes src using reg and returns self-contained HTML markup. */
export function html(
  reg: Registry,
  src: string,
  opts: HtmlOptions = {},
): string {
  const lang = opts.lang ?? "";
  const toks = tokenize(src, reg.lookup(lang), reg);
  return htmlTokens(src, toks, opts);
}

/** Renders pre-computed tokens for src as self-contained HTML markup. */
export function htmlTokens(
  src: string,
  tokens: readonly Token[],
  opts: HtmlOptions = {},
): string {
  const lang = opts.lang && opts.lang !== "" ? opts.lang : "plain";
  const prefix =
    opts.classPrefix && opts.classPrefix !== "" ? opts.classPrefix : "limn";
  const inline = Boolean(opts.inline);
  const multiline = !inline && src.includes("\n");
  const lineNumbers = !opts.hideLineNumbers;
  const classes = Boolean(opts.classes);

  const mode = inline ? "inline" : multiline ? "multiline" : "oneline";
  const tag = inline ? "code" : "div";

  const openTags = buildOpenTags(prefix, classes, opts.theme);
  const escLang = escapeAttr(lang);

  let out = `<${tag} class="${prefix} ${prefix}-lang-${escLang} ${prefix}-${mode}" data-lang="${escLang}"`;
  if (!classes) {
    out += ` style="${buildBlockStyle(opts.theme, mode)}"`;
  }
  out += ">";

  if (multiline) {
    out += classes
      ? `<div class="${prefix}-scroll">`
      : '<div style="display:flex;overflow:auto">';
    if (lineNumbers) {
      let lines = 1;
      let pos = 0;
      while ((pos = src.indexOf("\n", pos)) >= 0) {
        lines++;
        pos++;
      }
      out += buildGutter(lines, prefix, classes, opts.theme);
    }
    out += classes
      ? `<div class="${prefix}-code">`
      : '<div style="flex:1;outline:none">';
  }

  for (let i = 0; i < tokens.length; i++) {
    const tok = tokens[i];
    const text = src.slice(tok.start, tok.end);
    const open = openTags[tok.kind];
    if (open === "") {
      out += escapeHTML(text);
    } else {
      out += open + escapeHTML(text) + "</span>";
    }
  }

  if (multiline) {
    out += "</div></div>";
  }
  out += `</${tag}>`;
  return out;
}

function buildOpenTags(
  prefix: string,
  classes: boolean,
  theme: Theme | undefined,
): string[] {
  const tags = new Array<string>(KIND_COUNT).fill("");
  const cols = theme?.tokens;
  for (let k = 1; k < KIND_COUNT; k++) {
    const kind = k as TokenKind;
    if (classes) {
      tags[k] = `<span class="${prefix}-${kindName(kind)}">`;
      continue;
    }
    const col = cols?.[k] ?? "";
    if (col === "" && kind !== TokenKind.Comment) {
      continue;
    }
    if (col !== "") {
      tags[k] =
        kind === TokenKind.Comment
          ? `<span style="color:${col};font-style:italic">`
          : `<span style="color:${col}">`;
    } else {
      tags[k] = '<span style="font-style:italic">';
    }
  }
  return tags;
}

function buildBlockStyle(theme: Theme | undefined, mode: string): string {
  let s = `white-space:pre;box-sizing:border-box;max-width:min(100%,100vw);font:${DEFAULT_FONT};line-height:1.5;`;
  if (theme !== undefined) {
    if (theme.scheme) s += `color-scheme:${theme.scheme};`;
    if (theme.bg !== "") s += `background:${theme.bg};`;
    if (theme.fg !== "") s += `color:${theme.fg};`;
  }
  if (mode === "inline") {
    return (
      s + "display:inline-block;margin:0;padding:2px 5px;border-radius:5px"
    );
  }
  if (mode === "oneline") {
    return s + "margin:10px 0;padding:12px 10px;border-radius:10px";
  }
  return s + "margin:10px 0;padding:20px 16px;border-radius:10px";
}

function buildGutter(
  lines: number,
  prefix: string,
  classes: boolean,
  theme: Theme | undefined,
): string {
  let out = `<div class="${prefix}-numbers"`;
  if (!classes) {
    const col = theme ? themeNumColor(theme) || "inherit" : "inherit";
    out += ` style="padding-left:5px;padding-right:12px;text-align:right;opacity:0.5;user-select:none;color:${col}"`;
  }
  out += ">";
  for (let i = 1; i <= lines; i++) {
    out += `<div>${i}</div>`;
  }
  return out + "</div>";
}

function themeNumColor(theme: Theme): string {
  return theme.numbers !== ""
    ? theme.numbers
    : (theme.tokens[TokenKind.Comment] ?? "");
}

/** Generates stylesheet rules for theme matching html(..., { classes: true }). */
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
    if (col === "" && kind !== TokenKind.Comment) {
      continue;
    }
    out += `.${p}-${kindName(kind)} {`;
    if (col !== "") out += ` color: ${col};`;
    if (kind === TokenKind.Comment) out += " font-style: italic;";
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

function escapeHTML(s: string): string {
  let out = "";
  let last = 0;
  for (let i = 0; i < s.length; i++) {
    const ch = s.charCodeAt(i);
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
