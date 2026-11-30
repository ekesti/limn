import { readdirSync } from "node:fs";
import type { SyntaxLang } from "../../syntax/dsl/lang.ts";
import type { LangMeta, LangSpec } from "./ir.ts";
import { isSyntaxLang, lowerLang } from "./lower/index.ts";

const LANGS_DIR = new URL("../../syntax/langs/", import.meta.url);

type ExportedLang = LangSpec | SyntaxLang;

async function loadGrammars(): Promise<readonly LangSpec[]> {
  const files = readdirSync(LANGS_DIR)
    .filter((f) => f.endsWith(".ts"))
    .sort();

  const specs: LangSpec[] = [];
  for (const file of files) {
    const mod = (await import(new URL(file, LANGS_DIR).href)) as {
      default?: ExportedLang | readonly ExportedLang[];
    };
    const exported = mod.default;
    if (!exported) {
      throw new Error(`syntax/langs/${file}: missing default LangSpec export`);
    }
    const list = Array.isArray(exported) ? exported : [exported];
    const stem = file.slice(0, -3);
    if (list[0]!.name !== stem) {
      throw new Error(
        `syntax/langs/${file}: primary language name ${JSON.stringify(list[0]!.name)} does not match filename ${JSON.stringify(stem)}`,
      );
    }
    for (const item of list) {
      specs.push(isSyntaxLang(item) ? lowerLang(item) : item);
    }
  }
  return specs.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
}

export const VM_LANGS: readonly LangSpec[] = await loadGrammars();

export const ALL_LANGS: readonly LangMeta[] = VM_LANGS.filter(
  (l) => !l.internal,
);
