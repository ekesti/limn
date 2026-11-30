import { describe, expect, test } from "bun:test";
import {
  Cursor,
  emitCommentWithTodo,
  hasCallParen,
  isDigit,
  isIdentCont,
  isIdentStart,
  scanNumber,
} from "../src/cursor.js";
import {
  eachToken,
  eachTokenWhile,
  Grammar,
  Registry,
  splitLines,
  type Token,
  TokenKind,
  tokenize,
  tokenizeInto,
  WordTable,
} from "../src/index.js";
import { detect, detectIn } from "../src/detect.js";
import { all, c, go, js } from "../src/lang.js";

function assertValidPartition(
  label: string,
  src: string,
  toks: readonly Token[],
): void {
  if (src.length === 0) {
    expect(toks.length, `${label}: expected 0 tokens for empty input`).toBe(0);
    return;
  }
  let prevEnd = 0;
  for (let i = 0; i < toks.length; i++) {
    const tok = toks[i]!;
    expect(tok.start, `${label}: invalid span token[${i}]`).toBeLessThan(
      tok.end,
    );
    expect(tok.start, `${label}: gap/overlap at token[${i}]`).toBe(prevEnd);
    expect(tok.end, `${label}: out of bounds token[${i}]`).toBeLessThanOrEqual(
      src.length,
    );
    if (i > 0) {
      expect(
        tok.kind,
        `${label}: uncoalesced adjacent same-kind tokens at ${i}`,
      ).not.toBe(toks[i - 1]!.kind);
    }
    prevEnd = tok.end;
  }
  expect(prevEnd, `${label}: incomplete coverage`).toBe(src.length);
}

describe("core runtime", () => {
  test("wordtable lookup case-sensitive and fold-case", () => {
    const sensitive = new WordTable(false, {
      kind: TokenKind.Keyword,
      words: "let return",
    });
    expect(sensitive.isEmpty()).toBe(false);
    expect(sensitive.lookup("let")).toBe(TokenKind.Keyword);
    expect(sensitive.lookup("LET")).toBe(TokenKind.Plain);
    expect(sensitive.lookupSpan("let x", 0, 3)).toBe(TokenKind.Keyword);

    const folded = new WordTable(true, {
      kind: TokenKind.Keyword,
      words: "SELECT from",
    });
    expect(folded.lookup("select")).toBe(TokenKind.Keyword);
    expect(folded.lookup("FROM")).toBe(TokenKind.Keyword);
    expect(folded.lookup("missing")).toBe(TokenKind.Plain);

    const empty = new WordTable(false);
    expect(empty.isEmpty()).toBe(true);
    expect(empty.lookup("let")).toBe(TokenKind.Plain);
  });

  test("custom grammar, emitter coalescing/clipping, embed, and registry ops", () => {
    const words = new WordTable(false, {
      kind: TokenKind.Keyword,
      words: "let return",
    });
    const inner = new Grammar("inner", (src, e) => {
      if (src.length > 0) {
        e.emit(0, src.length, TokenKind.Number);
      }
    });
    const mini = new Grammar(
      "mini",
      (src, e) => {
        const cur = new Cursor(src, 0);
        while (!cur.eof() && !e.stopped()) {
          const start = cur.pos;
          const b = src.charCodeAt(start);
          if (
            b === 47 &&
            start + 1 < src.length &&
            src.charCodeAt(start + 1) === 42
          ) {
            cur.pos += 2;
            cur.scanUntil("*/");
            emitCommentWithTodo(src, start, cur.pos, e);
          } else if (b === 123) {
            cur.pos++;
            cur.scanBalanced(123, 125, true);
            const end = cur.pos;
            e.embed(
              src,
              start + 1,
              end - 1,
              e.lookup("inner"),
              TokenKind.Plain,
            );
          } else if (isIdentStart(b)) {
            cur.pos++;
            while (
              cur.pos < src.length &&
              isIdentCont(src.charCodeAt(cur.pos))
            ) {
              cur.pos++;
            }
            const kind = words.lookupSpan(src, start, cur.pos);
            if (kind !== TokenKind.Plain) {
              e.emit(start, cur.pos, kind);
            } else if (hasCallParen(src, cur.pos)) {
              e.emit(start, cur.pos, TokenKind.Func);
            }
          } else if (isDigit(b)) {
            cur.pos = scanNumber(src, start);
            e.emit(start, cur.pos, TokenKind.Number);
          } else {
            cur.pos++;
          }
        }
      },
      "mn",
    );

    const reg = new Registry([inner, mini]);
    expect(reg.lookup("MN")?.name).toBe("mini");
    expect(reg.names()).toEqual(["inner", "mini"]);

    const src = "/* TODO */ let x = add(1, 2); {99}";
    const toks = reg.tokenize(src, "mini");
    assertValidPartition("mini", src, toks);
    expect(
      toks.some(
        (t) =>
          t.kind === TokenKind.Error && src.slice(t.start, t.end) === "TODO",
      ),
    ).toBe(true);
    expect(
      toks.some(
        (t) => t.kind === TokenKind.Func && src.slice(t.start, t.end) === "add",
      ),
    ).toBe(true);
    expect(
      toks.some(
        (t) =>
          t.kind === TokenKind.Number && src.slice(t.start, t.end) === "99",
      ),
    ).toBe(true);

    const custom2 = new Grammar("plain2", () => {});
    const extended = reg.with([custom2]);
    expect(extended.names()).toEqual(["inner", "mini", "plain2"]);

    const reused: Token[] = [];
    tokenizeInto(reused, src, reg.lookup("mini"), reg);
    expect(reused).toEqual(toks);

    const streamed: Token[] = [];
    eachToken(src, reg.lookup("mini"), reg, (t) => streamed.push(t));
    expect(streamed).toEqual(toks);

    const limited: Token[] = [];
    eachTokenWhile(src, reg.lookup("mini"), reg, (t) => {
      limited.push(t);
      return limited.length < 3;
    });
    expect(limited.length).toBe(3);
  });

  test("emitter handles out-of-order overlap clipping and coalescing", () => {
    const g = new Grammar("overlap", (_src, e) => {
      e.emit(0, 2, TokenKind.Keyword);
      e.emit(2, 4, TokenKind.Keyword);
      e.emit(3, 6, TokenKind.String);
      e.emit(4, 5, TokenKind.Number);
    });
    const src = "abcdefgh";
    const toks = tokenize(src, g, undefined);
    assertValidPartition("overlap", src, toks);
    expect(toks).toEqual([
      { start: 0, end: 4, kind: TokenKind.Keyword },
      { start: 4, end: 6, kind: TokenKind.String },
      { start: 6, end: 8, kind: TokenKind.Plain },
    ]);
  });

  test("splitLines preserves offsets and handles empty input", () => {
    const src = "a\nb\nc";
    const toks: Token[] = [
      { start: 0, end: src.length, kind: TokenKind.Comment },
    ];
    const lines = splitLines(src, toks);
    expect(lines.length).toBe(3);
    expect(src.slice(lines[0]![0]!.start, lines[0]![0]!.end)).toBe("a");
    expect(src.slice(lines[1]![0]!.start, lines[1]![0]!.end)).toBe("b");
    expect(src.slice(lines[2]![0]!.start, lines[2]![0]!.end)).toBe("c");
    expect(splitLines("", [])).toEqual([]);
    expect(tokenize("", undefined, undefined)).toEqual([]);
  });

  test("adversarial inputs across all 59 languages", () => {
    const reg = all();
    const longNest = `${"${".repeat(40)}1${"}".repeat(40)}`;
    const adversarial = [
      "",
      "x",
      '"unclosed string',
      "'unclosed",
      "`unclosed ${nested",
      "/* unclosed /* nested",
      "'''unclosed",
      'r#"unclosed',
      '// 中文注释\nconst x = "你好世界" + 1\n',
      longNest,
    ];

    for (const name of reg.names()) {
      for (const src of adversarial) {
        const toks = reg.tokenize(src, name);
        assertValidPartition(name, src, toks);
      }
    }
  });

  test("detectIn restricts candidates to registry", () => {
    const sub = new Registry([go(), js(), c()]);
    expect(
      detectIn("export interface User { id: string }\nconst x: number = 1;", sub),
    ).toBe("js");
    expect(
      detectIn("#include <iostream>\nint main() { std::cout << 1; }\n", sub),
    ).toBe("c");
    expect(detectIn("package main\nfunc main() {}\n", sub)).toBe("go");
    const py = detectIn("#!/usr/bin/env python3\ndef foo(x):\n    return x + 1\n", sub);
    expect(py === "plain" || sub.lookup(py) !== undefined).toBe(true);
    expect(detectIn("just a plain sentence without code markers.", sub)).toBe(
      "plain",
    );
    expect(detectIn("package main\nfunc main() {}\n", new Registry([]))).toBe(
      "plain",
    );
    const full = all();
    const sample = "package main\nfunc main() {}\n";
    expect(detectIn(sample, full)).toBe(detect(sample));
  });
});
