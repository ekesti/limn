import { type LangSpec, markupLang } from "../dsl/index.ts";

const lang: LangSpec = markupLang({
  name: "svelte",
  extensions: ["svelte"],
  htmlMode: true,
  braceExprJS: true,
  svelteBlocks: true,
  directives: true,
});

export default lang;
