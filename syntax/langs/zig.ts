import { codeLang, hexFloat, lineSpan, sigilIdent, string } from "../dsl/index.ts";

export default codeLang({
  name: "zig",
  group: "clike",
  extensions: ["zig"],
  extraRules: [
    lineSpan("\\\\", "str"),
    string('"', { prefix: "@", escape: "backslash", emit: "plain" }),
    sigilIdent("@", { emit: "func" }),
    hexFloat({ sep: "_" }),
  ],
  words: {
    keywords:
      "addrspace align allowzero and anyframe anytype asm async await break callconv catch comptime const continue defer else enum errdefer error export extern fn for if inline linksection noalias noinline nosuspend or orelse packed pub resume return struct suspend switch test threadlocal try union unreachable usingnamespace var volatile while",
    types:
      "bool comptime_float comptime_int f16 f32 f64 f80 f128 i8 i16 i32 i64 i128 isize noreturn type u8 u16 u32 u64 u128 usize void anyerror",
    constants: "true false null undefined",
  },
  comments: { line: "//" },
  strings: [
    { quote: '"', escape: "backslash" },
    { quote: "'", escape: "backslash" },
  ],
});
