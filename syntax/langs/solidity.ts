import { codeLang, esc, strSpec } from "../dsl/index.ts";

const SOL_INT_TYPES = [
  ...Array.from({ length: 32 }, (_, i) => `uint${(i + 1) * 8}`),
  ...Array.from({ length: 32 }, (_, i) => `int${(i + 1) * 8}`),
  ...Array.from({ length: 32 }, (_, i) => `bytes${i + 1}`),
].join(" ");

export default codeLang({
  name: "solidity",
  aliases: ["sol"],
  group: "app",
  extensions: ["sol"],
  words: {
    keywords:
      "abstract anonymous as assembly break calldata catch constant constructor continue contract delete do else emit enum error event external fallback for function if immutable import indexed interface internal is library mapping memory modifier new override payable pragma private public pure receive return returns revert storage struct super this throw try type unchecked using view virtual while",
    types: `address bool byte bytes int string uint fixed ufixed ${SOL_INT_TYPES}`,
    constants: "true false wei gwei ether seconds minutes hours days weeks",
    typeAfter: "contract interface library struct enum error event is new",
  },
  comments: { line: "//", block: ["/*", "*/"] },
  strings: [strSpec('"', "'").escape(esc.backslash("hex2", "u4"))],
});
