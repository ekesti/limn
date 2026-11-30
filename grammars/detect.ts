/**
 * Declarative language-detection rules compiled into Go, Rust, TypeScript, and Zig.
 * Single source of truth for `Detect` / `detect` across all runtimes.
 */

export const DETECT_MAX_BYTES = 4096;
export const DETECT_MIN_SCORE = 24;

export const DETECT_LANGS = [
  "go",
  "js",
  "ts",
  "jsx",
  "tsx",
  "py",
  "rs",
  "c",
  "cpp",
  "cs",
  "java",
  "kt",
  "swift",
  "zig",
  "dart",
  "php",
  "sql",
  "rb",
  "lua",
  "nix",
  "json",
  "yaml",
  "toml",
  "ini",
  "html",
  "xml",
  "css",
  "scss",
  "vue",
  "svelte",
  "astro",
  "md",
  "bash",
  "docker",
  "make",
  "diff",
] as const;

export type DetectLang = (typeof DETECT_LANGS)[number];
export type DetectHit = readonly [DetectLang, number];

export const DETECT_LANG_ID: Record<DetectLang, number> = Object.fromEntries(
  DETECT_LANGS.map((name, idx) => [name, idx]),
) as Record<DetectLang, number>;

export const DETECT_FLAG_JSX_TAG = 1 << 0;

export enum DetectLinePrefixFlag {
  AtCol0 = 1 << 0,
  NotRepeat = 1 << 1,
}

export enum DetectLineKind {
  Wrap = 0,
  KeySep = 1,
  Contains = 2,
}

export enum DetectLineFlag {
  TrimKey = 1 << 0,
  SpaceOrEol = 1 << 1,
}

export interface DetectShebangRule {
  readonly needle: string;
  readonly lang: string;
}

export interface DetectPrefixRule {
  readonly prefix: string;
  readonly lang: string;
  readonly fold?: boolean;
  readonly contains?: string;
  readonly anyOf?: readonly string[];
}

export interface DetectWrapRule {
  readonly open: number;
  readonly close: number;
  readonly hits: readonly DetectHit[];
}

export interface DetectLinePrefixRule {
  readonly prefix: string;
  readonly hits: readonly DetectHit[];
  readonly atCol0?: boolean;
  readonly notRepeat?: boolean;
}

export interface DetectLineRule {
  readonly kind: DetectLineKind;
  readonly a: string;
  readonly b?: string;
  readonly forbid?: string;
  readonly trimKey?: boolean;
  readonly spaceOrEol?: boolean;
  readonly hits: readonly DetectHit[];
  readonly altHits?: readonly DetectHit[];
}

export interface DetectWordRule {
  readonly word: string;
  readonly after?: string;
  readonly before?: string;
  readonly hits: readonly DetectHit[];
}

export interface DetectSymbolRule {
  readonly token: string;
  readonly hits: readonly DetectHit[];
  readonly advance?: number;
  readonly flag?: number;
}

export interface DetectBoostRule {
  readonly reqFlag: number;
  readonly src: DetectLang;
  readonly rival: DetectLang;
  readonly dst: DetectLang;
  readonly bonus: number;
  readonly winTie?: boolean;
}

export const DETECT_SHEBANGS: readonly DetectShebangRule[] = [
  { needle: "bash", lang: "bash" },
  { needle: "/sh", lang: "bash" },
  { needle: "zsh", lang: "bash" },
  { needle: "python", lang: "py" },
  { needle: "node", lang: "js" },
  { needle: "deno", lang: "js" },
  { needle: "bun", lang: "js" },
  { needle: "ruby", lang: "rb" },
  { needle: "lua", lang: "lua" },
  { needle: "php", lang: "php" },
];

export const DETECT_PREFIXES: readonly DetectPrefixRule[] = [
  { prefix: "<?php", lang: "php" },
  { prefix: "<?xml", lang: "xml" },
  { prefix: "<!doctype html", lang: "html", fold: true },
  { prefix: "GET ", lang: "http" },
  { prefix: "POST ", lang: "http" },
  { prefix: "PUT ", lang: "http" },
  { prefix: "DELETE ", lang: "http" },
  { prefix: "PATCH ", lang: "http" },
  { prefix: "HEAD ", lang: "http" },
  { prefix: "OPTIONS ", lang: "http" },
  { prefix: "HTTP/", lang: "http" },
  {
    prefix: "---\n",
    lang: "astro",
    contains: "\n---",
    anyOf: ["client:", "set:html", "<"],
  },
];

export const DETECT_WRAPS: readonly DetectWrapRule[] = [
  { open: "{".charCodeAt(0), close: "}".charCodeAt(0), hits: [["json", 25]] },
  { open: "[".charCodeAt(0), close: "]".charCodeAt(0), hits: [["json", 25]] },
];

const linePrefixes = (
  prefixes: readonly string[],
  hits: readonly DetectHit[],
): DetectLinePrefixRule[] => prefixes.map((prefix) => ({ prefix, hits }));

export const DETECT_LINE_PREFIXES: readonly DetectLinePrefixRule[] = [
  { prefix: "+", hits: [["diff", 6]], atCol0: true, notRepeat: true },
  { prefix: "-", hits: [["diff", 6]], atCol0: true, notRepeat: true },
  ...linePrefixes(["# ", "## ", "### "], [["md", 35]]),
  { prefix: "#include ", hits: [["c", 80], ["cpp", 80]] },
  { prefix: "```", hits: [["md", 50]] },
  ...linePrefixes(["@import ", "@media ", "@layer "], [["css", 45], ["scss", 45]]),
  ...linePrefixes(["@mixin ", "@include ", "@use "], [["scss", 90]]),
  { prefix: "@@ ", hits: [["diff", 150]] },
  { prefix: ".PHONY:", hits: [["make", 120]] },
  { prefix: "$", hits: [["scss", 35]] },
  ...linePrefixes(["FROM ", "RUN ", "ENTRYPOINT ", "WORKDIR "], [["docker", 120]]),
  { prefix: "diff --git ", hits: [["diff", 150]] },
  ...linePrefixes(["ifneq ", "ifeq "], [["make", 120]]),
  ...linePrefixes(["import java.", "import javax."], [["java", 200]]),
  { prefix: "import 'package:", hits: [["dart", 150]] },
  { prefix: "package ", hits: [["go", 70], ["java", 40], ["kt", 40]] },
  { prefix: "using System", hits: [["cs", 180]] },
];

export const DETECT_LINE_RULES: readonly DetectLineRule[] = [
  {
    kind: DetectLineKind.Wrap,
    a: "[",
    b: "]",
    forbid: ",\"'",
    hits: [["toml", 25], ["ini", 25]],
  },
  {
    kind: DetectLineKind.KeySep,
    a: ":",
    spaceOrEol: true,
    hits: [["yaml", 14]],
  },
  {
    kind: DetectLineKind.KeySep,
    a: "=",
    b: "\"'[",
    trimKey: true,
    hits: [["ini", 8]],
    altHits: [["toml", 8]],
  },
  {
    kind: DetectLineKind.Contains,
    a: '":',
    hits: [["json", 8]],
  },
  {
    kind: DetectLineKind.Contains,
    a: ";",
    b: "=",
    forbid: "{",
    hits: [["nix", 8]],
  },
];

const words = (
  list: readonly string[],
  hits: readonly DetectHit[],
): DetectWordRule[] => list.map((word) => ({ word, hits }));

export const DETECT_WORDS: readonly DetectWordRule[] = [
  { word: "func", hits: [["go", 45], ["swift", 45]] },
  { word: "fmt", after: ".", hits: [["go", 80]] },
  ...words(["chan", "defer", "fallthrough", "go"], [["go", 40]]),
  ...words(["const", "let", "async", "await", "export", "import"], [["js", 10], ["ts", 10]]),
  ...words(["function", "typeof", "undefined"], [["js", 25], ["ts", 20]]),
  { word: "console", after: ".log", hits: [["js", 40], ["ts", 30]] },
  { word: "document", after: ".", hits: [["js", 25]] },
  { word: "interface", hits: [["ts", 45], ["tsx", 35]] },
  { word: "satisfies", hits: [["ts", 60]] },
  { word: "className", after: "=", hits: [["jsx", 60], ["tsx", 65]] },
  ...words(["def", "None", "True", "False"], [["py", 25]]),
  { word: "__init__", hits: [["py", 100]] },
  { word: "elif", hits: [["py", 30], ["bash", 30]] },
  { word: "self", after: ".", hits: [["py", 35]] },
  ...words(["mut", "pub", "crate", "match"], [["rs", 30]]),
  { word: "println", after: "!", hits: [["rs", 90]] },
  { word: "impl", hits: [["rs", 45]] },
  { word: "std", after: "::", hits: [["cpp", 90]] },
  ...words(["iostream", "vector"], [["cpp", 80]]),
  { word: "template", after: "<", hits: [["cpp", 70]] },
  { word: "nullptr", hits: [["cpp", 60]] },
  { word: "Console", after: ".", hits: [["cs", 90]] },
  { word: "System", after: ".out.", hits: [["java", 100]] },
  { word: "main", before: "public static void ", hits: [["java", 150]] },
  { word: "companion", after: " object", hits: [["kt", 120]] },
  { word: "fun", hits: [["kt", 40]] },
  ...words(["val", "when", "object"], [["kt", 25]]),
  { word: "guard", after: " let ", hits: [["swift", 120]] },
  { word: "comptime", hits: [["zig", 120]] },
  { word: "orelse", hits: [["zig", 80]] },
  { word: "BuildContext", hits: [["dart", 120]] },
  { word: "Widget", hits: [["dart", 90]] },
  ...words(["SELECT", "select"], [["sql", 60]]),
  ...words(["FROM", "WHERE"], [["sql", 40]]),
  { word: "pkgs", hits: [["nix", 80]] },
  { word: "mkDerivation", hits: [["nix", 150]] },
  { word: "nixpkgs", hits: [["nix", 90]] },
  { word: "local", hits: [["lua", 35]] },
  { word: "elseif", hits: [["lua", 60]] },
  { word: "attr_accessor", hits: [["rb", 120]] },
  { word: "end", after: "\n", hits: [["rb", 25]] },
  { word: "echo", hits: [["bash", 25]] },
  ...words(["then", "fi", "done"], [["bash", 30]]),
  { word: "esac", hits: [["bash", 80]] },
  ...words(["struct", "enum"], [["rs", 10], ["go", 10], ["zig", 15], ["swift", 10]]),
  { word: "nil", hits: [["go", 15], ["lua", 15], ["rb", 15], ["swift", 15]] },
  { word: "xmlns", after: "=", hits: [["xml", 70]] },
  { word: "v", after: "-for=", hits: [["vue", 90]] },
  { word: "v", after: "-if=", hits: [["vue", 90]] },
  { word: "on", after: ":click", hits: [["svelte", 90]] },
];

export const DETECT_SYMBOLS: readonly DetectSymbolRule[] = [
  { token: ":=", hits: [["go", 40]], advance: 2 },
  { token: ": string", hits: [["ts", 40], ["tsx", 30]] },
  { token: ": number", hits: [["ts", 40], ["tsx", 30]] },
  { token: ": boolean", hits: [["ts", 40], ["tsx", 30]] },
  { token: "/>", hits: [], advance: 2, flag: DETECT_FLAG_JSX_TAG },
  { token: "<template>", hits: [["vue", 120]] },
  { token: "<script setup", hits: [["vue", 150]] },
  { token: "<html", hits: [["html", 80]] },
  { token: "<div", hits: [["html", 35]] },
  { token: "<span", hits: [["html", 35]] },
  { token: "<svg", hits: [["xml", 70]] },
  { token: "{#if ", hits: [["svelte", 140]] },
  { token: "{#each ", hits: [["svelte", 140]] },
  { token: "@import(", hits: [["zig", 120]] },
  { token: "@State ", hits: [["swift", 80]] },
  { token: "&mut ", hits: [["rs", 70]] },
];

export const DETECT_BOOSTS: readonly DetectBoostRule[] = [
  {
    reqFlag: DETECT_FLAG_JSX_TAG,
    src: "ts",
    rival: "js",
    dst: "tsx",
    bonus: 30,
  },
  {
    reqFlag: DETECT_FLAG_JSX_TAG,
    src: "js",
    rival: "ts",
    dst: "jsx",
    bonus: 30,
    winTie: true,
  },
];

export interface IndexedRules<T> {
  readonly items: readonly T[];
  readonly idx: readonly number[]; // 129-entry CSR prefix-sum index for ASCII bytes 0..127
}

function buildByteIndex<T>(
  rules: readonly T[],
  keyOf: (rule: T) => string,
  label: string,
): IndexedRules<T> {
  if (rules.length > 255) {
    throw new Error(`detect ${label}: too many rules (${rules.length} > 255)`);
  }
  const buckets: T[][] = Array.from({ length: 128 }, () => []);
  for (const r of rules) {
    const key = keyOf(r);
    if (!key) {
      throw new Error(`detect ${label}: empty key`);
    }
    const b = key.charCodeAt(0);
    if (b >= 128) {
      throw new Error(`detect ${label}: non-ASCII first byte in ${JSON.stringify(key)}`);
    }
    buckets[b]!.push(r);
  }
  const items: T[] = [];
  const idx: number[] = new Array(129);
  for (let b = 0; b < 128; b++) {
    idx[b] = items.length;
    for (const r of buckets[b]!) items.push(r);
  }
  idx[128] = items.length;
  return { items, idx };
}

export const COMPILED_DETECT = {
  linePrefixes: buildByteIndex(DETECT_LINE_PREFIXES, (r) => r.prefix, "linePrefixes"),
  words: buildByteIndex(DETECT_WORDS, (r) => r.word, "words"),
  symbols: buildByteIndex(DETECT_SYMBOLS, (r) => r.token, "symbols"),
} as const;
