import { codeLang, cs, p, rule } from "../dsl/index.ts";

export default codeLang({
  name: "cpp",
  aliases: ["c++", "cc", "cxx", "hpp"],
  group: "clike",
  extensions: ["cpp", "cc", "cxx", "hpp"],
  preproc: "c",
  extraRules: [
    // C++14 digit separators in numeric literals (1'000'000, 0xFF'FF, 3.14'15f)
    rule(
      p
        .seq(
          p.choice(
            p.seq(
              p.litFold("0x"),
              p.char(cs.hex),
              p.repeat(p.choice(p.char(cs.hex), p.seq("'", p.char(cs.hex)))),
              p.opt(
                p.seq(
                  ".",
                  p.opt(
                    p.seq(
                      p.char(cs.hex),
                      p.repeat(p.choice(p.char(cs.hex), p.seq("'", p.char(cs.hex)))),
                    ),
                  ),
                ),
              ),
            ),
            p.seq(
              p.litFold("0b"),
              p.char(cs.of("01")),
              p.repeat(p.choice(p.char(cs.of("01")), p.seq("'", p.char(cs.of("01"))))),
            ),
            p.seq(
              p.char(cs.digit),
              p.repeat(p.choice(p.char(cs.digit), p.seq("'", p.char(cs.digit)))),
              p.opt(
                p.seq(
                  ".",
                  p.char(cs.digit),
                  p.repeat(p.choice(p.char(cs.digit), p.seq("'", p.char(cs.digit)))),
                ),
              ),
            ),
          ),
          p.opt(
            p.seq(
              p.char(cs.of("eEpP")),
              p.opt(p.char(cs.of("+-"))),
              p.char(cs.digit),
              p.repeat(p.choice(p.char(cs.digit), p.seq("'", p.char(cs.digit)))),
            ),
          ),
          p.span(cs.of("uUlLfFzZ")),
        )
        .emit("num"),
    ),
    rule(
      p
        .delimited({
          open: 'R"',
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
    { quote: '"', escape: "backslash" },
    { quote: "'", escape: "backslash" },
  ],
});
