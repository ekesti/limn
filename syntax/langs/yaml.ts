import {
  esc,
  type CharSet,
  cs,
  defineLang,
  lineComment,
  lit,
  p,
  rule,
  sigil,
  STRICT_NUM,
  string,
  type Trans,
  words,
} from "../dsl/index.ts";

const yamlConsts = words({
  const: "true false yes no on off null ~ True False Null TRUE FALSE NULL",
});

const yamlColonAhead = p.look(
  p.seq(":", p.choice(p.atLimit(), p.char(cs.of(" \t\r\n,}]")))),
);

const yamlQuotedColonAhead = p.look(
  p.seq(p.span(cs.ws), ":", p.choice(p.atLimit(), p.char(cs.of(" \t\r\n,}]")))),
);

const yamlQuoted = [
  rule(
    p.seq(
      p.look(
        p.seq(
          '"',
          p.repeat(
            p.choice(p.span(cs.not('"\\\n'), { min: 1 }), p.seq("\\", p.char(cs.not("\n")))),
          ),
          '"',
          yamlQuotedColonAhead,
        ),
      ),
      p.lit('"').emit("prop"),
      p.repeat(
        p.choice(
          p.span(cs.not('"\\\n'), { min: 1 }).emit("prop"),
          p.seq(p.look("\\"), p.escape(esc.backslash("hex2", "u4", "u8"))).emit("esc"),
        ),
      ),
      p.lit('"').emit("prop"),
    ),
  ),
  string('"', { multiline: true, escape: esc.backslash("hex2", "u4", "u8") }),
  rule(
    p
      .seq(
        "'",
        p.repeat(p.choice(p.span(cs.not("'\n"), { min: 1 }), "''")),
        "'",
        yamlQuotedColonAhead,
      )
      .emit("prop"),
  ),
  string("'", { multiline: true, escape: esc.doubled }),
] as const;

const yamlKeyRule = (notFirst: CharSet, stopExtra: string, tr?: Trans) =>
  rule(
    p.seq(
      p.notLook(p.char(notFirst)),
      p
        .repeat(
          p.choice(
            p.span(cs.not(" \t:\n\r" + stopExtra), { min: 1 }),
            p.seq(
              p.notLook(
                p.choice(
                  p.char(cs.of("\n\r" + stopExtra)),
                  yamlColonAhead,
                  p.seq(p.char(cs.ws), "#"),
                ),
              ),
              p.char(cs.any),
            ),
          ),
          1,
        )
        .emit("prop", { trimRight: true }),
      yamlColonAhead,
    ),
    tr ? { trans: tr } : undefined,
  );

const yamlValRule = (notFirst: CharSet, stopExtra: string) =>
  rule(
    p.seq(
      p.notLook(p.char(notFirst)),
      p.choice(
        p.seq(
          p
            .choice(
              STRICT_NUM,
              p.seq(
                p.opt(p.char(cs.of("+-"))),
                ".",
                p.choice(p.litFold("inf"), p.litFold("nan")),
              ),
            )
            .emit("num"),
          p.choice(
            p.seq(p.span(cs.ws, { min: 1 }), p.look("#")),
            p.seq(
              p.span(cs.ws),
              p.look(p.choice(p.atLimit(), p.char(cs.of("\n\r" + stopExtra)))),
            ),
          ),
        ),
        p
          .repeat(
            p.choice(
              p.span(cs.not(" \t\n\r" + stopExtra), { min: 1 }),
              p.seq(
                p.notLook(
                  p.choice(
                    p.char(cs.of("\n\r" + stopExtra)),
                    p.seq(p.char(cs.ws), "#"),
                  ),
                ),
                p.char(cs.any),
              ),
            ),
            1,
          )
          .classify(yamlConsts, "str", { trimRight: true }),
      ),
    ),
  );

export default defineLang(
  {
    name: "yaml",
    aliases: ["yml"],
    group: "data",
    extensions: ["yaml", "yml"],
  },
  (g) => {
    const lineStart = g.mode("lineStart");
    const afterDash = g.mode("afterDash");
    const val = g.mode("val");
    const flow = g.mode("flow");

    const flowStop = cs.of(" \t\n\r,]}");
    const keyNotFirst = cs.of(" \t\n\r\"'[{");

    lineStart
      .skipSpaces()
      .onNewline(g.to(lineStart))
      .onDefault(g.toReconsume(val))
      .rules(
        lineComment("#"),
        lit(["---", "..."], "section", {
          atLineStart: true,
          requireSpaceAfter: true,
          trans: g.to(val),
        }),
        lit("-", "oper", { requireSpaceAfter: true, trans: g.to(afterDash) }),
        yamlKeyRule(keyNotFirst, "", g.to(val)),
      );

    afterDash
      .skipSpaces()
      .onNewline(g.to(lineStart))
      .onDefault(g.toReconsume(val))
      .rules(
        lineComment("#"),
        lit("-", "oper", { requireSpaceAfter: true, trans: g.to(afterDash) }),
        yamlKeyRule(keyNotFirst, "", g.to(val)),
      );

    val
      .skipSpaces()
      .onNewline(g.reset(lineStart))
      .rules(
        lineComment("#", { prevIn: cs.of(" \t\n:") }),
        ...yamlQuoted,
        sigil("&", { stop: flowStop, emit: "var" }),
        sigil("*", { stop: flowStop, emit: "var" }),
        sigil("!", { stop: cs.allWs, requireBody: true, emit: "type" }),
        lit(["[", "{"], "punct", { trans: g.push(flow) }),
        lit(["]", "}", ",", ":"], "punct"),
        rule(
          p.indentBlock({
            header: (indentDigit) =>
              p.seq(
                p
                  .seq(
                    p.char(cs.of("|>")),
                    p.choice(
                      p.seq(
                        indentDigit(p.char(cs.range("1", "9"))),
                        p.opt(p.char(cs.of("-+"))),
                      ),
                      p.seq(
                        p.char(cs.of("-+")),
                        p.opt(indentDigit(p.char(cs.range("1", "9")))),
                      ),
                      p.empty(),
                    ),
                  )
                  .emit("oper"),
                p.span(cs.ws),
                p.opt(p.seq("#", p.span(cs.not("\n"))).emit("cmnt")),
                p.opt("\r"),
                "\n",
              ),
            prefixByte: "-",
            emit: "str",
          }),
          { prevIn: cs.of(" \t\n:"), trans: g.to(lineStart) },
        ),
        lit(["|", ">"], "oper", { prevIn: cs.of(" \t\n:") }),
        yamlValRule(cs.allWs, ""),
      );

    flow
      .skipSpaces()
      .rules(
        lit(["---", "..."], "section", {
          atLineStart: true,
          requireSpaceAfter: true,
          trans: g.reset(val),
        }),
        lineComment("#", { prevIn: cs.of(" \t\n:[,{") }),
        ...yamlQuoted,
        sigil("&", { stop: flowStop, emit: "var" }),
        sigil("*", { stop: flowStop, emit: "var" }),
        sigil("!", { stop: flowStop, requireBody: true, emit: "type" }),
        lit(["[", "{"], "punct", { trans: g.push(flow) }),
        lit(["]", "}"], "punct", { trans: g.pop(val) }),
        lit([",", ":"], "punct"),
        yamlKeyRule(flowStop, ",]}"),
        yamlValRule(flowStop, ",]}"),
      );
  },
);
