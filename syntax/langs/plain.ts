import { defineLang } from "../dsl/index.ts";

export default defineLang(
  {
    name: "plain",
    aliases: ["text", "txt", "plaintext"],
    group: "shell",
  },
  (g) => {
    g.mode("root");
  },
);
