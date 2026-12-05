import { braceExprRules, markupLang } from "../dsl/index.ts";

export default markupLang({
  name: "svelte",
  extensions: ["svelte"],
  embedTags: true,
  directives: ["on:", "bind:", "use:", "class:"],
  extend: (g) => braceExprRules("js", { svelteBlocks: true, g }),
});
