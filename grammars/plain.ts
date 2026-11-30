import type { LangSpec } from "../tools/compiler/dsl/index.ts";

const plainSpec: LangSpec = {
  name: "plain",
  aliases: ["text", "txt"],
  group: "shell",
  tables: [],
  modes: [{ name: "root", rules: [] }],
};

export default plainSpec;
