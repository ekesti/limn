import type { LangMeta, LangSpec } from "../tools/compiler/dsl/ir.ts";
import { CLIKE_LANGS } from "./clike/index.ts";
import { CONFIG_LANGS } from "./data/config.ts";
import { SCHEMA_LANGS } from "./data/schema.ts";
import { JS_LANGS } from "./js.ts";
import { CSS_LANGS } from "./markup/css.ts";
import { DOCS_LANGS } from "./markup/docs.ts";
import { HTML_LANGS } from "./markup/html.ts";
import { MARKDOWN_LANGS } from "./markup/markdown.ts";
import { SCRIPTING_LANGS } from "./scripting.ts";
import { FORMAT_LANGS } from "./shell/formats.ts";
import { POSIX_LANGS } from "./shell/posix.ts";
import { TERMINAL_LANGS } from "./shell/terminal.ts";

export const VM_LANGS: readonly LangSpec[] = [
  ...CLIKE_LANGS,
  ...CONFIG_LANGS,
  ...SCHEMA_LANGS,
  ...JS_LANGS,
  ...CSS_LANGS,
  ...DOCS_LANGS,
  ...HTML_LANGS,
  ...MARKDOWN_LANGS,
  ...SCRIPTING_LANGS,
  ...FORMAT_LANGS,
  ...POSIX_LANGS,
  ...TERMINAL_LANGS,
].sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));

export const ALL_LANGS: readonly LangMeta[] = VM_LANGS.filter(
  (l) => !l.internal,
);
