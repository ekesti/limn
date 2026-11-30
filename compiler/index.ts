import { parseArgs } from "node:util";
import { THEMES, TOKEN_KEYS } from "../themes/index.ts";
import { ALL_LANGS } from "../grammars/index.ts";
import { assertHex, assertUnique, type GeneratedFile } from "./common.ts";
import { generateGo } from "./go.ts";
import { generateRust } from "./rust.ts";
import { generateTS } from "./ts.ts";
import { generateZig } from "./zig.ts";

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
}

async function main(): Promise<void> {
  const { values } = parseArgs({
    args: Bun.argv.slice(2),
    options: { check: { type: "boolean", default: false } },
  });

  checkSpecs();

  const outputs: GeneratedFile[] = [
    ...generateGo(),
    ...generateRust(),
    ...generateTS(),
    ...generateZig(),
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
