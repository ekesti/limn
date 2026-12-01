import { describe, expect, test } from "bun:test";
import { readdirSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { detect, detectIn } from "../src/detect.js";
import { KIND_COUNT, kindName, Registry, TokenKind } from "../src/index.js";
import { all } from "../src/lang.js";
import {
  AnsiRenderer,
  css,
  cssVars,
  HtmlRenderer,
  type HtmlWrapper,
} from "../src/render/index.js";
import {
  byName,
  defaultTheme,
  NAMES,
  names,
  tokyoNight,
  undefinedTheme,
} from "../src/theme.js";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..");

interface TokenFixture {
  name: string;
  lang: string;
  src: string;
  tokens: { start: number; end: number; kind: string }[];
}

interface DetectFixture {
  name: string;
  src: string;
  want: string;
}

interface RenderFixture {
  name: string;
  op: "html" | "ansi" | "css" | "css_vars";
  lang?: string;
  theme?: string;
  src?: string;
  classes?: boolean;
  classPrefix?: string;
  wrapper?: HtmlWrapper;
  lineNumbers?: boolean;
  italicComments?: boolean;
  want: string;
}

function buildUtf8ByteToUtf16Map(src: string): number[] {
  const map: number[] = [0];
  let i = 0;
  while (i < src.length) {
    const cp = src.codePointAt(i)!;
    const utf16Len = cp > 0xffff ? 2 : 1;
    const utf8Len = cp < 0x80 ? 1 : cp < 0x800 ? 2 : cp < 0x10000 ? 3 : 4;
    for (let k = 1; k < utf8Len; k++) {
      map.push(i);
    }
    i += utf16Len;
    map.push(i);
  }
  return map;
}

function loadJson<T>(rel: string): T {
  return JSON.parse(readFileSync(join(ROOT, rel), "utf8")) as T;
}

describe("golden fixtures", () => {
  test("fixtures_tokens across all languages", () => {
    const reg = all();
    expect(reg.names().length).toBeGreaterThan(0);

    const dir = join(ROOT, "fixtures", "tokens");
    const files = readdirSync(dir)
      .filter((f) => f.endsWith(".json"))
      .sort();
    expect(files.length).toBeGreaterThan(0);

    const covered = new Set<string>();
    let total = 0;
    for (const file of files) {
      const cases = JSON.parse(
        readFileSync(join(dir, file), "utf8"),
      ) as TokenFixture[];
      for (const tc of cases) {
        total++;
        const g = reg.lookup(tc.lang);
        if (g) covered.add(g.name);
        const byteToUtf16 = buildUtf8ByteToUtf16Map(tc.src);
        const got = reg.tokenize(tc.src, tc.lang);
        expect(got.length, `token count mismatch in ${tc.name} (${file})`).toBe(
          tc.tokens.length,
        );
        for (let i = 0; i < got.length; i++) {
          const g = got[i]!;
          const w = tc.tokens[i]!;
          const wantStart = byteToUtf16[w.start]!;
          const wantEnd = byteToUtf16[w.end]!;
          expect(
            [g.start, g.end, kindName(g.kind)],
            `token[${i}] mismatch in ${tc.name} (${file}, text=${JSON.stringify(tc.src.slice(g.start, g.end))})`,
          ).toEqual([wantStart, wantEnd, w.kind]);
        }
      }
    }
    expect(total).toBeGreaterThan(0);
    for (const name of reg.names()) {
      expect(covered.has(name), `missing token fixture for language ${name}`).toBe(true);
    }
  });

  test("fixtures_detect", () => {
    const cases = loadJson<DetectFixture[]>("fixtures/detect.json");
    expect(cases.length).toBeGreaterThan(0);
    for (const dc of cases) {
      expect(detect(dc.src), `detect mismatch in ${dc.name}`).toBe(dc.want);
    }

    const parity = loadJson<
      { name: string; src: string; hits: number; top: { lang: string; score: number }[] }[]
    >("fixtures/detect_parity.json");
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

  test("fixtures_render", () => {
    const reg = all();
    const cases = loadJson<RenderFixture[]>("fixtures/render.json");
    expect(cases.length).toBeGreaterThan(0);

    for (const rc of cases) {
      const th = rc.theme ? byName(rc.theme) : undefined;
      if (rc.theme) {
        expect(th, `unknown theme ${rc.theme}`).toBeDefined();
      }
      const src = rc.src ?? "";
      const lang = rc.lang ?? "";
      const classPrefix = rc.classPrefix ?? "";

      let got: string;
      switch (rc.op) {
        case "html": {
          const r = new HtmlRenderer({
            theme: th,
            classes: rc.classes ?? false,
            classPrefix,
            wrapper: rc.wrapper ?? "pre",
            lineNumbers: rc.lineNumbers ?? false,
          });
          got = r.highlight(reg, src, lang);
          break;
        }
        case "ansi": {
          const r = new AnsiRenderer({
            theme: th,
            italicComments: rc.italicComments ?? false,
          });
          got = r.highlight(reg, src, lang);
          break;
        }
        case "css":
          got = css(th!, classPrefix);
          break;
        case "css_vars":
          got = cssVars(th!, classPrefix);
          break;
      }
      expect(got, `render mismatch in ${rc.name}`).toBe(rc.want);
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
