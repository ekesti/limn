import {
  blockComment,
  cs,
  defineLang,
  esc,
  lineComment,
  lit,
  p,
  rule,
  STRICT_NUM,
  string,
  type TokenKey,
  type Trans,
  words,
} from "../dsl/index.ts";

const kdlHashWords = words({
  const: "true false null",
  num: "inf -inf nan",
});

const kdlV1Consts = words({
  const: "true false null",
});

const KDL_STOP = cs.allWs.union('(){};=[]"#\\');
const KDL_WORD_CHAR = cs.not(KDL_STOP, "/");
const kdlBarePat = p.repeat(
  p.choice(
    p.span(KDL_WORD_CHAR, { min: 1 }),
    p.seq("/", p.notLook(p.char(cs.of("/*-")))),
  ),
  1,
);
const kdlWordEnd = p.look(
  p.choice(
    p.atLimit(),
    p.char(KDL_STOP),
    p.seq("/", p.char(cs.of("/*-"))),
  ),
);

const kdlEsc = esc.backslash("uBrace");
const kdlQuotedPat = p.seq(
  '"',
  p.repeat(
    p.choice(
      p.span(cs.not('"\\\n'), { min: 1 }),
      p.seq("\\", p.char(cs.not("\n"))),
    ),
  ),
  '"',
);
const kdlEqAhead = p.look(p.seq(p.span(cs.ws), "="));

function kdlRawStrings(emit: TokenKey, trans?: Trans) {
  const opts = trans ? { trans } : undefined;
  return [
    rule(
      p
        .delimited({
          capture: p.span(cs.of("#"), { min: 1 }),
          openAfter: '"""',
          closePre: '"""',
        })
        .emit(emit),
      opts,
    ),
    rule(
      p
        .delimited({
          capture: p.span(cs.of("#"), { min: 1 }),
          openAfter: '"',
          closePre: '"',
        })
        .emit(emit),
      opts,
    ),
    rule(
      p
        .delimited({
          open: "r",
          capture: p.span(cs.of("#")),
          openAfter: '"',
          closePre: '"',
        })
        .emit(emit),
      opts,
    ),
  ] as const;
}

const kdlComments = [
  lineComment("//"),
  blockComment("/*", "*/", { nested: true }),
] as const;

const kdlContLine = rule(
  p.seq(
    p.lit("\\").emit("esc"),
    p.span(cs.ws),
    p.opt(p.seq("/", "/", p.span(cs.not("\n"))).emit("cmnt")),
    p.newline(),
  ),
);

export default defineLang(
  {
    name: "kdl",
    group: "data",
    extensions: ["kdl"],
  },
  (g) => {
    const nodeStart = g.mode("nodeStart");
    const nodeArg = g.mode("nodeArg");
    const typeAnnot = g.mode("typeAnnot");
    const sdNodeLead = g.mode("sdNodeLead");
    const sdNode = g.mode("sdNode");
    const sdArg = g.mode("sdArg");
    const sdBlock = g.mode("sdBlock");

    const kdlCmntStrings = [
      ...kdlRawStrings("cmnt"),
      string('"', { triple: true, escape: esc.skip, emit: "cmnt" }),
      string('"', { escape: esc.skip, emit: "cmnt" }),
    ] as const;

    nodeStart.skipSpaces().rules(
      ...kdlComments,
      rule(p.seq("/", "-").emit("cmnt"), { trans: g.to(sdNodeLead) }),
      lit("(", "punct", { trans: g.push(typeAnnot) }),
      lit(["{", "}", ";"], "punct"),
      ...kdlRawStrings("kwd", g.to(nodeArg)),
      string('"', { triple: true, escape: kdlEsc, emit: "kwd", trans: g.to(nodeArg) }),
      string('"', { escape: kdlEsc, emit: "kwd", trans: g.to(nodeArg) }),
      rule(kdlBarePat.emit("kwd"), { trans: g.to(nodeArg) }),
    );

    nodeArg
      .skipSpaces()
      .onNewline(g.to(nodeStart))
      .rules(
        ...kdlComments,
        kdlContLine,
        rule(p.seq("/", "-").emit("cmnt"), { trans: g.push(sdArg) }),
        lit(["{", "}", ";"], "punct", { trans: g.to(nodeStart) }),
        lit("(", "punct", { trans: g.push(typeAnnot) }),
        lit("=", "oper"),
        // Quoted property keys (`"content-type"="text/plain"`, `"key" = "val"`)
        rule(p.seq(kdlQuotedPat, kdlEqAhead).emit("prop")),
        ...kdlRawStrings("str"),
        string('"', { triple: true, escape: kdlEsc }),
        string('"', { escape: kdlEsc }),
        // KDL v2 keywords & special float constants (`#true`, `#false`, `#null`, `#inf`, `#-inf`, `#nan`)
        rule(
          p.classifySpan(
            (key) =>
              p.seq(
                "#",
                key(p.span(cs.hyphenIdent, { min: 1 })),
                kdlWordEnd,
              ),
            kdlHashWords,
            "plain",
            { requireHit: true },
          ),
        ),
        // Numbers (hex, oct, bin, decimal, float, underscores, optional sign)
        rule(p.seq(STRICT_NUM, kdlWordEnd).emit("num")),
        // Bare property keys (`key=val`, `key = val`)
        rule(p.seq(kdlBarePat.emit("prop"), kdlEqAhead)),
        // KDL v1 bare constants (`true`, `false`, `null`) and KDL v2 bare strings
        rule(kdlBarePat.classify(kdlV1Consts, "str")),
      );

    typeAnnot
      .skipSpaces()
      .onNewline(g.pop())
      .onDefault(g.popReconsume())
      .rules(
        lit(")", "punct", { trans: g.pop() }),
        ...kdlRawStrings("type"),
        string('"', { escape: kdlEsc, emit: "type" }),
        rule(kdlBarePat.emit("type")),
      );

    sdNodeLead
      .defaultKind("cmnt")
      .onNewline(g.stay())
      .onDefault(g.toReconsume(sdNode))
      .rules(
        ...kdlComments,
        rule(p.span(cs.ws, { min: 1 }).emit("cmnt")),
        lit("{", "cmnt", { trans: g.push(sdBlock, { returnTo: nodeStart }) }),
        lit("}", "punct", { trans: g.to(nodeStart) }),
      );

    sdNode
      .defaultKind("cmnt")
      .onNewline(g.to(nodeStart))
      .rules(
        ...kdlComments,
        rule(p.seq("\\", p.span(cs.ws), p.opt(p.seq("/", "/", p.span(cs.not("\n")))), p.newline()).emit("cmnt")),
        ...kdlCmntStrings,
        lit(";", "cmnt", { trans: g.to(nodeStart) }),
        lit("{", "cmnt", { trans: g.push(sdBlock, { returnTo: nodeStart }) }),
        lit("}", "punct", { trans: g.to(nodeStart) }),
      );

    sdArg
      .defaultKind("cmnt")
      .onNewline(g.reset(nodeStart))
      .rules(
        ...kdlComments,
        rule(p.seq("\\", p.span(cs.ws), p.opt(p.seq("/", "/", p.span(cs.not("\n")))), p.newline()).emit("cmnt")),
        rule(p.span(cs.ws, { min: 1 }).emit("cmnt")),
        lit("{", "cmnt", { trans: g.to(sdBlock) }),
        lit(["}", ";"], "punct", { trans: g.reset(nodeStart) }),
        rule(p.seq("(", p.span(cs.not(")\n")), ")").emit("cmnt")),
        rule(p.seq(kdlQuotedPat, p.span(cs.ws), "=").emit("cmnt")),
        rule(p.seq(kdlBarePat, p.span(cs.ws), "=").emit("cmnt")),
        ...kdlRawStrings("cmnt", g.pop()),
        string('"', { triple: true, escape: esc.skip, emit: "cmnt", trans: g.pop() }),
        string('"', { escape: esc.skip, emit: "cmnt", trans: g.pop() }),
        rule(p.seq("#", p.span(cs.hyphenIdent, { min: 1 })).emit("cmnt"), { trans: g.pop() }),
        rule(kdlBarePat.emit("cmnt"), { trans: g.pop() }),
      );

    sdBlock
      .defaultKind("cmnt")
      .onNewline(g.stay())
      .rules(
        ...kdlComments,
        ...kdlCmntStrings,
        lit("{", "cmnt", { trans: g.push(sdBlock) }),
        lit("}", "cmnt", { trans: g.pop() }),
      );
  },
);
