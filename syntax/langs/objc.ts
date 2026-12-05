import {
  codeLang,
  cPreproc,
  cs,
  esc,
  lit,
  p,
  rule,
  sepNumber,
  sigilIdent,
  strSpec,
} from "../dsl/index.ts";

const objcEsc = esc.backslash("hex2", "u4", "u8", "oct3");

const OBJC_AT_CONSTS = ["@YES", "@NO", "@true", "@false"];

export default codeLang({
  name: "objc",
  aliases: ["objective-c", "obj-c"],
  group: "systems",
  extensions: ["objc"],
  rules: (g, ctx) => [
    ...cPreproc(g, ctx, { includeDirectives: ["include", "import"] }),
    lit("->", "oper", { trans: g.push(ctx.afterDot!) }),
    sepNumber({ sep: "'", suffix: "uUlLfF" }),
    // Boxed Objective-C boolean & numeric literals: @YES, @NO, @42, @3.14
    lit(OBJC_AT_CONSTS, "const", { nextIn: cs.not(cs.identCont) }),
    rule(
      p
        .seq(
          "@",
          p.opt("-"),
          p.span(cs.digit, { min: 1 }),
          p.opt(p.seq(".", p.span(cs.digit, { min: 1 }))),
          p.span(cs.of("uUlLfF")),
        )
        .emit("num"),
    ),
    // @interface / @implementation / @protocol / @class followed by a type name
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
      "alignas alignof auto break case const constexpr continue default do else enum extern for goto if inline register restrict return sizeof static static_assert struct switch thread_local typedef typeof union volatile while self super inout bycopy byref oneway atomic nonatomic readonly readwrite unsafe_unretained nullable nonnull null_unspecified null_resettable __strong __weak __unsafe_unretained __autoreleasing __block __kindof __covariant __contravariant",
    types:
      "bool char double float int long short signed unsigned void size_t ssize_t ptrdiff_t int8_t int16_t int32_t int64_t uint8_t uint16_t uint32_t uint64_t FILE id Class SEL IMP BOOL instancetype NSInteger NSUInteger CGFloat NSString NSMutableString NSArray NSMutableArray NSDictionary NSMutableDictionary NSSet NSNumber NSData NSDate NSError NSObject NSValue NSURL NSRange CGRect CGPoint CGSize",
    constants: "true false NULL nullptr nil Nil YES NO TRUE FALSE",
    typeAfter: "struct enum union typedef",
  },
  comments: { line: "//", block: ["/*", "*/"] },
  strings: [
    strSpec('"').prefix(["@", "u8", "u", "U", "L"]).escape(objcEsc),
    strSpec("'").prefix(["u8", "u", "U", "L"]).escape(objcEsc),
    strSpec('"', "'").escape(objcEsc),
  ],
  numberSuffix: p.span(cs.of("uUlLfF"), { min: 1 }),
});
