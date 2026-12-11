import {
  codeLang,
  cPreproc,
  cs,
  esc,
  lit,
  objcMethodRule,
  p,
  rule,
  sepNumber,
  sepNumberPat,
  sigilIdent,
  strSpec,
} from "../dsl/index.ts";

const objcppEsc = esc.backslash("hex2", "u4", "u8", "oct3");
const OBJC_AT_CONSTS = ["@YES", "@NO", "@true", "@false"];

export default codeLang({
  name: "objcpp",
  aliases: ["objective-c++", "objective-cpp", "obj-c++", "mm"],
  group: "systems",
  extensions: ["mm"],
  rules: (g, ctx) => [
    ...cPreproc(g, ctx, { includeDirectives: ["include", "import"] }),
    objcMethodRule(g, { table: ctx.table, cpp: true }),
    lit("->", "oper", { prevNot: cs.ws, trans: g.push(ctx.afterDot!) }),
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
    lit(OBJC_AT_CONSTS, "const", { nextIn: cs.not(cs.identCont) }),
    rule(
      p.seq("@", p.opt(p.char(cs.of("+-"))), sepNumberPat({ sep: "'", suffix: "uUlLfFzZ" })).emit("num"),
    ),
    rule(
      p.seq(
        p.choice("@interface", "@implementation", "@protocol", "@class").emit("kwd"),
        p.span(cs.ws, { min: 1 }),
        p.seq(p.char(cs.identStart), p.span(cs.identCont)).emit("type"),
      ),
    ),
    sigilIdent("@", { emit: "kwd" }),
    lit("@", "oper", { nextIn: cs.not('"') }),
  ],
  words: {
    keywords:
      "alignas alignof and and_eq asm auto bitand bitor break case catch class compl concept const consteval constexpr constinit const_cast continue co_await co_return co_yield decltype default delete do dynamic_cast else enum explicit export extern for friend goto if inline mutable namespace new noexcept not not_eq operator or or_eq private protected public register reinterpret_cast requires return sizeof static static_assert static_cast struct switch template this thread_local throw try typedef typeid typename union using virtual volatile while xor xor_eq self super inout bycopy byref oneway atomic nonatomic readonly readwrite unsafe_unretained nullable nonnull null_unspecified null_resettable _Nullable _Nonnull _Null_unspecified __strong __weak __unsafe_unretained __autoreleasing __block __kindof __covariant __contravariant",
    softKeywords: "final import module override",
    softKeywordKeepBefore: ";:<\n",
    types:
      "bool char char8_t char16_t char32_t double float int long short signed unsigned void wchar_t size_t int8_t int16_t int32_t int64_t uint8_t uint16_t uint32_t uint64_t std string string_view vector map unordered_map optional variant span unique_ptr shared_ptr id Class SEL IMP BOOL instancetype NSInteger NSUInteger CGFloat NSString NSMutableString NSArray NSMutableArray NSDictionary NSMutableDictionary NSSet NSNumber NSData NSDate NSError NSObject NSValue NSURL NSRange CGRect CGPoint CGSize",
    constants: "true false NULL nullptr nil Nil YES NO TRUE FALSE",
    typeAfter: "class struct enum union typename typedef concept new template",
    typePathSep: "::",
    typeModifiers: "const volatile unsigned signed short long",
    typePrefixRules: [lit(["&", "*"], "oper")],
    typeAfterArrow: "spaced",
    genericCall: "<>",
  },
  comments: { line: "//", block: ["/*", "*/"] },
  strings: [
    strSpec('"').prefix(["@", "u8", "u", "U", "L"]).escape(objcppEsc),
    strSpec("'").prefix(["u8", "u", "U", "L"]).escape(objcppEsc),
    strSpec('"', "'").escape(objcppEsc),
  ],
  numberSuffix: p.span(cs.of("uUlLfFzZ"), { min: 1 }),
});
