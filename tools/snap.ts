import {
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { join, resolve } from "node:path";
import { kindName, type Token, TokenKind } from "../js/src/index.ts";
import { all } from "../js/src/lang.ts";

const ROOT = resolve(import.meta.dir, "..");
export const CASES_DIR = join(ROOT, "fixtures", "testdata");
export const SNAPS_DIR = join(ROOT, "fixtures", "snapshots");

function stripExt(filename: string): string {
  const dot = filename.lastIndexOf(".");
  return dot > 0 ? filename.slice(0, dot) : filename;
}

const WIDTH_OPTS = { countAnsiEscapeCodes: true } as const;

function displayWidth(src: string, start: number, end: number): number {
  let width = 0;
  let seg = start;
  for (let i = start; i < end; i++) {
    if (src.charCodeAt(i) === 9) {
      if (i > seg) width += Bun.stringWidth(src.slice(seg, i), WIDTH_OPTS);
      width += 1;
      seg = i + 1;
    }
  }
  if (end > seg) width += Bun.stringWidth(src.slice(seg, end), WIDTH_OPTS);
  return width;
}

function makeIndent(src: string, start: number, end: number): string {
  let out = "";
  let seg = start;
  for (let i = start; i < end; i++) {
    if (src.charCodeAt(i) === 9) {
      if (i > seg) out += " ".repeat(Bun.stringWidth(src.slice(seg, i), WIDTH_OPTS));
      out += "\t";
      seg = i + 1;
    }
  }
  if (end > seg) out += " ".repeat(Bun.stringWidth(src.slice(seg, end), WIDTH_OPTS));
  return out;
}

/** Validates exact contiguous, non-empty, coalesced token stream invariants. */
export function assertTokenInvariants(
  src: string,
  tokens: readonly Token[],
  label: string,
): void {
  let prevEnd = 0;
  let prevKind: TokenKind | -1 = -1;
  for (let i = 0; i < tokens.length; i++) {
    const t = tokens[i]!;
    if (t.start !== prevEnd || t.end <= t.start) {
      throw new Error(
        `${label}: invalid token span at [${i}] (${t.start}..${t.end}, expected start=${prevEnd})`,
      );
    }
    if (t.kind === prevKind) {
      throw new Error(
        `${label}: adjacent tokens with same kind ${kindName(t.kind)} at [${i - 1}] and [${i}]`,
      );
    }
    prevEnd = t.end;
    prevKind = t.kind;
  }
  if (prevEnd !== src.length) {
    throw new Error(
      `${label}: tokens ended at ${prevEnd}, expected src.length=${src.length}`,
    );
  }
}

/**
 * Formats a tokenized source file into a human-readable snapshot:
 * - Source lines are prefixed with `| ` (or `|` for empty lines).
 * - Non-plain tokens on each line are annotated below with `  <indent><^^^>[~] <kind>`,
 *   where `~` marks a token that also covers the trailing `\n` of that line.
 */
export function formatSnapshot(src: string, tokens: readonly Token[]): string {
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
      if (segEnd === segStart && !coversNL) continue;
      const nCarets = segEnd > segStart ? Math.max(1, displayWidth(src, segStart, segEnd)) : 0;

      const indent = makeIndent(src, pos, segStart);
      const carets = "^".repeat(nCarets) + (coversNL ? "~" : "");
      lines.push(`  ${indent}${carets} ${kindName(tok.kind)}`);
    }

    pos = nextPos;
  }

  return `${lines.join("\n")}\n`;
}

function splitSnapshotLines(s: string): string[] {
  if (s.length === 0) return [];
  return (s.endsWith("\n") ? s.slice(0, -1) : s).split("\n");
}

function formatSnapshotLine(line: string): string {
  return line.includes("\r") ? JSON.stringify(line) : line;
}

/** Formats a compact, human-readable diff between expected and actual snapshots. */
export function formatSnapshotDiff(want: string, got: string): string {
  if (want.replaceAll("\r\n", "\n") === got) {
    return "line endings differ (want has CRLF, got has LF)";
  }
  if (got.replaceAll("\r\n", "\n") === want) {
    return "line endings differ (want has LF, got has CRLF)";
  }

  const wantLines = splitSnapshotLines(want);
  const gotLines = splitSnapshotLines(got);
  let first = 0;
  while (first < wantLines.length && first < gotLines.length && wantLines[first] === gotLines[first]) {
    first++;
  }
  let wEnd = wantLines.length;
  let gEnd = gotLines.length;
  while (wEnd > first && gEnd > first && wantLines[wEnd - 1] === gotLines[gEnd - 1]) {
    wEnd--;
    gEnd--;
  }
  if (wEnd === first && gEnd === first) {
    return `trailing newline differs (want ${want.length} bytes, got ${got.length} bytes)`;
  }

  const maxDiffLines = 8;
  const out = [
    `first diff at line ${first + 1} (want ${wantLines.length} lines, got ${gotLines.length} lines)`,
  ];
  for (let i = Math.max(0, first - 2); i < first; i++) {
    out.push(`  ${formatSnapshotLine(wantLines[i]!)}`);
  }
  const wLimit = Math.min(wEnd, first + maxDiffLines);
  for (let i = first; i < wLimit; i++) {
    out.push(`- ${formatSnapshotLine(wantLines[i]!)}`);
  }
  if (wEnd > wLimit) {
    out.push(`  ... (${wEnd - wLimit} more want lines)`);
  }
  const gLimit = Math.min(gEnd, first + maxDiffLines);
  for (let i = first; i < gLimit; i++) {
    out.push(`+ ${formatSnapshotLine(gotLines[i]!)}`);
  }
  if (gEnd > gLimit) {
    out.push(`  ... (${gEnd - gLimit} more got lines)`);
  }
  return out.join("\n");
}

export interface FixtureCase {
  lang: string;
  stem: string;
  casePath: string;
  snapPath: string;
}

export function collectCases(): FixtureCase[] {
  const out: Array<{ lang: string; stem: string; casePath: string; snapPath: string }> = [];
  const langs = readdirSync(CASES_DIR)
    .filter((name) => statSync(join(CASES_DIR, name)).isDirectory())
    .sort();
  for (const lang of langs) {
    const dir = join(CASES_DIR, lang);
    const stems = new Set<string>();
    const files = readdirSync(dir)
      .filter((name) => !name.startsWith(".") && statSync(join(dir, name)).isFile())
      .sort();
    for (const file of files) {
      const stem = stripExt(file);
      if (stems.has(stem)) {
        throw new Error(`duplicate case stem ${lang}/${stem} (from ${file})`);
      }
      stems.add(stem);
      out.push({
        lang,
        stem,
        casePath: join(dir, file),
        snapPath: join(SNAPS_DIR, lang, `${stem}.snap`),
      });
    }
  }
  return out;
}

export function collectExistingSnaps(): Set<string> {
  const out = new Set<string>();
  let langs: string[];
  try {
    langs = readdirSync(SNAPS_DIR);
  } catch {
    return out;
  }
  for (const lang of langs) {
    const dir = join(SNAPS_DIR, lang);
    if (!statSync(dir).isDirectory()) continue;
    for (const file of readdirSync(dir)) {
      if (file.endsWith(".snap")) {
        out.add(join(dir, file));
      }
    }
  }
  return out;
}

if (import.meta.main) {
  const checkMode = process.argv.includes("--check");
  const reg = all();
  const cases = collectCases();
  const expectedSnaps = new Set<string>();
  const covered = new Set<string>();

  let updated = 0;
  let stale = 0;

  for (const c of cases) {
    expectedSnaps.add(c.snapPath);
    const g = reg.lookup(c.lang);
    if (!g) {
      throw new Error(`unknown language directory fixtures/testdata/${c.lang}`);
    }
    covered.add(g.name);
    const src = readFileSync(c.casePath, "utf8");
    const toks = reg.tokenize(src, c.lang);
    assertTokenInvariants(src, toks, `${c.lang}/${c.stem}`);
    const rendered = formatSnapshot(src, toks);

    let prev: string | undefined;
    try {
      prev = readFileSync(c.snapPath, "utf8");
    } catch {
      prev = undefined;
    }

    if (prev !== rendered) {
      if (checkMode) {
        stale++;
        console.error(`stale snapshot: fixtures/snapshots/${c.lang}/${c.stem}.snap`);
      } else {
        mkdirSync(join(SNAPS_DIR, c.lang), { recursive: true });
        writeFileSync(c.snapPath, rendered, "utf8");
        updated++;
      }
    }
  }

  for (const name of reg.names()) {
    if (!covered.has(name)) {
      throw new Error(`missing fixture cases for language ${name}`);
    }
  }

  const existing = collectExistingSnaps();
  let removed = 0;
  for (const snapPath of existing) {
    if (!expectedSnaps.has(snapPath)) {
      if (checkMode) {
        stale++;
        console.error(`orphan snapshot: ${snapPath}`);
      } else {
        rmSync(snapPath);
        removed++;
      }
    }
  }

  if (!checkMode) {
    // Prune empty directories under fixtures/snapshots/.
    try {
      for (const lang of readdirSync(SNAPS_DIR)) {
        const dir = join(SNAPS_DIR, lang);
        if (statSync(dir).isDirectory() && readdirSync(dir).length === 0) {
          rmSync(dir, { recursive: true });
        }
      }
    } catch {
      // ignore if directory does not exist
    }
  }

  if (checkMode) {
    if (stale > 0) {
      console.error(`${stale} snapshot(s) out of date; run \`just snap-update\``);
      process.exit(1);
    }
    console.log(`snapshots ok (${cases.length} cases across ${covered.size} languages)`);
  } else {
    console.log(
      `updated ${updated}, removed ${removed} orphan(s) (${cases.length} cases across ${covered.size} languages)`,
    );
  }
}
