import { codeLang } from "../dsl/index.ts";

export default codeLang({
  name: "proto",
  aliases: ["protobuf"],
  group: "data",
  extensions: ["proto"],
  words: {
    keywords:
      "edition enum export extend extensions import map message oneof option optional package public repeated required reserved returns rpc service stream syntax to weak",
    types:
      "bool bytes double fixed32 fixed64 float int32 int64 sfixed32 sfixed64 sint32 sint64 string uint32 uint64",
    constants: "true false",
    typeAfter: "message enum service extend oneof",
  },
  comments: { line: "//", block: ["/*", "*/"] },
  strings: [
    { quote: '"', escape: "backslash" },
    { quote: "'", escape: "backslash" },
  ],
});
