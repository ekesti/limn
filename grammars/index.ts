import type { LangMeta, LangSpec } from "../compiler/ir.ts";
import { CLIKE_LANGS } from "./clike.ts";
import { DATA_LANGS } from "./data.ts";
import { FORMAT_VM_LANGS } from "./formats.ts";
import { JS_VM_LANGS } from "./js.ts";
import { MARKUP_LANGS } from "./markup.ts";
import { SCRIPTING_LANGS } from "./scripting.ts";
import { SHELL_VM_LANGS } from "./shell.ts";

export const VM_LANGS: readonly LangSpec[] = [
  ...CLIKE_LANGS,
  ...DATA_LANGS,
  ...FORMAT_VM_LANGS,
  ...JS_VM_LANGS,
  ...MARKUP_LANGS,
  ...SCRIPTING_LANGS,
  ...SHELL_VM_LANGS,
].sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));

export const ALL_LANGS: readonly LangMeta[] = VM_LANGS.filter(
  (l) => !l.internal,
);
