import { esc, codeLang } from "../dsl/index.ts";

export default codeLang({
  name: "thrift",
  group: "data",
  extensions: ["thrift"],
  words: {
    keywords:
      "async const cpp_include enum exception extends include namespace oneway optional required senum service struct throws typedef union void",
    types: "binary bool byte double i16 i32 i64 list map set string uuid",
    constants: "true false",
    typeAfter: "struct union exception enum service typedef",
  },
  comments: { line: ["//", "#"], block: ["/*", "*/"] },
  strings: [
    { quote: '"', escape: esc.backslash("hex2", "u4", "u8", "oct3") },
    { quote: "'", escape: esc.backslash("hex2", "u4", "u8", "oct3") },
  ],
});
