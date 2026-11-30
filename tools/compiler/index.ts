import { parseArgs } from "node:util";
import { DETECT_LANGS } from "../../grammars/detect.ts";
import { ALL_LANGS, VM_LANGS } from "../../grammars/index.ts";
import { THEMES, TOKEN_KEYS } from "../../themes/index.ts";
import { encodeAllLangs } from "./bytecode/encode.ts";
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
      `[warn] grammars not yet in grammars/detect_model.json: ${missingInDetect.join(", ")} (retrain via tools/detect)`,
    );
  }
}

async function main(): Promise<void> {
  const { values } = parseArgs({
    args: Bun.argv.slice(2),
    options: { check: { type: "boolean", default: false } },
  });

  checkSpecs();

  const encodedLangs = encodeAllLangs(VM_LANGS);
  const outputs: GeneratedFile[] = [
    ...generateGo(encodedLangs),
    ...generateRust(encodedLangs),
    ...generateTS(encodedLangs),
    ...generateZig(encodedLangs),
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
