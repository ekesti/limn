import { Cursor, emitCommentWithTodo, isIdentCont } from "../cursor.js";
import { type Emitter, Grammar } from "../engine.js";
import { TokenKind } from "../token.js";
import { onceGrammar } from "./code.js";

interface MarkupConfig {
  readonly htmlMode?: boolean;
  readonly xmlMode?: boolean;
  readonly mustacheJS?: boolean;
  readonly braceExprJS?: boolean;
  readonly svelteBlocks?: boolean;
  readonly frontmatter?: boolean;
  readonly directives?: boolean;
}

function hasFoldPrefix(s: string, pos: number, p: string): boolean {
  if (s.length - pos < p.length) return false;
  for (let i = 0; i < p.length; i++) {
    let a = s.charCodeAt(pos + i);
    let b = p.charCodeAt(i);
    if (a >= 65 && a <= 90) a += 32;
    if (b >= 65 && b <= 90) b += 32;
    if (a !== b) return false;
  }
  return true;
}

function findClosingTagFold(
  src: string,
  start: number,
  closePrefix: string,
): number {
  const limit = src.length - closePrefix.length;
  for (let i = start; i < limit; i++) {
    if (
      src.charCodeAt(i) === 60 &&
      src.charCodeAt(i + 1) === 47 &&
      hasFoldPrefix(src, i, closePrefix)
    ) {
      const after = i + closePrefix.length;
      if (after < src.length) {
        const ch = src.charCodeAt(after);
        if (ch === 62 || ch === 32 || ch === 9 || ch === 10) return i;
      }
    }
  }
  return -1;
}

function isMarkupNameStart(c: number): boolean {
  return (c >= 97 && c <= 122) || (c >= 65 && c <= 90) || c === 95;
}

function isMarkupNameCont(c: number): boolean {
  return (
    isMarkupNameStart(c) ||
    (c >= 48 && c <= 57) ||
    c === 45 ||
    c === 58 ||
    c === 46
  );
}

function isAttrStop(c: number): boolean {
  return (
    c === 32 ||
    c === 9 ||
    c === 10 ||
    c === 13 ||
    c === 61 ||
    c === 62 ||
    c === 47 ||
    c === 123
  );
}

function isDirectiveAttr(name: string): boolean {
  if (
    name.startsWith("v-") ||
    name.startsWith("on:") ||
    name.startsWith("bind:") ||
    name.startsWith("use:") ||
    name.startsWith("class:") ||
    name.startsWith("client:") ||
    name.startsWith("set:") ||
    name.startsWith("is:")
  ) {
    return true;
  }
  const c0 = name.charCodeAt(0);
  return c0 === 58 || c0 === 64 || c0 === 35;
}

function scanHTMLTag(
  src: string,
  pos: number,
  cfg: MarkupConfig,
  e: Emitter,
): number {
  const n = src.length;
  if (pos + 1 >= n) return pos + 1;
  const cur = new Cursor(src, pos);
  const isClose = src.charCodeAt(pos + 1) === 47;
  if (isClose) {
    if (pos + 2 >= n || !isMarkupNameStart(src.charCodeAt(pos + 2)))
      return pos + 1;
    e.emit(pos, pos + 2, TokenKind.Punctuation);
    cur.pos += 2;
  } else {
    if (!isMarkupNameStart(src.charCodeAt(pos + 1))) return pos + 1;
    e.emit(pos, pos + 1, TokenKind.Punctuation);
    cur.pos++;
  }

  const tagStart = cur.pos;
  while (cur.pos < n && isMarkupNameCont(src.charCodeAt(cur.pos))) cur.pos++;
  const tagName = src.slice(tagStart, cur.pos);
  const tagC0 = tagName.charCodeAt(0);
  e.emit(
    tagStart,
    cur.pos,
    tagC0 >= 65 && tagC0 <= 90 ? TokenKind.Type : TokenKind.Keyword,
  );

  let langAttr = "";
  let selfClosing = false;

  while (cur.pos < n) {
    cur.skipWhitespace();
    if (cur.eof()) return cur.pos;
    if (cur.hasPrefix("/>")) {
      e.emit(cur.pos, cur.pos + 2, TokenKind.Punctuation);
      cur.pos += 2;
      selfClosing = true;
      break;
    }
    if (cur.peek() === 62) {
      e.emit(cur.pos, cur.pos + 1, TokenKind.Punctuation);
      cur.pos++;
      break;
    }
    if (cfg.braceExprJS && cur.peek() === 123) {
      const openPos = cur.pos;
      e.emit(openPos, openPos + 1, TokenKind.Punctuation);
      cur.pos++;
      const closed = cur.scanBalanced(123, 125, true);
      const exprEnd = closed ? cur.pos - 1 : cur.pos;
      e.embed(src, openPos + 1, exprEnd, e.lookup("js"), TokenKind.Plain);
      if (closed) e.emit(exprEnd, cur.pos, TokenKind.Punctuation);
      continue;
    }

    const attrStart = cur.pos;
    while (cur.pos < n && !isAttrStop(src.charCodeAt(cur.pos))) cur.pos++;
    if (cur.pos === attrStart) {
      cur.pos++;
      continue;
    }
    const attrName = src.slice(attrStart, cur.pos);
    e.emit(
      attrStart,
      cur.pos,
      cfg.directives && isDirectiveAttr(attrName)
        ? TokenKind.Keyword
        : TokenKind.Property,
    );

    cur.skipWhitespace();
    if (cur.peek() !== 61) continue;
    e.emit(cur.pos, cur.pos + 1, TokenKind.Operator);
    cur.pos++;
    cur.skipWhitespace();

    const q = cur.peek();
    if (q === 34 || q === 39) {
      const vs = cur.pos;
      cur.scanQuoted(q, false, false);
      e.emit(vs, cur.pos, TokenKind.String);
      if (attrName.toLowerCase() === "lang" && cur.pos - vs >= 2) {
        langAttr = src.slice(vs + 1, cur.pos - 1).trim();
      }
    } else if (q === 123) {
      if (cfg.braceExprJS || cfg.directives) {
        const openPos = cur.pos;
        e.emit(openPos, openPos + 1, TokenKind.Punctuation);
        cur.pos++;
        const closed = cur.scanBalanced(123, 125, true);
        const exprEnd = closed ? cur.pos - 1 : cur.pos;
        e.embed(src, openPos + 1, exprEnd, e.lookup("js"), TokenKind.Plain);
        if (closed) e.emit(exprEnd, cur.pos, TokenKind.Punctuation);
      }
    } else {
      const vs = cur.pos;
      while (cur.pos < n) {
        const c = src.charCodeAt(cur.pos);
        if (c === 32 || c === 9 || c === 10 || c === 62) break;
        cur.pos++;
      }
      if (cur.pos > vs) e.emit(vs, cur.pos, TokenKind.String);
    }
  }

  if (cfg.htmlMode && !isClose && !selfClosing) {
    let closeTag = "";
    let subLang = "";
    const tagLower = tagName.toLowerCase();
    const attrLower = langAttr.toLowerCase();
    if (tagLower === "script") {
      closeTag = "</script";
      subLang = attrLower === "ts" || attrLower === "typescript" ? "ts" : "js";
    } else if (tagLower === "style") {
      closeTag = "</style";
      subLang =
        attrLower === "scss" || attrLower === "sass" || attrLower === "less"
          ? "scss"
          : "css";
    }
    if (closeTag !== "") {
      const sub = e.lookup(subLang);
      const bodyStart = cur.pos;
      const closeStart = findClosingTagFold(src, bodyStart, closeTag);
      if (closeStart >= bodyStart) {
        e.embed(src, bodyStart, closeStart, sub, TokenKind.Plain);
        return closeStart;
      }
      e.embed(src, bodyStart, n, sub, TokenKind.Plain);
      return n;
    }
  }

  return cur.pos;
}

function scanMarkup(src: string, cfg: MarkupConfig, e: Emitter): void {
  const n = src.length;
  let i = 0;

  if (
    cfg.frontmatter &&
    src.startsWith("---") &&
    (n === 3 || src.charCodeAt(3) === 10 || src.charCodeAt(3) === 13)
  ) {
    e.emit(0, 3, TokenKind.Section);
    let bodyStart = 3;
    if (bodyStart < n && src.charCodeAt(bodyStart) === 13) bodyStart++;
    if (bodyStart < n && src.charCodeAt(bodyStart) === 10) bodyStart++;
    const closeIdx = src.indexOf("\n---", bodyStart);
    if (closeIdx >= 0) {
      const bodyEnd = closeIdx + 1;
      e.embed(src, bodyStart, bodyEnd, e.lookup("ts"), TokenKind.Plain);
      e.emit(bodyEnd, bodyEnd + 3, TokenKind.Section);
      i = bodyEnd + 3;
    } else {
      e.embed(src, bodyStart, n, e.lookup("ts"), TokenKind.Plain);
      return;
    }
  }

  while (i < n && !e.stopped()) {
    const ch = src.charCodeAt(i);
    if (
      cfg.mustacheJS &&
      ch === 123 &&
      i + 1 < n &&
      src.charCodeAt(i + 1) === 123
    ) {
      e.emit(i, i + 2, TokenKind.Punctuation);
      const exprStart = i + 2;
      const closeIdx = src.indexOf("}}", exprStart);
      if (closeIdx >= 0) {
        e.embed(src, exprStart, closeIdx, e.lookup("js"), TokenKind.Plain);
        e.emit(closeIdx, closeIdx + 2, TokenKind.Punctuation);
        i = closeIdx + 2;
        continue;
      }
      const tagIdx = src.indexOf("</", exprStart);
      const exprEnd = tagIdx >= 0 ? tagIdx : n;
      e.embed(src, exprStart, exprEnd, e.lookup("js"), TokenKind.Plain);
      i = exprEnd;
      continue;
    } else if (cfg.braceExprJS && ch === 123) {
      const cur = new Cursor(src, i + 1);
      const closed = cur.scanBalanced(123, 125, true);
      const exprEnd = closed ? cur.pos - 1 : cur.pos;
      const b1 = i + 1 < exprEnd ? src.charCodeAt(i + 1) : 0;
      if (
        cfg.svelteBlocks &&
        (b1 === 35 || b1 === 58 || b1 === 47 || b1 === 64)
      ) {
        e.emit(i, i + 1, TokenKind.Punctuation);
        const kwStart = i + 1;
        let kwEnd = kwStart + 1;
        while (kwEnd < exprEnd && isIdentCont(src.charCodeAt(kwEnd))) kwEnd++;
        e.emit(kwStart, kwEnd, TokenKind.Keyword);
        e.embed(src, kwEnd, exprEnd, e.lookup("js"), TokenKind.Plain);
        if (closed) e.emit(exprEnd, cur.pos, TokenKind.Punctuation);
      } else {
        e.emit(i, i + 1, TokenKind.Punctuation);
        e.embed(src, i + 1, exprEnd, e.lookup("js"), TokenKind.Plain);
        if (closed) e.emit(exprEnd, cur.pos, TokenKind.Punctuation);
      }
      i = cur.pos;
    } else if (ch === 38) {
      let end = i + 1;
      while (end < n && end < i + 12) {
        const b = src.charCodeAt(end);
        if (isIdentCont(b) || b === 35) end++;
        else break;
      }
      if (end > i + 1 && end < n && src.charCodeAt(end) === 59) {
        e.emit(i, end + 1, TokenKind.Escape);
        i = end + 1;
      } else {
        i++;
      }
    } else if (ch === 60) {
      if (src.startsWith("<!--", i)) {
        const idx = src.indexOf("-->", i + 4);
        const end = idx >= 0 ? idx + 3 : n;
        emitCommentWithTodo(src, i, end, e);
        i = end;
        continue;
      }
      if (cfg.xmlMode && src.startsWith("<![CDATA[", i)) {
        e.emit(i, i + 9, TokenKind.Keyword);
        const idx = src.indexOf("]]>", i + 9);
        if (idx >= 0) {
          e.emit(idx, idx + 3, TokenKind.Keyword);
          i = idx + 3;
        } else {
          i = n;
        }
        continue;
      }
      if (src.startsWith("<!", i) || src.startsWith("<?", i)) {
        let end = i + 2;
        while (end < n && src.charCodeAt(end) !== 62) end++;
        if (end < n) end++;
        e.emit(i, end, TokenKind.Section);
        i = end;
        continue;
      }
      i = scanHTMLTag(src, i, cfg, e);
    } else {
      i++;
    }
  }
}

/** Returns the HTML grammar. */
export const html: () => Grammar = /*@__PURE__*/ onceGrammar(
  () =>
    new Grammar(
      "html",
      (src, e) => scanMarkup(src, { htmlMode: true }, e),
      "htm",
    ),
);

/** Returns the XML / SVG / plist grammar. */
export const xml: () => Grammar = /*@__PURE__*/ onceGrammar(
  () =>
    new Grammar(
      "xml",
      (src, e) => scanMarkup(src, { xmlMode: true }, e),
      "svg",
      "plist",
    ),
);

/** Returns the Vue SFC grammar. */
export const vue: () => Grammar = /*@__PURE__*/ onceGrammar(
  () =>
    new Grammar("vue", (src, e) =>
      scanMarkup(
        src,
        { htmlMode: true, mustacheJS: true, directives: true },
        e,
      ),
    ),
);

/** Returns the Svelte component grammar. */
export const svelte: () => Grammar = /*@__PURE__*/ onceGrammar(
  () =>
    new Grammar("svelte", (src, e) =>
      scanMarkup(
        src,
        {
          htmlMode: true,
          braceExprJS: true,
          svelteBlocks: true,
          directives: true,
        },
        e,
      ),
    ),
);

/** Returns the Astro component grammar. */
export const astro: () => Grammar = /*@__PURE__*/ onceGrammar(
  () =>
    new Grammar("astro", (src, e) =>
      scanMarkup(
        src,
        {
          htmlMode: true,
          frontmatter: true,
          braceExprJS: true,
          directives: true,
        },
        e,
      ),
    ),
);
