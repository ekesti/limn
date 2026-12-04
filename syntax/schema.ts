export const LANG_GROUPS = [
  "app",
  "data",
  "docs",
  "functional",
  "js",
  "scripting",
  "shell",
  "systems",
  "web",
] as const;

export type LangGroup = (typeof LANG_GROUPS)[number];

export interface LangMeta {
  readonly name: string;
  readonly group: LangGroup;
  readonly filenames?: readonly string[];
  readonly extensions?: readonly string[];
}

/** Styled token kinds (IDs 1..16; `plain` is ID 0 and carries no theme color). */
export const STYLED_TOKEN_KEYS = [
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
] as const;

export type StyledTokenKey = (typeof STYLED_TOKEN_KEYS)[number];
export type TokenKey = "plain" | StyledTokenKey;

// Canonical TokenKind byte discriminants shared across Go, Rust, TS, and Zig.
export const TOKEN_KIND_ID: Readonly<Record<TokenKey, number>> = {
  plain: 0,
  kwd: 1,
  type: 2,
  const: 3,
  num: 4,
  str: 5,
  esc: 6,
  cmnt: 7,
  func: 8,
  var: 9,
  prop: 10,
  oper: 11,
  punct: 12,
  section: 13,
  ins: 14,
  del: 15,
  err: 16,
};

export type PatAssertKind = 0 | 1 | 2 | 3;
