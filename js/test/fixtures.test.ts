import { describe, expect, test } from "bun:test";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { detect, detectIn } from "../src/detect.js";
import { KIND_COUNT, kindName, Registry, type Token, TokenKind } from "../src/index.js";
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

function stripCaseExt(filename: string): string {
  const dot = filename.lastIndexOf(".");
  return dot > 0 ? filename.slice(0, dot) : filename;
}

function countCodepoints(src: string, start: number, end: number): number {
  let n = 0;
  for (let i = start; i < end; ) {
    const cp = src.codePointAt(i)!;
    n++;
    i += cp > 0xffff ? 2 : 1;
  }
  return n;
}

function formatSnapshot(src: string, tokens: readonly Token[]): string {
  if (src.length === 0) return "";
  const lines: string[] = [];
  let pos = 0;
  let ti = 0;
  while (pos < src.length) {
    const nl = src.indexOf("\n", pos);
    const hasNL = nl >= 0;
    const lineEnd = hasNL ? nl : src.length;
    const nextPos = hasNL ? nl + 1 : src.length;
    const lineText = src.slice(pos, lineEnd);
    lines.push(lineText.length > 0 ? `| ${lineText}` : "|");

    while (ti < tokens.length && tokens[ti]!.end <= pos) ti++;
    for (let j = ti; j < tokens.length; j++) {
      const tok = tokens[j]!;
      if (tok.start >= nextPos) break;
      if (tok.kind === TokenKind.Plain) continue;
      const segStart = tok.start > pos ? tok.start : pos;
      const segEnd = tok.end < lineEnd ? tok.end : lineEnd;
      const coversNL = hasNL && tok.end > lineEnd;
      const nCarets = countCodepoints(src, segStart, segEnd);
      if (nCarets === 0 && !coversNL) continue;
      let indent = "";
      for (let i = pos; i < segStart; ) {
        const cp = src.codePointAt(i)!;
        indent += cp === 9 ? "\t" : " ";
        i += cp > 0xffff ? 2 : 1;
      }
      lines.push(`  ${indent}${"^".repeat(nCarets)}${coversNL ? "~" : ""} ${kindName(tok.kind)}`);
    }
    pos = nextPos;
  }
  return `${lines.join("\n")}\n`;
}

function loadJson<T>(rel: string): T {
  return JSON.parse(readFileSync(join(ROOT, rel), "utf8")) as T;
}

describe("golden fixtures", () => {
  test("fixtures_tokens across all languages", () => {
    const reg = all();
    expect(reg.names().length).toBeGreaterThan(0);

    const casesRoot = join(ROOT, "fixtures", "testdata");
    const snapsRoot = join(ROOT, "fixtures", "snapshots");
    const langDirs = readdirSync(casesRoot)
      .filter((name) => statSync(join(casesRoot, name)).isDirectory())
      .sort();
    expect(langDirs.length).toBeGreaterThan(0);

    const covered = new Set<string>();
    const expectedSnaps = new Set<string>();
    let total = 0;

    for (const langName of langDirs) {
      const g = reg.lookup(langName);
      expect(g, `unknown language directory fixtures/testdata/${langName}`).toBeDefined();
      covered.add(g!.name);

      const dir = join(casesRoot, langName);
      const files = readdirSync(dir)
        .filter((f) => !f.startsWith(".") && statSync(join(dir, f)).isFile())
        .sort();
      for (const file of files) {
        const stem = stripCaseExt(file);
        const snapRel = `${langName}/${stem}.snap`;
        expect(expectedSnaps.has(snapRel), `duplicate case stem ${langName}/${stem}`).toBe(false);
        expectedSnaps.add(snapRel);
        total++;

        const src = readFileSync(join(dir, file), "utf8");
        const want = readFileSync(join(snapsRoot, langName, `${stem}.snap`), "utf8");
        const got = reg.tokenize(src, langName);

        let prevEnd = 0;
        let prevKind: TokenKind | -1 = -1;
        for (let i = 0; i < got.length; i++) {
          const tok = got[i]!;
          expect(tok.start, `gap/overlap at ${langName}/${stem}[${i}]`).toBe(prevEnd);
          expect(tok.end, `empty token at ${langName}/${stem}[${i}]`).toBeGreaterThan(tok.start);
          expect(tok.kind, `uncoalesced kind at ${langName}/${stem}[${i}]`).not.toBe(prevKind);
          prevEnd = tok.end;
          prevKind = tok.kind;
        }
        expect(prevEnd, `incomplete coverage in ${langName}/${stem}`).toBe(src.length);
        expect(formatSnapshot(src, got), `snapshot mismatch in ${langName}/${stem}`).toBe(want);
      }
    }

    expect(total).toBeGreaterThan(0);
    for (const name of reg.names()) {
      expect(covered.has(name), `missing token fixture for language ${name}`).toBe(true);
    }

    for (const langName of readdirSync(snapsRoot)) {
      const dir = join(snapsRoot, langName);
      if (!statSync(dir).isDirectory()) continue;
      for (const file of readdirSync(dir)) {
        if (!file.endsWith(".snap")) continue;
        const rel = `${langName}/${file}`;
        expect(expectedSnaps.has(rel), `orphan snapshot fixtures/snapshots/${rel}`).toBe(true);
      }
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
