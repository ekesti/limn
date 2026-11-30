import { readdirSync } from "node:fs";
import type { LangMeta, LangSpec } from "./dsl/ir.ts";

const GRAMMARS_DIR = new URL("../../grammars/", import.meta.url);

async function loadGrammars(): Promise<readonly LangSpec[]> {
  const files = readdirSync(GRAMMARS_DIR)
    .filter((f) => f.endsWith(".ts") && f !== "detect.ts")
    .sort();

  const specs: LangSpec[] = [];
  for (const file of files) {
    const mod = (await import(new URL(file, GRAMMARS_DIR).href)) as {
      default?: LangSpec | readonly LangSpec[];
    };
    const exported = mod.default;
    if (!exported) {
      throw new Error(`grammars/${file}: missing default LangSpec export`);
    }
    const list = Array.isArray(exported) ? exported : [exported];
    const stem = file.slice(0, -3);
    if (list[0]!.name !== stem) {
      throw new Error(
        `grammars/${file}: primary language name ${JSON.stringify(list[0]!.name)} does not match filename ${JSON.stringify(stem)}`,
      );
    }
    specs.push(...list);
  }
  return specs.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
}

export const VM_LANGS: readonly LangSpec[] = await loadGrammars();

export const ALL_LANGS: readonly LangMeta[] = VM_LANGS.filter(
  (l) => !l.internal,
);
