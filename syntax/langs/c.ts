import { esc, codeLang, cPreproc, cs, lit, p, sepNumber } from "../dsl/index.ts";

export default codeLang({
  name: "c",
  aliases: ["h"],
  group: "systems",
  extensions: ["c", "h"],
  rules: (g, ctx) => [
    ...cPreproc(g, ctx),
    lit("->", "oper", { trans: g.push(ctx.afterDot!) }),
    sepNumber({ sep: "'", suffix: "uUlLfF" }),
  ],
  words: {
    keywords:
      "alignas alignof auto break case const constexpr continue default do else enum extern for goto if inline register restrict return sizeof static static_assert struct switch thread_local typedef typeof union volatile while",
    types:
      "bool char double float int long short signed unsigned void size_t ssize_t ptrdiff_t int8_t int16_t int32_t int64_t uint8_t uint16_t uint32_t uint64_t FILE",
    constants: "true false NULL nullptr",
    typeAfter: "struct enum union typedef",
  },
  comments: { line: "//", block: ["/*", "*/"] },
  strings: [
    { quote: '"', prefix: ["u8", "u", "U", "L"], escape: esc.backslash("hex2", "u4", "u8", "oct3") },
    { quote: "'", prefix: ["u8", "u", "U", "L"], escape: esc.backslash("hex2", "u4", "u8", "oct3") },
    { quote: '"', escape: esc.backslash("hex2", "u4", "u8", "oct3") },
    { quote: "'", escape: esc.backslash("hex2", "u4", "u8", "oct3") },
  ],
  numberSuffix: p.span(cs.of("uUlLfF"), { min: 1 }),
});
