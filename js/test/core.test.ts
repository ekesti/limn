import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import {
  eachToken,
  eachTokenWhile,
  Grammar,
  KIND_COUNT,
  Registry,
  splitLines,
  type Token,
  TokenKind,
  tokenize,
  tokenizeInto,
} from "../src/index.js";
import { detect, detectIn } from "../src/detect.js";
import { all, c, go, js } from "../src/lang.js";
import { AnsiRenderer } from "../src/render/index.js";
import {
  byName,
  defaultTheme,
  NAMES,
  names,
  tokyoNight,
  undefinedTheme,
} from "../src/theme.js";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..");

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
  test("custom grammar, emitter coalescing/clipping, embed, and registry ops", () => {
    const keywords = new Set(["let", "return"]);
    const inner = new Grammar("inner", (src, e) => {
      if (src.length > 0) {
        e.emit(0, src.length, TokenKind.Number);
      }
    });
    const mini = new Grammar(
      "mini",
      (src, e) => {
        let pos = 0;
        while (pos < src.length && !e.stopped()) {
          const start = pos;
          const b = src.charCodeAt(start);
          if (
            b === 47 &&
            start + 1 < src.length &&
            src.charCodeAt(start + 1) === 42
          ) {
            const close = src.indexOf("*/", start + 2);
            pos = close >= 0 ? close + 2 : src.length;
            e.emit(start, pos, TokenKind.Comment);
          } else if (b === 123) {
            const close = src.indexOf("}", start + 1);
            pos = close >= 0 ? close + 1 : src.length;
            e.embed(
              src,
              start + 1,
              close >= 0 ? close : pos,
              e.lookup("inner"),
              TokenKind.Plain,
            );
          } else if (
            (b >= 65 && b <= 90) ||
            (b >= 97 && b <= 122) ||
            b === 95
          ) {
            pos++;
            while (pos < src.length) {
              const c = src.charCodeAt(pos);
              if (
                (c >= 65 && c <= 90) ||
                (c >= 97 && c <= 122) ||
                (c >= 48 && c <= 57) ||
                c === 95
              ) {
                pos++;
              } else {
                break;
              }
            }
            const word = src.slice(start, pos);
            if (keywords.has(word)) {
              e.emit(start, pos, TokenKind.Keyword);
            } else if (src.charCodeAt(pos) === 40) {
              e.emit(start, pos, TokenKind.Func);
            }
          } else if (b >= 48 && b <= 57) {
            pos++;
            while (
              pos < src.length &&
              src.charCodeAt(pos) >= 48 &&
              src.charCodeAt(pos) <= 57
            ) {
              pos++;
            }
            e.emit(start, pos, TokenKind.Number);
          } else {
            pos++;
          }
        }
      },
      "mn",
    );

    const reg = new Registry([inner, mini]);
    expect(reg.lookup("MN")?.name).toBe("mini");
    expect(reg.names()).toEqual(["inner", "mini"]);

    const src = "/* note */ let x = add(1, 2); {99}";
    const toks = reg.tokenize(src, "mini");
    assertValidPartition("mini", src, toks);
    expect(
      toks.some(
        (t) =>
          t.kind === TokenKind.Comment &&
          src.slice(t.start, t.end) === "/* note */",
      ),
    ).toBe(true);
    expect(
      toks.some(
        (t) =>
          t.kind === TokenKind.Keyword && src.slice(t.start, t.end) === "let",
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

  test("adversarial inputs across all languages", () => {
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

    // CRLF invariance for line-oriented grammars (YAML, INI, RST)
    for (const [lang, lf] of [
      ["yaml", "steps:\n  - 1\n"],
      ["ini", "port = 8080\n"],
      ["rst", "Title\n=====\n"],
    ] as const) {
      const crlf = lf.replace(/\n/g, "\r\n");
      const norm = (s: string) => {
        const out: Array<[TokenKind, string]> = [];
        for (const t of reg.tokenize(s, lang)) {
          const text = s.slice(t.start, t.end).replace(/\r/g, "");
          if (!text) continue;
          const prev = out[out.length - 1];
          if (prev && prev[0] === t.kind) prev[1] += text;
          else out.push([t.kind, text]);
        }
        return out;
      };
      expect(norm(crlf)).toEqual(norm(lf));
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

  test("throwing callback does not corrupt VM pools and AnsiRenderer streams cleanly", () => {
    const full = all();
    const mdSrc = "```ts\nconst x = 1;\n```\n";
    const expected = full.tokenize(mdSrc, "md");

    for (let i = 0; i < 40; i++) {
      expect(() => {
        full.eachToken(mdSrc, "md", () => {
          throw new Error("stop");
        });
      }).toThrow("stop");
    }

    expect(full.tokenize(mdSrc, "md")).toEqual(expected);
    const ansi = new AnsiRenderer({ theme: tokyoNight, italicComments: true });
    expect(ansi.highlight(full, mdSrc, "md")).toBe(ansi.render(mdSrc, expected));
  });

  test("detect parity against detect_parity.json", () => {
    const parity = JSON.parse(
      readFileSync(join(ROOT, "fixtures", "detect_parity.json"), "utf8"),
    ) as { name: string; src: string; hits: number; top: { lang: string; score: number }[] }[];
    const full = all();
    for (const tc of parity) {
      expect(detect(tc.src), `parity detect mismatch in ${tc.name}`).toBe(tc.top[0]!.lang);
      for (let i = 0; i + 1 < tc.top.length; i++) {
        const a = tc.top[i]!.lang;
        const b = tc.top[i + 1]!.lang;
        const gs = [a, b]
          .filter((n) => n !== "plain")
          .map((n) => full.lookup(n)!);
        if (gs.length > 0 && (a === "plain" || b === "plain" || gs.length === 2)) {
          const got = detectIn(tc.src, new Registry(gs));
          if (a !== "plain" && b !== "plain") {
            expect(got, `parity pair (${a},${b}) in ${tc.name}`).toBe(
              got === "plain" ? "plain" : a,
            );
          } else {
            expect(got, `parity pair (${a},${b}) in ${tc.name}`).toBe(a);
          }
        }
      }
    }
  });

  test("themes metadata and palettes", () => {
    expect(NAMES.length).toBeGreaterThan(0);
    expect(names()).toEqual([...NAMES]);

    const hexRe = /^#[0-9a-f]{6}$/;
    for (const name of NAMES) {
      const th = byName(name);
      expect(th, `missing theme ${name}`).toBeDefined();
      expect(th!.name).toBe(name);
      expect(th!.scheme === "light" || th!.scheme === "dark").toBe(true);
      expect(hexRe.test(th!.bg)).toBe(true);
      expect(hexRe.test(th!.fg)).toBe(true);
      expect(hexRe.test(th!.numbers)).toBe(true);
      expect(th!.tokens.length).toBe(KIND_COUNT);
      expect(th!.tokens[TokenKind.Plain]).toBe("");

      for (let kind = TokenKind.Keyword; kind <= TokenKind.Error; kind++) {
        const slot = th!.tokens[kind]!;
        expect(hexRe.test(slot)).toBe(true);
      }
    }

    expect(byName("TOKYO-NIGHT")).toBe(tokyoNight);
    expect(byName("  default  ")).toBe(defaultTheme);
    expect(byName("undefined-theme")).toBe(undefinedTheme);
    expect(byName("")).toBeUndefined();
    expect(byName("nonexistent")).toBeUndefined();
  });
});
