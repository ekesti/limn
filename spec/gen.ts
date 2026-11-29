import { parseArgs } from "node:util";
import { assertHex, assertUnique, type GeneratedFile } from "./gen/common.ts";
import { generateGo } from "./gen/go.ts";
import { generateRust } from "./gen/rust.ts";
import { CODE_LANGS } from "./langs.ts";
import { ALL_LANGS } from "./registry.ts";
import { THEMES, TOKEN_KEYS } from "./themes.ts";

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
  assertUnique(CODE_LANGS, "code lang");
  assertUnique(ALL_LANGS, "registry lang");

  const metaByName = new Map(ALL_LANGS.map((l) => [l.name, l]));
  for (const lang of CODE_LANGS) {
    const meta = metaByName.get(lang.name);
    if (!meta || meta.group !== lang.group) {
      throw new Error(`registry entry mismatch for ${lang.name}`);
    }
  }
}

async function main(): Promise<void> {
  const { values } = parseArgs({
    args: Bun.argv.slice(2),
    options: { check: { type: "boolean", default: false } },
  });

  checkSpecs();

  const outputs: GeneratedFile[] = [...generateGo(), ...generateRust()];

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
      console.error(`generated files out of date (${stale.join(", ")}); run \`just gen\``);
      process.exit(1);
    }
    return;
  }

  for (const [path, content] of outputs) {
    await Bun.write(path, content);
  }
}

await main();
