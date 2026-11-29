/** Semantic token categories emitted by limn scanners. */
export const TokenKind = {
  Plain: 0,
  Keyword: 1,
  Type: 2,
  Constant: 3,
  Number: 4,
  String: 5,
  Escape: 6,
  Comment: 7,
  Func: 8,
  Variable: 9,
  Property: 10,
  Operator: 11,
  Punctuation: 12,
  Section: 13,
  Inserted: 14,
  Deleted: 15,
  Error: 16,
} as const;

export type TokenKind = (typeof TokenKind)[keyof typeof TokenKind];

/** Total number of built-in TokenKind values. */
export const KIND_COUNT = 17;

/** Short lowercase names indexed by TokenKind. */
export const KIND_NAMES: readonly string[] = [
  "plain",
  "kwd",
  "type",
  "const",
  "num",
  "str",
  "esc",
  "cmnt",
  "func",
  "var",
  "prop",
  "oper",
  "punct",
  "section",
  "ins",
  "del",
  "err",
];

/** Returns the short lowercase name of kind (e.g. "kwd", "str"). */
export function kindName(kind: TokenKind): string {
  return KIND_NAMES[kind] ?? "plain";
}

/** Contiguous UTF-16 code-unit span [start, end) with a TokenKind. */
export interface Token {
  readonly start: number;
  readonly end: number;
  readonly kind: TokenKind;
}

/**
 * Groups tokens by '\n' line boundaries, splitting tokens that span newlines
 * and omitting the '\n' characters while preserving exact offsets into src.
 */
export function splitLines(src: string, tokens: readonly Token[]): Token[][] {
  if (src.length === 0) {
    return [];
  }
  const lines: Token[][] = [[]];
  for (let i = 0; i < tokens.length; i++) {
    const tok = tokens[i];
    let cur = tok.start < 0 ? 0 : tok.start;
    const end = tok.end > src.length ? src.length : tok.end;
    while (cur < end) {
      const nl = src.indexOf("\n", cur);
      if (nl < 0 || nl >= end) {
        lines[lines.length - 1].push({ start: cur, end, kind: tok.kind });
        break;
      }
      if (nl > cur) {
        lines[lines.length - 1].push({ start: cur, end: nl, kind: tok.kind });
      }
      lines.push([]);
      cur = nl + 1;
    }
  }
  return lines;
}
