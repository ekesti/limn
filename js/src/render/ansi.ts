import { eachSpan, type Registry } from "../engine.js";
import type { Theme } from "../theme.js";
import { KIND_COUNT, type Token, TokenKind } from "../token.js";

/** Options configuring an AnsiRenderer. */
export interface AnsiOptions {
  theme?: Theme;
  italicComments?: boolean;
}

/**
 * Reusable 24-bit ANSI truecolor renderer with precomputed escape sequences.
 * Construct once per theme configuration and call highlight() or render().
 */
export class AnsiRenderer {
  private readonly seqs: readonly string[];

  constructor(opts: AnsiOptions = {}) {
    const seqs = new Array<string>(KIND_COUNT).fill("");
    const cols = opts.theme?.tokens;
    const italicComments = Boolean(opts.italicComments);
    for (let k = 1; k < KIND_COUNT; k++) {
      const italic = italicComments && k === TokenKind.Comment;
      seqs[k] = formatANSI(cols?.[k] ?? "", italic);
    }
    this.seqs = seqs;
  }

  /** Tokenizes src using reg and returns 24-bit ANSI truecolor output. */
  highlight(reg: Registry, src: string, lang: string): string {
    let out = "";
    const seqs = this.seqs;
    eachSpan(src, reg.lookup(lang), reg, (start, end, kind) => {
      const seq = seqs[kind]!;
      const text = src.slice(start, end);
      out += seq === "" ? text : seq + text + "\x1b[0m";
    });
    return out;
  }

  /** Renders pre-computed tokens for src with 24-bit ANSI escape sequences. */
  render(src: string, tokens: readonly Token[]): string {
    let out = "";
    for (let i = 0; i < tokens.length; i++) {
      const tok = tokens[i]!;
      const seq = this.seqs[tok.kind]!;
      const text = src.slice(tok.start, tok.end);
      if (seq === "") {
        out += text;
      } else {
        out += seq + text + "\x1b[0m";
      }
    }
    return out;
  }
}

function parseHexNibble(c: number): number {
  if (c >= 48 && c <= 57) return c - 48;
  if (c >= 97 && c <= 102) return c - 87;
  if (c >= 65 && c <= 70) return c - 55;
  return -1;
}

function parseHexByte(hi: number, lo: number): number {
  const a = parseHexNibble(hi);
  const b = parseHexNibble(lo);
  if (a < 0 || b < 0) return -1;
  return (a << 4) | b;
}

function formatANSI(color: string, italic: boolean): string {
  if (color.length === 0 || color.charCodeAt(0) !== 35) {
    return italic ? "\x1b[3m" : "";
  }
  const hexLen = color.length - 1;
  let r: number;
  let g: number;
  let b: number;
  if (hexLen === 3 || hexLen === 4) {
    const r0 = parseHexNibble(color.charCodeAt(1));
    const g0 = parseHexNibble(color.charCodeAt(2));
    const b0 = parseHexNibble(color.charCodeAt(3));
    if (r0 < 0 || g0 < 0 || b0 < 0) return italic ? "\x1b[3m" : "";
    r = r0 * 17;
    g = g0 * 17;
    b = b0 * 17;
  } else if (hexLen === 6 || hexLen === 8) {
    r = parseHexByte(color.charCodeAt(1), color.charCodeAt(2));
    g = parseHexByte(color.charCodeAt(3), color.charCodeAt(4));
    b = parseHexByte(color.charCodeAt(5), color.charCodeAt(6));
    if (r < 0 || g < 0 || b < 0) return italic ? "\x1b[3m" : "";
  } else {
    return italic ? "\x1b[3m" : "";
  }
  return italic
    ? `\x1b[3;38;2;${r};${g};${b}m`
    : `\x1b[38;2;${r};${g};${b}m`;
}
