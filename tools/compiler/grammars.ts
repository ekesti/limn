import { readdirSync } from "node:fs";
import type { SyntaxLang } from "../../syntax/dsl/rules.ts";
import type { LangSpec } from "./ir.ts";
import { lowerLang } from "./lower/index.ts";

const DEFAULT_LANGS_DIR = new URL("../../syntax/langs/", import.meta.url);

/** Loads and lowers every grammar module in `syntax/langs/` in sorted name order. */
export async function loadGrammars(
  langsDir: URL = DEFAULT_LANGS_DIR,
): Promise<readonly LangSpec[]> {
  const files = readdirSync(langsDir)
    .filter((f) => f.endsWith(".ts"))
    .sort();

  const specs: LangSpec[] = [];
  for (const file of files) {
    const mod = (await import(new URL(file, langsDir).href)) as {
      default?: SyntaxLang | readonly SyntaxLang[];
    };
    const exported = mod.default;
    if (!exported) {
      throw new Error(`syntax/langs/${file}: missing default SyntaxLang export`);
    }
    const list = Array.isArray(exported) ? exported : [exported];
    const stem = file.slice(0, -3);
    if (list[0]!.name !== stem) {
      throw new Error(
        `syntax/langs/${file}: primary language name ${JSON.stringify(list[0]!.name)} does not match filename ${JSON.stringify(stem)}`,
      );
    }
    for (const item of list) {
      specs.push(lowerLang(item));
    }
  }
  return specs.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
}
