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
  readonly key: string;
  readonly off: number;
  readonly cnt: number;
}

interface RawDetectModel {
  readonly name: string;
  readonly limn_commit?: string;
  readonly feat_mode: "binary";
  readonly norm_mode: "l2";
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

function asciiCompare(a: string, b: string): number {
  const n = Math.min(a.length, b.length);
  for (let i = 0; i < n; i++) {
    const d = a.charCodeAt(i) - b.charCodeAt(i);
    if (d !== 0) return d;
  }
  return a.length - b.length;
}

const rawModel = JSON.parse(
  readFileSync(new URL("./detect_model.json", import.meta.url), "utf8"),
) as RawDetectModel;

if (rawModel.feat_mode !== "binary" || rawModel.norm_mode !== "l2") {
  throw new Error(
    `unsupported detect_model.json mode: feat=${rawModel.feat_mode}, norm=${rawModel.norm_mode}`,
  );
}
if (rawModel.languages.length !== rawModel.bias.length) {
  throw new Error("detect_model.json languages/bias length mismatch");
}

export const DETECT_MODEL_NAME = rawModel.name;
export const DETECT_LANGS: readonly string[] = rawModel.languages;
export const DETECT_BIAS: readonly number[] = rawModel.bias;

const sortedFeatures = [...rawModel.features].sort((a, b) =>
  asciiCompare(a[0], b[0]),
);

const compiledFeats: DetectFeat[] = [];
const compiledEntries: DetectWeight[] = [];
for (const [key, pairs] of sortedFeatures) {
  const off = compiledEntries.length;
  for (const [lang, weight] of pairs) {
    compiledEntries.push({ lang, weight });
  }
  compiledFeats.push({ key, off, cnt: pairs.length });
}

export const DETECT_FEATS: readonly DetectFeat[] = compiledFeats;
export const DETECT_ENTRIES: readonly DetectWeight[] = compiledEntries;
