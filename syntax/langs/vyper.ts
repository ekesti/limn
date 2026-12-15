import { codeLang, cs, esc, lit, p, rule, sigilIdent, strSpec } from "../dsl/index.ts";

const vyEsc = esc.backslash("hex2", "u4", "u8");
const vyStr = strSpec('"', "'").withTriple();
const vyIdentPat = p.seq(p.char(cs.identStart), p.span(cs.identCont));
const vyStmtKwds = p.choice(
  "else",
  "elif",
  "if",
  "for",
  "def",
  "struct",
  "enum",
  "event",
  "flag",
  "interface",
);

export default codeLang({
  name: "vyper",
  aliases: ["vy"],
  group: "app",
  extensions: ["vy"],
  afterDot: "noSpace",
  rules: (g, ctx) => {
    const vyAnnotColon = g
      .mode("vyAnnotColon")
      .skipSpaces()
      .onNewline(g.pop())
      .onDefault(g.popReconsume())
      .rules(lit(":", "punct", { trans: g.to(ctx.typeExpect!) }));

    return [
      rule(
        p.seq(
          p.notLook(p.seq(vyStmtKwds, p.notLook(p.char(cs.identCont)))),
          vyIdentPat.emit("var"),
          p.look(p.seq(p.span(cs.ws), ":", p.notLook("="))),
        ),
        { atLineStart: true, trans: g.push(vyAnnotColon) },
      ),
      sigilIdent("@", { atLineStart: true, emit: "kwd" }),
    ];
  },
  words: {
    keywords:
      "and as assert break continue def elif else enum event exports extcall flag for from if implements import in indexed interface immutable constant is log not or pass public raise raw_revert return self staticcall struct uses",
    types:
      "bool int8 int16 int32 int64 int128 int256 uint8 uint16 uint32 uint64 uint128 uint256 decimal address bytes32 Bytes String DynArray HashMap",
    constants: "True False empty zero_address wei gwei ether",
    typeAfter: "struct enum event flag interface implements",
    typeParams: "[]",
    typePathSep: ".",
    funcAfter: "def",
    paramTypes: "colon",
    typeAfterArrow: true,
    camelType: true,
  },
  comments: { line: "#" },
  strings: [
    vyStr.prefix("b", { fold: true }).escape(vyEsc),
    vyStr.escape(vyEsc),
  ],
});
