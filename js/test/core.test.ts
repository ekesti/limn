import { describe, expect, test } from "bun:test";
import { readdirSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import {
  Checkpoint,
  eachToken,
  eachTokenWhile,
  Grammar,
  KIND_COUNT,
  Registry,
  scanFrom,
  splitLines,
  type Token,
  TokenKind,
  tokenize,
  tokenizeInto,
} from "../src/index.js";
import { detect, detectIn } from "../src/detect.js";
import { all, c, go, js } from "../src/lang.js";
import { AnsiRenderer, cssVarRules, HtmlRenderer } from "../src/render/index.js";
import {
  byName,
  defineTheme,
  extendTheme,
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
    const ansi = new AnsiRenderer({ theme: tokyoNight });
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
    expect(byName("  tokyo-night  ")).toBe(tokyoNight);
    expect(byName("undefined-theme")).toBe(undefinedTheme);
    expect(byName("")).toBeUndefined();
    expect(byName("nonexistent")).toBeUndefined();

    const custom = defineTheme({
      name: "custom",
      scheme: "dark",
      bg: "#101010",
      fg: "#f0f0f0",
      tokens: {
        kwd: { color: "#ff00aa", bold: true, underline: true },
        cmnt: "#888888",
      },
    });
    expect(custom.tokens[TokenKind.Plain]).toBe("");
    expect(custom.tokens[TokenKind.Keyword]).toBe("#ff00aa");
    expect(custom.tokens[TokenKind.Comment]).toBe("#888888");
    expect(custom.tokens[TokenKind.String]).toBe("");

    const derived = extendTheme(tokyoNight, {
      name: "tokyo-custom",
      tokens: {
        kwd: "#123456",
        cmnt: { italic: false },
      },
    });
    expect(derived.name).toBe("tokyo-custom");
    expect(derived.bg).toBe(tokyoNight.bg);
    expect(derived.tokens[TokenKind.Keyword]).toBe("#123456");
    expect(derived.tokens[TokenKind.String]).toBe(tokyoNight.tokens[TokenKind.String]);
    expect(derived.styles).toBeUndefined();

    const reg = new Registry([js()]);
    const customHtml = new HtmlRenderer({ theme: custom }).highlight(
      reg,
      "const x = 1 // hi",
      "js",
    );
    expect(customHtml).toContain(
      'style="color:#ff00aa;font-weight:bold;text-decoration:underline"',
    );
    expect(customHtml).toContain('style="color:#888888"');
    expect(customHtml).not.toContain("font-style:italic");

    const customAnsi = new AnsiRenderer({ theme: custom }).highlight(
      reg,
      "const x = 1 // hi",
      "js",
    );
    expect(customAnsi).toContain("\x1b[1;4;38;2;255;0;170mconst\x1b[0m");
    expect(customAnsi).toContain("\x1b[38;2;136;136;136m// hi\x1b[0m");

    const rules = cssVarRules();
    expect(rules).toContain(".limn { background: var(--limn-bg); color: var(--limn-fg); }");
    expect(rules).toContain(".limn-numbers { color: var(--limn-numbers); }");
    expect(rules).toContain(".limn-kwd { color: var(--limn-kwd); }");
    expect(rules).toContain(".limn-cmnt { color: var(--limn-cmnt); font-style: italic; }");
    expect(cssVarRules("sh")).toContain(".sh-err { color: var(--sh-err); }");
  });

  test("scanFrom checkpoint parity across all fixtures", () => {
    const reg = all();
    const casesDir = join(ROOT, "fixtures", "testdata");
    const langs = readdirSync(casesDir).sort();
    let totalFixtures = 0;
    let totalCheckpoints = 0;

    function coalesceTokens(toks: readonly Token[]): Token[] {
      const out: Token[] = [];
      for (const t of toks) {
        if (out.length > 0 && out[out.length - 1]!.kind === t.kind && out[out.length - 1]!.end === t.start) {
          out[out.length - 1] = { start: out[out.length - 1]!.start, end: t.end, kind: t.kind };
        } else {
          out.push(t);
        }
      }
      return out;
    }

    function sliceTokensFrom(toks: readonly Token[], off: number): Token[] {
      const out: Token[] = [];
      for (const t of toks) {
        if (t.end <= off) continue;
        const start = t.start < off ? off : t.start;
        if (out.length > 0 && out[out.length - 1]!.kind === t.kind && out[out.length - 1]!.end === start) {
          out[out.length - 1] = { start: out[out.length - 1]!.start, end: t.end, kind: t.kind };
        } else {
          out.push({ start, end: t.end, kind: t.kind });
        }
      }
      return out;
    }

    for (const lang of langs) {
      const langDir = join(casesDir, lang);
      const files = readdirSync(langDir).filter((f) => !f.startsWith(".")).sort();
      for (const f of files) {
        totalFixtures++;
        const src = readFileSync(join(langDir, f), "utf8");
        const full = reg.tokenize(src, lang);
        const collected: Token[] = [];
        const cps: { off: number; cp: Checkpoint }[] = [];
        reg.scanFrom(
          src,
          0,
          Checkpoint.INITIAL,
          lang,
          (t) => collected.push(t),
          (off, cp) => {
            cps.push({ off, cp });
            return true;
          },
        );
        expect(coalesceTokens(collected), `${lang}/${f}: full scanFrom parity`).toEqual(full);
        const step = Math.max(1, Math.floor(cps.length / 8));
        for (let idx = 0; idx < cps.length; idx += step) {
          const { off, cp } = cps[idx]!;
          totalCheckpoints++;
          const resumed: Token[] = [];
          reg.scanFrom(src.slice(off), off, cp, lang, (t) => resumed.push(t));
          expect(resumed, `${lang}/${f}: resume@${off}`).toEqual(sliceTokensFrom(full, off));
        }
      }
    }
    expect(totalFixtures).toBeGreaterThanOrEqual(300);
    expect(totalCheckpoints).toBeGreaterThan(500);
  });

  test("scanFrom Tier 2 embedded HTML/Markdown/Bash heredoc and early stop", () => {
    const reg = all();

    const htmlSrc = [
      "<!doctype html>",
      "<html><body>",
      "<script>",
      "const a = 1;",
      "/* block",
      "   comment */",
      "const b = 2;",
      "</script>",
      "<div>tail</div>",
      "</body></html>",
      "",
    ].join("\n");
    const htmlFull = reg.tokenize(htmlSrc, "html");
    const htmlCps: { off: number; cp: Checkpoint }[] = [];
    reg.scanFrom(htmlSrc, 0, Checkpoint.INITIAL, "html", () => {}, (off, cp) => {
      htmlCps.push({ off, cp });
      return true;
    });
    const inScript = htmlCps.filter(({ off }) => off >= htmlSrc.indexOf("const a") && off < htmlSrc.indexOf("</script>"));
    expect(inScript.length).toBeGreaterThanOrEqual(3);
    expect(inScript[0]!.cp.isInitial).toBe(false);

    // Resume from inside <script> and stop early on checkpoint convergence.
    const first = inScript[0]!;
    const second = inScript[1]!;
    const stoppedToks: Token[] = [];
    let stopAt = -1;
    reg.scanFrom(
      htmlSrc.slice(first.off),
      first.off,
      first.cp,
      "html",
      (t) => stoppedToks.push(t),
      (off, cp) => {
        if (off === second.off && cp.equals(second.cp)) {
          stopAt = off;
          return false;
        }
        return true;
      },
    );
    expect(stopAt).toBe(second.off);
    expect(stoppedToks[0]!.start).toBe(first.off);
    expect(stoppedToks[stoppedToks.length - 1]!.end).toBe(second.off);

    // Depth-2 nested embed: Markdown -> HTML -> <script> -> JS
    const mdSrc = [
      "# Title",
      "```html",
      "<div>",
      "<script>",
      "let x = 1;",
      "let y = 2;",
      "</script>",
      "</div>",
      "```",
      "after",
      "",
    ].join("\n");
    const mdFull = reg.tokenize(mdSrc, "md");
    const mdCps: { off: number; cp: Checkpoint }[] = [];
    reg.scanFrom(mdSrc, 0, Checkpoint.INITIAL, "md", () => {}, (off, cp) => {
      mdCps.push({ off, cp });
      return true;
    });
    const yOff = mdSrc.indexOf("let y = 2;");
    const mdDeep = mdCps.find((c) => c.off === yOff);
    expect(mdDeep).toBeDefined();
    const mdResumed: Token[] = [];
    reg.scanFrom(mdSrc.slice(yOff), yOff, mdDeep!.cp, "md", (t) => mdResumed.push(t));
    const expectedMdTail = mdFull
      .filter((t) => t.end > yOff)
      .map((t) => (t.start < yOff ? { start: yOff, end: t.end, kind: t.kind } : t));
    expect(mdResumed).toEqual(expectedMdTail);

    // Bash self-mode heredoc
    const shSrc = "cat <<EOF\nhello $USER\nworld $HOME\nEOF\necho done\n";
    const shFull = reg.tokenize(shSrc, "bash");
    const shCps: { off: number; cp: Checkpoint }[] = [];
    reg.scanFrom(shSrc, 0, Checkpoint.INITIAL, "bash", () => {}, (off, cp) => {
      shCps.push({ off, cp });
      return true;
    });
    const worldOff = shSrc.indexOf("world $HOME");
    const shMid = shCps.find((c) => c.off === worldOff);
    expect(shMid).toBeDefined();
    const shResumed: Token[] = [];
    scanFrom(shSrc.slice(worldOff), worldOff, shMid!.cp, reg.lookup("bash"), reg, (t) => shResumed.push(t));
    const expectedShTail = shFull
      .filter((t) => t.end > worldOff)
      .map((t) => (t.start < worldOff ? { start: worldOff, end: t.end, kind: t.kind } : t));
    expect(shResumed).toEqual(expectedShTail);
    expect(htmlFull.length).toBeGreaterThan(0);
  });

  test("custom scanner checkpoints and new languages (fish, sass, wxss)", () => {
    const custom = new Grammar("hostlang", (src, e) => {
      let inComment = e.resumeState().length > 0;
      let i = 0;
      while (i < src.length) {
        if (inComment) {
          const start = i;
          while (i < src.length) {
            if (src[i] === "\n") {
              i++;
              e.emit(start, i, TokenKind.Comment);
              if (!e.checkpoint(i, new Uint8Array([1]))) return;
              break;
            }
            if (src[i] === "*" && src[i + 1] === "/") {
              i += 2;
              inComment = false;
              e.emit(start, i, TokenKind.Comment);
              break;
            }
            i++;
          }
          if (i === src.length && inComment) e.emit(start, i, TokenKind.Comment);
          continue;
        }
        if (src[i] === "\n") {
          i++;
          if (!e.checkpoint(i, new Uint8Array(0))) return;
          continue;
        }
        if (src[i] === "/" && src[i + 1] === "*") {
          inComment = true;
          e.emit(i, i + 2, TokenKind.Comment);
          i += 2;
          continue;
        }
        i++;
      }
    });

    const reg = all().with([custom]);
    expect(reg.lookup("fish")?.name).toBe("fish");
    expect(reg.lookup("sass")?.name).toBe("sass");
    expect(reg.lookup("wxss")?.name).toBe("css");

    const src = "a\n/* c1\nc2\n*/ b\n";
    const cps: { off: number; cp: Checkpoint }[] = [];
    reg.scanFrom(src, 0, Checkpoint.INITIAL, "hostlang", () => {}, (off, cp) => {
      cps.push({ off, cp });
      return true;
    });
    expect(cps.length).toBe(4);
    expect(cps[0]!.cp.isInitial).toBe(true);
    expect(cps[1]!.cp.isInitial).toBe(false);
    expect(cps[1]!.cp.equals(cps[2]!.cp)).toBe(true);
    expect(cps[3]!.cp.isInitial).toBe(true);

    const c2Off = src.indexOf("c2");
    const resumed: Token[] = [];
    reg.scanFrom(src.slice(c2Off), c2Off, cps[1]!.cp, "hostlang", (t) => resumed.push(t));
    expect(resumed[0]!.kind).toBe(TokenKind.Comment);
    expect(resumed[0]!.start).toBe(c2Off);

    // Embedded custom scanner must not emit checkpoints, and untracked embed must not consume resumeState.
    let sawEmbedWants = false;
    let preserved = false;
    let sawResumed = false;
    const plug = new Grammar("plugcp", (s, e) => {
      if (e.wantsCheckpoints()) sawEmbedWants = true;
      e.emit(0, s.length, TokenKind.String);
      e.checkpoint(s.length, new Uint8Array([1]));
    });
    const host = new Grammar("hostembed", (s, e) => {
      if (e.isResumed()) sawResumed = true;
      e.embed(s, 0, Math.min(5, s.length), e.lookup("js"), TokenKind.Plain);
      const st = e.resumeState();
      if (st.length === 1 && st[0] === 7) {
        preserved = true;
        st[0] = 99; // mutating returned copy must not corrupt checkpoint
      }
      e.emit(0, s.length, TokenKind.Comment);
      e.checkpoint(1, new Uint8Array([9])); // behind emitted end, ignored
      const buf = Buffer.from([7]);
      e.checkpoint(s.length, buf);
      buf[0] = 42; // mutating Buffer after checkpoint must not corrupt checkpoint
    });
    const reg2 = all().with([plug, host]);
    const mdSrc = "```plugcp\nfirst\nsecond\n```\n";
    const secOff = mdSrc.indexOf("second");
    const mdOffsets: number[] = [];
    reg2.scanFrom(mdSrc, 0, Checkpoint.INITIAL, "md", () => {}, (o) => {
      mdOffsets.push(o);
      return true;
    });
    expect(sawEmbedWants).toBe(false);
    expect(mdOffsets).not.toContain(secOff);

    const hostCps: { off: number; cp: Checkpoint }[] = [];
    reg2.scanFrom("const a = 1\n", 0, Checkpoint.INITIAL, "hostembed", () => {}, (o, c) => {
      hostCps.push({ off: o, cp: c });
      return true;
    });
    expect(hostCps.length).toBe(1);
    expect(hostCps[0]!.off).toBe(12);
    reg2.scanFrom("const b = 2\n", 12, hostCps[0]!.cp, "hostembed", () => {});
    expect(sawResumed).toBe(true);
    expect(preserved).toBe(true);
    // Second resume still sees original byte 7 after earlier mutation of returned array.
    preserved = false;
    reg2.scanFrom("const c = 3\n", 24, hostCps[0]!.cp, "hostembed", () => {});
    expect(preserved).toBe(true);
  });
});
