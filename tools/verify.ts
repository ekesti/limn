/**
 * Unified cross-runtime fixture verifier for limn.
 *
 * Drives JS in-process and Go / Rust / Zig via tiny length-prefixed binary
 * stdin/stdout adapters so snapshot formatting, diff reporting, invariant
 * checking, and JSON fixture parsing live in one TypeScript harness.
 *
 * Usage:
 *   bun tools/verify.ts                # verify all targets (js, go, rust, zig)
 *   bun tools/verify.ts go rust        # verify selected targets
 */

import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { detect } from "../js/src/detect.ts";
import { kindName, type Token, type TokenKind } from "../js/src/index.ts";
import { all } from "../js/src/lang.ts";
import {
  AnsiRenderer,
  css,
  cssVars,
  HtmlRenderer,
  type HtmlWrapper,
} from "../js/src/render/index.ts";
import { byName } from "../js/src/theme.ts";
import {
  assertTokenInvariants,
  collectCases,
  collectExistingSnaps,
  type FixtureCase,
  formatSnapshot,
  formatSnapshotDiff,
} from "./snap.ts";

const ROOT = resolve(import.meta.dir, "..");
const ALL_TARGETS = ["js", "go", "rust", "zig"] as const;
type Target = (typeof ALL_TARGETS)[number];

const OP_LANG_NAMES = 1;
const OP_TOKENIZE = 2;
const OP_DETECT = 3;
const OP_RENDER_HTML = 4;
const OP_RENDER_ANSI = 5;
const OP_RENDER_CSS = 6;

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

interface LoadedCase extends FixtureCase {
  src: string;
  srcBytes: Uint8Array;
  wantSnap: string;
  byteToUtf16: Int32Array;
}

const enc = new TextEncoder();
const dec = new TextDecoder();

/** Builds a lookup table mapping every UTF-8 byte boundary to its JS UTF-16 offset. */
function buildUtf8ByteToUtf16(src: string, byteLen: number): Int32Array {
  const map = new Int32Array(byteLen + 1);
  map.fill(-1);
  let bytePos = 0;
  let utf16Pos = 0;
  map[0] = 0;
  while (utf16Pos < src.length) {
    const cp = src.codePointAt(utf16Pos)!;
    const u16Len = cp > 0xffff ? 2 : 1;
    const u8Len = cp <= 0x7f ? 1 : cp <= 0x7ff ? 2 : cp <= 0xffff ? 3 : 4;
    utf16Pos += u16Len;
    bytePos += u8Len;
    map[bytePos] = utf16Pos;
  }
  return map;
}

class BinaryWriter {
  private chunks: Uint8Array[] = [];
  private total = 0;

  u8(v: number): void {
    const b = new Uint8Array(1);
    b[0] = v;
    this.chunks.push(b);
    this.total += 1;
  }

  u32(v: number): void {
    const b = new Uint8Array(4);
    new DataView(b.buffer).setUint32(0, v, true);
    this.chunks.push(b);
    this.total += 4;
  }

  bytes(data: Uint8Array): void {
    this.u32(data.byteLength);
    if (data.byteLength > 0) {
      this.chunks.push(data);
      this.total += data.byteLength;
    }
  }

  str(s: string): void {
    this.bytes(enc.encode(s));
  }

  finish(): Uint8Array {
    const out = new Uint8Array(this.total);
    let offset = 0;
    for (const c of this.chunks) {
      out.set(c, offset);
      offset += c.byteLength;
    }
    return out;
  }
}

class BinaryReader {
  private view: DataView;
  private offset = 0;

  constructor(private readonly buf: Uint8Array) {
    this.view = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  }

  u8(): number {
    if (this.offset + 1 > this.buf.byteLength) {
      throw new Error("unexpected EOF reading u8");
    }
    const v = this.buf[this.offset]!;
    this.offset += 1;
    return v;
  }

  u32(): number {
    if (this.offset + 4 > this.buf.byteLength) {
      throw new Error("unexpected EOF reading u32");
    }
    const v = this.view.getUint32(this.offset, true);
    this.offset += 4;
    return v;
  }

  str(): string {
    const n = this.u32();
    if (this.offset + n > this.buf.byteLength) {
      throw new Error(`unexpected EOF reading ${n} string bytes`);
    }
    const s = dec.decode(this.buf.subarray(this.offset, this.offset + n));
    this.offset += n;
    return s;
  }

  eof(): boolean {
    return this.offset === this.buf.byteLength;
  }
}

function wrapperCode(w: HtmlWrapper | undefined): number {
  switch (w ?? "pre") {
    case "pre":
      return 0;
    case "code":
      return 1;
    case "none":
      return 2;
  }
}

function buildRequestBatch(
  cases: readonly LoadedCase[],
  detectCases: readonly DetectFixture[],
  renderCases: readonly RenderFixture[],
): Uint8Array {
  const w = new BinaryWriter();

  w.u8(OP_LANG_NAMES);

  for (const c of cases) {
    w.u8(OP_TOKENIZE);
    w.str(c.lang);
    w.bytes(c.srcBytes);
  }

  for (const dc of detectCases) {
    w.u8(OP_DETECT);
    w.str(dc.src);
  }

  for (const rc of renderCases) {
    const lang = rc.lang ?? "";
    const src = rc.src ?? "";
    const theme = rc.theme ?? "";
    const classPrefix = rc.classPrefix ?? "";
    switch (rc.op) {
      case "html":
        w.u8(OP_RENDER_HTML);
        w.str(lang);
        w.str(src);
        w.str(theme);
        w.str(classPrefix);
        w.u8(wrapperCode(rc.wrapper));
        w.u8((rc.classes ? 1 : 0) | (rc.lineNumbers ? 2 : 0));
        break;
      case "ansi":
        w.u8(OP_RENDER_ANSI);
        w.str(lang);
        w.str(src);
        w.str(theme);
        w.u8(rc.italicComments ? 1 : 0);
        break;
      case "css":
        w.u8(OP_RENDER_CSS);
        w.str(theme);
        w.str(classPrefix);
        w.u8(0);
        break;
      case "css_vars":
        w.u8(OP_RENDER_CSS);
        w.str(theme);
        w.str(classPrefix);
        w.u8(1);
        break;
    }
  }

  return w.finish();
}

function runCommand(cmd: string[], cwd: string): void {
  const res = Bun.spawnSync(cmd, { cwd, stdout: "pipe", stderr: "pipe" });
  if (res.exitCode !== 0) {
    const stderr = dec.decode(res.stderr).trim();
    const stdout = dec.decode(res.stdout).trim();
    throw new Error(
      `command failed (${cmd.join(" ")}):\n${stderr || stdout || `exit ${res.exitCode}`}`,
    );
  }
}

interface TargetResult {
  target: Target;
  failures: string[];
  elapsedMs: number;
}

function verifyJs(
  expectedLangs: readonly string[],
  cases: readonly LoadedCase[],
  detectCases: readonly DetectFixture[],
  renderCases: readonly RenderFixture[],
): TargetResult {
  const t0 = performance.now();
  const failures: string[] = [];
  const reg = all();

  const names = reg.names();
  if (names.join(",") !== expectedLangs.join(",")) {
    failures.push(`language list mismatch: got ${names.length}, want ${expectedLangs.length}`);
  }

  let snapFailures = 0;
  for (const c of cases) {
    const toks = reg.tokenize(c.src, c.lang);
    assertTokenInvariants(c.src, toks, `js:${c.lang}/${c.stem}`);
    const got = formatSnapshot(c.src, toks);
    if (got !== c.wantSnap) {
      snapFailures++;
      if (snapFailures <= 10) {
        failures.push(`snapshot ${c.lang}/${c.stem}:\n${formatSnapshotDiff(c.wantSnap, got)}`);
      }
    }
  }
  if (snapFailures > 10) {
    failures.push(`... (${snapFailures - 10} more snapshot mismatches omitted)`);
  }

  for (const dc of detectCases) {
    const got = detect(dc.src);
    if (got !== dc.want) {
      failures.push(`detect ${dc.name}: got ${JSON.stringify(got)}, want ${JSON.stringify(dc.want)}`);
    }
  }

  for (const rc of renderCases) {
    const th = rc.theme ? byName(rc.theme) : undefined;
    if (rc.theme && !th) {
      failures.push(`render ${rc.name}: unknown theme ${rc.theme}`);
      continue;
    }
    const src = rc.src ?? "";
    const lang = rc.lang ?? "";
    const classPrefix = rc.classPrefix ?? "";
    let got: string;
    switch (rc.op) {
      case "html":
        got = new HtmlRenderer({
          theme: th,
          classes: rc.classes ?? false,
          classPrefix,
          wrapper: rc.wrapper ?? "pre",
          lineNumbers: rc.lineNumbers ?? false,
        }).highlight(reg, src, lang);
        break;
      case "ansi":
        got = new AnsiRenderer({
          theme: th,
          italicComments: rc.italicComments ?? false,
        }).highlight(reg, src, lang);
        break;
      case "css":
        got = css(th!, classPrefix);
        break;
      case "css_vars":
        got = cssVars(th!, classPrefix);
        break;
    }
    if (got !== rc.want) {
      failures.push(`render ${rc.name} (${rc.op}):\n${formatSnapshotDiff(rc.want, got)}`);
    }
  }

  return { target: "js", failures, elapsedMs: performance.now() - t0 };
}

function verifyBinaryTarget(
  target: Exclude<Target, "js">,
  binPath: string,
  batch: Uint8Array,
  expectedLangs: readonly string[],
  cases: readonly LoadedCase[],
  detectCases: readonly DetectFixture[],
  renderCases: readonly RenderFixture[],
): TargetResult {
  const t0 = performance.now();
  const proc = Bun.spawnSync([binPath], {
    cwd: ROOT,
    stdin: batch,
    stdout: "pipe",
    stderr: "pipe",
  });
  if (proc.exitCode !== 0) {
    const stderr = dec.decode(proc.stderr).trim();
    return {
      target,
      failures: [`adapter exited with code ${proc.exitCode}: ${stderr}`],
      elapsedMs: performance.now() - t0,
    };
  }

  const r = new BinaryReader(new Uint8Array(proc.stdout));
  const failures: string[] = [];

  // 1. Language registry
  const langCount = r.u32();
  const langs: string[] = [];
  for (let i = 0; i < langCount; i++) {
    langs.push(r.str());
  }
  if (langs.join(",") !== expectedLangs.join(",")) {
    failures.push(`language list mismatch: got ${langs.length}, want ${expectedLangs.length}`);
  }

  // 2. Token snapshots
  let snapFailures = 0;
  for (const c of cases) {
    const tokCount = r.u32();
    const toks: Token[] = new Array(tokCount);
    let prevEnd = 0;
    let prevKind = -1;
    let invariantErr: string | null = null;

    for (let i = 0; i < tokCount; i++) {
      const start = r.u32();
      const end = r.u32();
      const kind = r.u8() as TokenKind;
      if (!invariantErr) {
        if (start !== prevEnd || end <= start || end > c.srcBytes.byteLength) {
          invariantErr = `invalid span at [${i}] (${start}..${end}, expected start=${prevEnd}, len=${c.srcBytes.byteLength})`;
        } else if (kind === prevKind) {
          invariantErr = `adjacent tokens [${i - 1}, ${i}] share kind ${kindName(kind)}`;
        } else if (c.byteToUtf16[start] === -1 || c.byteToUtf16[end] === -1) {
          invariantErr = `non-UTF-8 boundary at [${i}] (${start}..${end})`;
        }
      }
      prevEnd = end;
      prevKind = kind;
      toks[i] = {
        start: c.byteToUtf16[start] ?? 0,
        end: c.byteToUtf16[end] ?? 0,
        kind,
      };
    }

    if (!invariantErr && prevEnd !== c.srcBytes.byteLength) {
      invariantErr = `tokens ended at ${prevEnd}, expected utf8 len=${c.srcBytes.byteLength}`;
    }

    if (invariantErr) {
      snapFailures++;
      if (snapFailures <= 10) {
        failures.push(`snapshot ${c.lang}/${c.stem}: ${invariantErr}`);
      }
      continue;
    }

    const got = formatSnapshot(c.src, toks);
    if (got !== c.wantSnap) {
      snapFailures++;
      if (snapFailures <= 10) {
        failures.push(`snapshot ${c.lang}/${c.stem}:\n${formatSnapshotDiff(c.wantSnap, got)}`);
      }
    }
  }
  if (snapFailures > 10) {
    failures.push(`... (${snapFailures - 10} more snapshot mismatches omitted)`);
  }

  // 3. Detect fixtures
  for (const dc of detectCases) {
    const got = r.str();
    if (got !== dc.want) {
      failures.push(`detect ${dc.name}: got ${JSON.stringify(got)}, want ${JSON.stringify(dc.want)}`);
    }
  }

  // 4. Render fixtures
  for (const rc of renderCases) {
    const got = r.str();
    if (got !== rc.want) {
      failures.push(`render ${rc.name} (${rc.op}):\n${formatSnapshotDiff(rc.want, got)}`);
    }
  }

  if (!r.eof()) {
    failures.push("trailing unread bytes in adapter output");
  }

  return { target, failures, elapsedMs: performance.now() - t0 };
}

function buildNativeAdapter(target: Exclude<Target, "js">, tmpDir: string): string {
  const exe = process.platform === "win32" ? ".exe" : "";
  switch (target) {
    case "go": {
      const out = join(tmpDir, `limn_parity_go${exe}`);
      runCommand(["go", "build", "-o", out, "./internal/parity"], ROOT);
      return out;
    }
    case "rust": {
      const hasWorkspace = existsSync(join(ROOT, "Cargo.toml"));
      const cmd = hasWorkspace
        ? ["cargo", "build", "--quiet", "-p", "limn-hl", "--example", "parity"]
        : ["cargo", "build", "--quiet", "--manifest-path", join(ROOT, "rust", "Cargo.toml"), "--example", "parity"];
      runCommand(cmd, ROOT);
      const targetDir = hasWorkspace ? join(ROOT, "target") : join(ROOT, "rust", "target");
      return join(targetDir, "debug", "examples", `parity${exe}`);
    }
    case "zig": {
      runCommand(["zig", "build", "parity"], ROOT);
      return join(ROOT, "zig-out", "bin", `limn_parity${exe}`);
    }
  }
}

function parseTargets(args: string[]): Target[] {
  if (args.length === 0) return [...ALL_TARGETS];
  const out: Target[] = [];
  for (const raw of args) {
    for (const part of raw.split(",")) {
      const t = part.trim();
      if (!t) continue;
      if (!(ALL_TARGETS as readonly string[]).includes(t)) {
        throw new Error(`unknown target ${JSON.stringify(t)} (expected: ${ALL_TARGETS.join(", ")})`);
      }
      if (!out.includes(t as Target)) out.push(t as Target);
    }
  }
  return out;
}

function main(): void {
  const targets = parseTargets(process.argv.slice(2));
  const reg = all();
  const expectedLangs = reg.names();

  // Load and validate fixture integrity once.
  const rawCases = collectCases();
  if (rawCases.length === 0) throw new Error("loaded 0 token fixture cases");

  const covered = new Set<string>();
  const expectedSnaps = new Set<string>();
  const cases: LoadedCase[] = rawCases.map((c) => {
    const g = reg.lookup(c.lang);
    if (!g) throw new Error(`unknown language directory fixtures/testdata/${c.lang}`);
    covered.add(g.name);
    expectedSnaps.add(c.snapPath);
    const src = readFileSync(c.casePath, "utf8");
    const srcBytes = enc.encode(src);
    const wantSnap = readFileSync(c.snapPath, "utf8");
    return {
      ...c,
      src,
      srcBytes,
      wantSnap,
      byteToUtf16: buildUtf8ByteToUtf16(src, srcBytes.byteLength),
    };
  });

  for (const name of expectedLangs) {
    if (!covered.has(name)) {
      throw new Error(`missing token fixture cases for language ${name}`);
    }
  }
  for (const existing of collectExistingSnaps()) {
    if (!expectedSnaps.has(existing)) {
      throw new Error(`orphan snapshot ${existing} (run \`just snap-update\`)`);
    }
  }

  const detectCases = JSON.parse(
    readFileSync(join(ROOT, "fixtures", "detect.json"), "utf8"),
  ) as DetectFixture[];
  const renderCases = JSON.parse(
    readFileSync(join(ROOT, "fixtures", "render.json"), "utf8"),
  ) as RenderFixture[];
  if (detectCases.length === 0) throw new Error("loaded 0 detect fixture cases");
  if (renderCases.length === 0) throw new Error("loaded 0 render fixture cases");

  const needsBatch = targets.some((t) => t !== "js");
  const batch = needsBatch ? buildRequestBatch(cases, detectCases, renderCases) : new Uint8Array();

  const tmpDir = mkdtempSync(join(tmpdir(), "limn-parity-"));
  try {
    const results: TargetResult[] = [];
    for (const target of targets) {
      if (target === "js") {
        results.push(verifyJs(expectedLangs, cases, detectCases, renderCases));
      } else {
        const binPath = buildNativeAdapter(target, tmpDir);
        results.push(
          verifyBinaryTarget(target, binPath, batch, expectedLangs, cases, detectCases, renderCases),
        );
      }
    }

    let anyFailed = false;
    for (const res of results) {
      const label = res.target.padEnd(5);
      const ms = `${res.elapsedMs.toFixed(0)}ms`;
      if (res.failures.length === 0) {
        console.log(
          `✓ ${label} ${cases.length} snaps, ${detectCases.length} detect, ${renderCases.length} render (${ms})`,
        );
      } else {
        anyFailed = true;
        console.error(`✗ ${label} ${res.failures.length} failure(s) (${ms})`);
        for (const msg of res.failures) {
          console.error(`  ${msg.replaceAll("\n", "\n  ")}`);
        }
      }
    }

    if (anyFailed) process.exit(1);
  } finally {
    rmSync(tmpDir, { recursive: true, force: true });
  }
}

main();
