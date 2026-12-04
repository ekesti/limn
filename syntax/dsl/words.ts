import type { TokenKey } from "../../tools/compiler/ir.ts";

export type WordList = string | readonly string[];

export interface WordTableSpec {
  readonly foldCase?: boolean;
  readonly kwd?: WordList;
  readonly type?: WordList;
  readonly const?: WordList;
  readonly func?: WordList;
  readonly var?: WordList;
  readonly prop?: WordList;
  readonly oper?: WordList;
  readonly punct?: WordList;
  readonly str?: WordList;
  readonly num?: WordList;
  readonly cmnt?: WordList;
  readonly esc?: WordList;
  readonly section?: WordList;
  readonly ins?: WordList;
  readonly del?: WordList;
  readonly err?: WordList;
}

/** Named word-table handle collected and indexed automatically during lowering. */
export class WordTable {
  readonly __brand = "WordTable" as const;
  readonly foldCase: boolean;
  readonly groups: ReadonlyArray<readonly [kind: TokenKey, words: string]>;

  constructor(
    foldCase: boolean,
    groups: ReadonlyArray<readonly [kind: TokenKey, words: string]>,
  ) {
    this.foldCase = foldCase;
    this.groups = groups;
  }

  /** Returns a new `WordTable` extending this one with additional word groups. */
  add(spec: Omit<WordTableSpec, "foldCase">): WordTable {
    const merged = new Map<TokenKey, string[]>();
    for (const [kind, text] of this.groups) {
      merged.set(kind, [text]);
    }
    for (const key of GROUP_KEYS) {
      const raw = spec[key as keyof Omit<WordTableSpec, "foldCase">];
      if (raw === undefined) continue;
      const text = normalizeWords(raw);
      if (text.length === 0) continue;
      let list = merged.get(key);
      if (!list) {
        list = [];
        merged.set(key, list);
      }
      list.push(text);
    }
    const nextSpec: Record<string, unknown> = { foldCase: this.foldCase };
    for (const key of GROUP_KEYS) {
      const list = merged.get(key);
      if (list?.length) nextSpec[key] = list.join(" ");
    }
    return words(nextSpec as WordTableSpec);
  }
}

const GROUP_KEYS: readonly TokenKey[] = [
  "kwd",
  "type",
  "const",
  "func",
  "var",
  "prop",
  "oper",
  "punct",
  "str",
  "num",
  "cmnt",
  "esc",
  "section",
  "ins",
  "del",
  "err",
];

function normalizeWords(list: WordList): string {
  return typeof list === "string" ? list.trim() : list.join(" ").trim();
}

/** Defines a reusable keyword/type/constant lookup table for `ident()` and `classify()`. */
export function words(spec: WordTableSpec): WordTable {
  const groups: Array<readonly [TokenKey, string]> = [];
  const seen = new Map<string, TokenKey>();
  for (const key of GROUP_KEYS) {
    const raw = spec[key as keyof Omit<WordTableSpec, "foldCase">];
    if (raw === undefined) continue;
    const text = normalizeWords(raw);
    if (text.length === 0) continue;
    for (const w of text.split(/\s+/)) {
      const k = spec.foldCase ? w.toLowerCase() : w;
      const prev = seen.get(k);
      if (prev !== undefined) {
        throw new Error(`duplicate word ${JSON.stringify(w)} in groups ${prev} and ${key}`);
      }
      seen.set(k, key);
    }
    groups.push([key, text]);
  }
  return new WordTable(!!spec.foldCase, groups);
}
