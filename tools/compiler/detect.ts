import { readFileSync } from "node:fs";

export const DETECT_MAX_BYTES = 4096;

export interface DetectShebangRule {
  readonly needle: string;
  readonly lang: string;
}

export interface DetectPrefixRule {
  readonly prefix: string;
  readonly lang: string;
  readonly fold?: boolean;
}

export interface DetectWeight {
  readonly lang: number;
  readonly weight: number;
}

export interface DetectFeat {
  readonly hash: number;
  readonly off: number;
  readonly cnt: number;
}

interface RawDetectModel {
  readonly name: string;
  readonly languages: readonly string[];
  readonly bias: readonly number[];
  readonly features: ReadonlyArray<
    readonly [string, ReadonlyArray<readonly [number, number]>]
  >;
}

// Fast O(1) deterministic shebang and header rules.
export const DETECT_SHEBANGS: readonly DetectShebangRule[] = [
  { needle: "bash", lang: "bash" },
  { needle: "zsh", lang: "bash" },
  { needle: "fish", lang: "bash" },
  { needle: "pwsh", lang: "powershell" },
  { needle: "/sh", lang: "bash" },
  { needle: " sh", lang: "bash" },
  { needle: "\tsh", lang: "bash" },
  { needle: "python", lang: "py" },
  { needle: "node", lang: "js" },
  { needle: "deno", lang: "js" },
  { needle: "bun", lang: "js" },
  { needle: "ruby", lang: "rb" },
  { needle: "lua", lang: "lua" },
  { needle: "php", lang: "php" },
  { needle: "Rscript", lang: "r" },
];

export const DETECT_PREFIXES: readonly DetectPrefixRule[] = [
  { prefix: "<?php", lang: "php" },
  { prefix: "<?xml", lang: "xml" },
  { prefix: "<!doctype html", lang: "html", fold: true },
  { prefix: "diff --git ", lang: "diff" },
  { prefix: "HTTP/1.", lang: "http" },
  { prefix: "HTTP/2", lang: "http" },
];

function fnv32ASCII(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i) & 0xff;
    h = Math.imul(h, 16777619) >>> 0;
  }
  return h >>> 0;
}

const rawModel = JSON.parse(
  readFileSync(new URL("../detect/model.json", import.meta.url), "utf8"),
) as RawDetectModel;

if (rawModel.languages.length !== rawModel.bias.length) {
  throw new Error("tools/detect/model.json languages/bias length mismatch");
}

export const DETECT_MODEL_NAME = rawModel.name;
export const DETECT_LANGS: readonly string[] = rawModel.languages;
export const DETECT_BIAS: readonly number[] = rawModel.bias;

const hashedFeatures = rawModel.features.map(([key, pairs]) => ({
  key,
  hash: fnv32ASCII(key),
  pairs,
}));
hashedFeatures.sort((a, b) => a.hash - b.hash);

const compiledFeats: DetectFeat[] = [];
const compiledEntries: DetectWeight[] = [];
for (let i = 0; i < hashedFeatures.length; i++) {
  const f = hashedFeatures[i]!;
  if (i > 0 && hashedFeatures[i - 1]!.hash === f.hash) {
    throw new Error(
      `tools/detect/model.json FNV-1a u32 hash collision between ${JSON.stringify(hashedFeatures[i - 1]!.key)} and ${JSON.stringify(f.key)}`,
    );
  }
  const off = compiledEntries.length;
  if (off > 0xffff) {
    throw new Error(`tools/detect/model.json entry offset overflow: ${off}`);
  }
  for (const [lang, weight] of f.pairs) {
    compiledEntries.push({ lang, weight });
  }
  compiledFeats.push({ hash: f.hash, off, cnt: f.pairs.length });
}

export const DETECT_FEATS: readonly DetectFeat[] = compiledFeats;
export const DETECT_ENTRIES: readonly DetectWeight[] = compiledEntries;
