import { parseArgs } from "node:util";
import { THEMES, TOKEN_KEYS, type ThemeSpec } from "../../themes/index.ts";
import { encodeAllLangs } from "./bytecode/encode.ts";
import { type DetectData, loadDetectModel } from "./detect.ts";
import {
  assertHex,
  assertUnique,
  type CompileInput,
  type GeneratedFile,
} from "./emit/common.ts";
import { generateGo } from "./emit/go.ts";
import { generateRust } from "./emit/rust.ts";
import { generateTS } from "./emit/ts.ts";
import { generateZig } from "./emit/zig.ts";
import { loadGrammars } from "./grammars.ts";
import type { LangMeta } from "./ir.ts";
import { assertValidLangs } from "./lower/index.ts";

function checkSpecs(
  publicLangs: readonly LangMeta[],
  themes: readonly ThemeSpec[],
  detect: DetectData,
): void {
  assertUnique(themes, "theme");
  for (const th of themes) {
    assertHex(th.bg, `theme ${th.name} bg`);
    assertHex(th.fg, `theme ${th.name} fg`);
    assertHex(th.numbers, `theme ${th.name} numbers`);
    for (const key of TOKEN_KEYS) {
      assertHex(th.tokens[key], `theme ${th.name} token ${key}`);
    }
  }
  assertUnique(publicLangs, "lang");
  const seenFilenames = new Map<string, string>();
  const seenExts = new Map<string, string>();
  for (const lang of publicLangs) {
    for (const f of lang.filenames ?? []) {
      const prev = seenFilenames.get(f);
      if (prev) {
        throw new Error(`duplicate filename ${JSON.stringify(f)} in ${prev} and ${lang.name}`);
      }
      seenFilenames.set(f, lang.name);
    }
    for (const ext of lang.extensions ?? []) {
      const prev = seenExts.get(ext);
      if (prev) {
        throw new Error(`duplicate extension ${JSON.stringify(ext)} in ${prev} and ${lang.name}`);
      }
      seenExts.set(ext, lang.name);
    }
  }
  const detectSet = new Set(detect.langs);
  const missingInDetect = publicLangs
    .map((l) => l.name)
    .filter((name) => !detectSet.has(name));
  if (missingInDetect.length > 0) {
    console.warn(
      `[warn] grammars not yet in tools/detect/model.json: ${missingInDetect.join(", ")} (retrain via tools/detect)`,
    );
  }
}

async function main(): Promise<void> {
  const { values } = parseArgs({
    args: Bun.argv.slice(2),
    options: { check: { type: "boolean", default: false } },
  });

  const vmLangs = await loadGrammars();
  const publicLangs: readonly LangMeta[] = vmLangs.filter((l) => !l.internal);
  const detect = loadDetectModel();

  checkSpecs(publicLangs, THEMES, detect);
  assertValidLangs(vmLangs);

  const bundle = encodeAllLangs(vmLangs);
  const input: CompileInput = {
    bundle,
    publicLangs,
    themes: THEMES,
    detect,
  };
  const outputs: GeneratedFile[] = [
    ...generateGo(input),
    ...generateRust(input),
    ...generateTS(input),
    ...generateZig(input),
  ];

  if (values.check) {
    const stale: string[] = [];
    for (const [path, want] of outputs) {
      try {
        if ((await Bun.file(path).text()) !== want) stale.push(path);
      } catch {
        stale.push(`${path} (missing)`);
      }
    }
    if (stale.length > 0) {
      console.error(
        `generated files out of date (${stale.join(", ")}); run \`just gen\``,
      );
      process.exit(1);
    }
    return;
  }

  for (const [path, content] of outputs) {
    await Bun.write(path, content);
  }
}

await main();
