import { codeLang, type LangSpec } from "../tools/compiler/dsl/index.ts";

const protoLang: LangSpec = codeLang({
  name: "proto",
  aliases: ["protobuf"],
  group: "data",
  extensions: ["proto"],
  keywords:
    "edition enum export extend extensions import map message oneof option optional package public repeated required reserved returns rpc service stream syntax to weak",
  types:
    "bool bytes double fixed32 fixed64 float int32 int64 sfixed32 sfixed64 sint32 sint64 string uint32 uint64",
  constants: "true false",
  typeAfterKeywords: "message enum service extend oneof",
  lineComments: ["//"],
  blockComment: ["/*", "*/"],
  quotes: "\"'",
  stringEscapes: true,
});

export default protoLang;
