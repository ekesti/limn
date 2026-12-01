import { markupLang, mustacheRule } from "../dsl/index.ts";

export default markupLang({
  name: "vue",
  extensions: ["vue"],
  embedTags: true,
  directives: ["v-", ":", "@", "#"],
  extend: () => ({ root: [mustacheRule("js")] }),
});
