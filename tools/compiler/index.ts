import { parseArgs } from "node:util";
import { DETECT_LANGS } from "./detect.ts";
import { ALL_LANGS, VM_LANGS } from "./grammars.ts";
import { THEMES, TOKEN_KEYS } from "../../themes/index.ts";
import { encodeAllLangs, type EncodedLang } from "./bytecode/encode.ts";
import { assertValidLangs } from "./lower/index.ts";
import { assertHex, assertUnique, type GeneratedFile } from "./emit/common.ts";
import { generateGo } from "./emit/go.ts";
import { generateRust } from "./emit/rust.ts";
import { generateTS } from "./emit/ts.ts";
import { generateZig } from "./emit/zig.ts";

function checkSpecs(): void {
  assertUnique(THEMES, "theme");
  for (const th of THEMES) {
    assertHex(th.bg, `theme ${th.name} bg`);
    assertHex(th.fg, `theme ${th.name} fg`);
    assertHex(th.numbers, `theme ${th.name} numbers`);
    for (const key of TOKEN_KEYS) {
      assertHex(th.tokens[key], `theme ${th.name} token ${key}`);
    }
  }
  assertUnique(ALL_LANGS, "lang");
  const detectSet = new Set(DETECT_LANGS);
  const missingInDetect = ALL_LANGS.map((l) => l.name).filter(
    (name) => !detectSet.has(name),
  );
  if (missingInDetect.length > 0) {
    console.warn(
      `[warn] grammars not yet in tools/detect/model.json: ${missingInDetect.join(", ")} (retrain via tools/detect)`,
    );
  }
}

function checkRustFeatureDeps(encodedLangs: readonly EncodedLang[]): void {
  const byName = new Map(encodedLangs.map((e) => [e.spec.name, e.spec]));
  const allowsGroup = (target: { group: string; rustCfg?: string }, group: string): boolean => {
    if (!target.rustCfg) return target.group === group;
    return target.rustCfg.includes(`feature = "lang-${group}"`);
  };
  for (const enc of encodedLangs) {
    const src = enc.spec;
    const srcGroup = src.group;
    if (enc.baseLang) {
      const base = byName.get(enc.baseLang);
      if (!base || !allowsGroup(base, srcGroup)) {
        throw new Error(
          `rust feature dependency error: ${src.name} (lang-${srcGroup}) uses baseLang ${enc.baseLang} which is not enabled under lang-${srcGroup}`,
        );
      }
    }
    for (const depName of enc.embeds) {
      const dep = byName.get(depName);
      if (!dep || !allowsGroup(dep, srcGroup)) {
        throw new Error(
          `rust feature dependency error: ${src.name} (lang-${srcGroup}) directly embeds ${depName} which is not enabled under lang-${srcGroup}`,
        );
      }
    }
  }
}

async function main(): Promise<void> {
  const { values } = parseArgs({
    args: Bun.argv.slice(2),
    options: { check: { type: "boolean", default: false } },
  });

  checkSpecs();
  assertValidLangs(VM_LANGS);

  const bundle = encodeAllLangs(VM_LANGS);
  checkRustFeatureDeps(bundle.langs);
  const outputs: GeneratedFile[] = [
    ...generateGo(bundle),
    ...generateRust(bundle),
    ...generateTS(bundle),
    ...generateZig(bundle),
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
