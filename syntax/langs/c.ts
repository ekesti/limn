import { codeLang, cPreproc, cs, esc, lit, p, sepNumber, strSpec } from "../dsl/index.ts";

const cEsc = esc.backslash("hex2", "u4", "u8", "oct3");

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
      "alignas alignof auto break case const constexpr continue default do else enum extern for goto if inline register restrict return sizeof static static_assert struct switch thread_local typedef typeof typeof_unqual union volatile while _Alignas _Alignof _Atomic _Complex _Generic _Imaginary _Noreturn _Static_assert _Thread_local",
    types:
      "bool _Bool char double float int long short signed unsigned void size_t ssize_t ptrdiff_t int8_t int16_t int32_t int64_t uint8_t uint16_t uint32_t uint64_t FILE",
    constants: "true false NULL nullptr",
    typeAfter: "struct enum union typedef",
  },
  comments: { line: "//", block: ["/*", "*/"] },
  strings: [
    strSpec('"', "'").prefix(["u8", "u", "U", "L"]).escape(cEsc),
    strSpec('"', "'").escape(cEsc),
  ],
  numberSuffix: p.span(cs.of("uUlLfF"), { min: 1 }),
});
