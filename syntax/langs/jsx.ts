import { jsLang } from "../dsl/index.ts";

export default jsLang({
  name: "jsx",
  extensions: ["jsx"],
  typed: false,
  jsx: true,
});
