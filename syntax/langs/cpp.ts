import { codeLang, cPreproc, cs, esc, lit, p, rule, sepNumber, strSpec } from "../dsl/index.ts";

const cppEsc = esc.backslash("hex2", "u4", "u8", "oct3");

export default codeLang({
  name: "cpp",
  aliases: ["c++", "cc", "cxx", "hpp", "cu", "cuh", "ino", "hh", "hxx"],
  group: "systems",
  extensions: ["cpp", "cc", "cxx", "hpp", "cu", "cuh", "ino", "hh", "hxx"],
  rules: (g, ctx) => [
    ...cPreproc(g, ctx),
    // Member call `p -> reset()` enters afterDot; trailing return `make()->Widget` enters typeExpect.
    rule(
      p.seq(
        p.lit("->").emit("oper"),
        p.look(p.seq(p.span(cs.ws), p.char(cs.identStart), p.span(cs.identCont), p.span(cs.ws), "(")),
      ),
      { trans: g.push(ctx.afterDot!) },
    ),
    lit("->", "oper", { prevNot: cs.ws.union(")"), trans: g.push(ctx.afterDot!) }),
    sepNumber({ sep: "'", suffix: "uUlLfFzZ" }),
    rule(
      p
        .delimited({
          open: p.choice('u8R"', 'uR"', 'UR"', 'LR"', 'R"'),
          capture: p.span(cs.not(cs.allWs, "\\()"), { max: 16 }),
          openAfter: "(",
          closePre: ")",
          closePost: '"',
        })
        .emit("str"),
    ),
  ],
  words: {
    keywords:
      "alignas alignof and and_eq asm auto bitand bitor break case catch class compl concept const consteval constexpr constinit const_cast continue co_await co_return co_yield decltype default delete do dynamic_cast else enum explicit export extern for friend goto if inline mutable namespace new noexcept not not_eq operator or or_eq private protected public register reinterpret_cast requires return sizeof static static_assert static_cast struct switch template this thread_local throw try typedef typeid typename union using virtual volatile while xor xor_eq",
    softKeywords: "final import module override",
    softKeywordKeepBefore: ";:<\n",
    types:
      "bool char char8_t char16_t char32_t double float int long short signed unsigned void wchar_t size_t int8_t int16_t int32_t int64_t uint8_t uint16_t uint32_t uint64_t std string string_view vector map unordered_map optional variant span unique_ptr shared_ptr",
    constants: "true false NULL nullptr",
    typeAfter: "class struct enum union typename typedef concept new template",
    typePathSep: "::",
    typeModifiers: "const volatile unsigned signed short long",
    typePrefixRules: [lit(["&", "*"], "oper")],
    typeParamRules: [sepNumber({ sep: "'", suffix: "uUlLfFzZ" })],
    typeAfterArrow: true,
    genericCall: "<>",
  },
  comments: { line: "//", block: ["/*", "*/"], doc: "doc-doxygen" },
  strings: [
    strSpec('"', "'").prefix(["u8", "u", "U", "L"]).escape(cppEsc),
    strSpec('"', "'").escape(cppEsc),
  ],
  numberSuffix: p.span(cs.of("uUlLfFzZ"), { min: 1 }),
});
