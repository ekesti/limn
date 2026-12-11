import { markupLang, mustacheRule } from "../dsl/index.ts";

export default markupLang({
  name: "vue",
  aliases: ["vue-html"],
  extensions: ["vue"],
  embedTags: true,
  directives: ["v-", ":", "@", "#"],
  extend: () => ({ root: [mustacheRule("js")] }),
});
