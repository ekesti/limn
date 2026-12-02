import { jsLang } from "../dsl/index.ts";

export default jsLang({
  name: "tsx",
  extensions: ["tsx"],
  typed: true,
  jsx: true,
});
