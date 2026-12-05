import { codeLang, cs, esc, identRule, lit, p, rule, strSpec, words } from "../dsl/index.ts";

const protoRpcTable = words({ kwd: "stream returns" });

export default codeLang({
  name: "proto",
  aliases: ["protobuf"],
  group: "data",
  extensions: ["proto"],
  afterDot: false,
  rules: (g) => {
    const rpcTypeParen = g
      .mode("rpcTypeParen")
      .skipSpaces()
      .onNewline(g.stay())
      .onDefault(g.popReconsume())
      .rules(
        lit(")", "punct", { trans: g.pop() }),
        lit(".", "punct"),
        identRule({ table: protoRpcTable, fallback: "type" }).toRule(),
      );
    const rpcAfterRet = g.expect("rpcAfterRet", lit("(", "punct", { trans: g.to(rpcTypeParen) }));
    const rpcAfterReq = g.expect(
      "rpcAfterReq",
      rule(p.seq(p.lit("returns").emit("kwd"), p.notLook(p.char(cs.identCont))), {
        trans: g.to(rpcAfterRet),
      }),
    );
    const rpcAfterName = g.expect(
      "rpcAfterName",
      lit("(", "punct", { trans: g.push(rpcTypeParen, { returnTo: rpcAfterReq }) }),
    );
    const rpcHead = g.expect(
      "rpcHead",
      rule(p.seq(p.char(cs.identStart), p.span(cs.identCont)).emit("func"), {
        trans: g.to(rpcAfterName),
      }),
    );
    return [
      rule(p.seq(p.lit("rpc").emit("kwd"), p.notLook(p.char(cs.identCont))), {
        prevNot: cs.identCont,
        trans: g.push(rpcHead),
      }),
    ];
  },
  words: {
    keywords:
      "edition enum export extend extensions import map message oneof option optional package public repeated required reserved returns rpc service stream syntax to weak",
    types:
      "bool bytes double fixed32 fixed64 float int32 int64 sfixed32 sfixed64 sint32 sint64 string uint32 uint64",
    constants: "true false",
    typeAfter: "message enum service extend oneof stream repeated optional required map",
    typeParams: "<>",
    typePathSep: ".",
  },
  comments: { line: "//", block: ["/*", "*/"] },
  strings: [strSpec('"', "'").escape(esc.backslash("hex2", "u4", "u8", "oct3"))],
});
