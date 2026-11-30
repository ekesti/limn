import { markupLang, type SyntaxLang } from "../dsl/index.ts";

const lang: SyntaxLang = markupLang({
  name: "svelte",
  extensions: ["svelte"],
  htmlMode: true,
  braceExprJS: true,
  svelteBlocks: true,
  directives: true,
});

export default lang;
