import { type CharSet, codeLang, cPreproc, cs, p, rule } from "../dsl/index.ts";

const sepDigits = (set: CharSet) =>
  p.seq(p.char(set), p.repeat(p.choice(p.char(set), p.seq("'", p.char(set)))));

export default codeLang({
  name: "cpp",
  aliases: ["c++", "cc", "cxx", "hpp"],
  group: "clike",
  extensions: ["cpp", "cc", "cxx", "hpp"],
  rules: (g, ctx) => [
    ...cPreproc(g, ctx),
    // C++14 digit separators in numeric literals (1'000'000, 0xFF'FF, 3.14'15f)
    rule(
      p
        .seq(
          p.choice(
            p.seq(p.litFold("0x"), sepDigits(cs.hex), p.opt(p.seq(".", p.opt(sepDigits(cs.hex))))),
            p.seq(p.litFold("0b"), sepDigits(cs.of("01"))),
            p.seq(sepDigits(cs.digit), p.opt(p.seq(".", sepDigits(cs.digit)))),
          ),
          p.opt(p.seq(p.char(cs.of("eEpP")), p.opt(p.char(cs.of("+-"))), sepDigits(cs.digit))),
          p.span(cs.of("uUlLfFzZ")),
        )
        .emit("num"),
    ),
    rule(
      p
        .delimited({
          open: p.choice('u8R"', 'uR"', 'UR"', 'LR"', 'R"'),
          capture: p.span(cs.not(" \t\n\r\\()"), { max: 16 }),
          openAfter: "(",
          closePre: ")",
          closePost: '"',
        })
        .emit("str"),
    ),
  ],
  words: {
    keywords:
      "alignas alignof and and_eq asm auto bitand bitor break case catch class compl concept const consteval constexpr constinit const_cast continue co_await co_return co_yield decltype default delete do dynamic_cast else enum explicit export extern final for friend goto if inline mutable namespace new noexcept not not_eq operator or or_eq override private protected public register reinterpret_cast requires return sizeof static static_assert static_cast struct switch template this thread_local throw try typedef typeid typename union using virtual volatile while xor xor_eq",
    types:
      "bool char char8_t char16_t char32_t double float int long short signed unsigned void wchar_t size_t int8_t int16_t int32_t int64_t uint8_t uint16_t uint32_t uint64_t std string string_view vector map unordered_map optional variant span unique_ptr shared_ptr",
    constants: "true false NULL nullptr",
    typeAfter: "class struct enum union typename typedef concept new",
    typeAfterArrow: true,
    genericCall: "<>",
  },
  comments: { line: "//", block: ["/*", "*/"] },
  strings: [
    { quote: '"', prefix: ["u8", "u", "U", "L"], escape: "backslash" },
    { quote: "'", prefix: ["u8", "u", "U", "L"], escape: "backslash" },
    { quote: '"', escape: "backslash" },
    { quote: "'", escape: "backslash" },
  ],
  numberSuffix: p.span(cs.of("uUlLfFzZ"), { min: 1 }),
});
