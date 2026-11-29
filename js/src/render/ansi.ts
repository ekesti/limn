import { type Registry, tokenize } from "../engine.js";
import type { Theme } from "../theme/index.js";
import { KIND_COUNT, type Token } from "../token.js";

/** Tokenizes src using reg and highlights it with 24-bit ANSI truecolor escape sequences. */
export function ansi(
  reg: Registry,
  src: string,
  lang: string,
  theme: Theme | undefined,
): string {
  const toks = tokenize(src, reg.lookup(lang), reg);
  return ansiTokens(src, toks, theme);
}

/** Renders pre-computed tokens for src with 24-bit ANSI escape sequences. */
export function ansiTokens(
  src: string,
  tokens: readonly Token[],
  theme: Theme | undefined,
): string {
  const seqs = new Array<string>(KIND_COUNT).fill("");
  if (theme !== undefined) {
    for (let k = 1; k < KIND_COUNT; k++) {
      seqs[k] = hexToANSI(theme.tokens[k] ?? "");
    }
  }
  let out = "";
  for (let i = 0; i < tokens.length; i++) {
    const tok = tokens[i];
    const seq = seqs[tok.kind];
    const text = src.slice(tok.start, tok.end);
    if (seq === "") {
      out += text;
    } else {
      out += seq + text + "\x1b[0m";
    }
  }
  return out;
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

function hexToANSI(color: string): string {
  if (color.length === 0 || color.charCodeAt(0) !== 35) {
    return "";
  }
  const hexLen = color.length - 1;
  let r: number;
  let g: number;
  let b: number;
  if (hexLen === 3 || hexLen === 4) {
    const r0 = parseHexNibble(color.charCodeAt(1));
    const g0 = parseHexNibble(color.charCodeAt(2));
    const b0 = parseHexNibble(color.charCodeAt(3));
    if (r0 < 0 || g0 < 0 || b0 < 0) return "";
    r = r0 * 17;
    g = g0 * 17;
    b = b0 * 17;
  } else if (hexLen === 6 || hexLen === 8) {
    r = parseHexByte(color.charCodeAt(1), color.charCodeAt(2));
    g = parseHexByte(color.charCodeAt(3), color.charCodeAt(4));
    b = parseHexByte(color.charCodeAt(5), color.charCodeAt(6));
    if (r < 0 || g < 0 || b < 0) return "";
  } else {
    return "";
  }
  return `\x1b[38;2;${r};${g};${b}m`;
}
