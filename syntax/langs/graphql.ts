import {
  CODE_OPER,
  cs,
  defineLang,
  esc,
  ident,
  identRule,
  lineComment,
  lit,
  number,
  p,
  rule,
  sigilIdent,
  string,
  words,
} from "../dsl/index.ts";

const gqlTopTable = words({
  kwd: "directive enum extend fragment implements input interface mutation on query repeatable scalar schema subscription type union",
  type: "Boolean Float ID Int String",
  const: "true false null",
});

const gqlBodyTable = words({
  type: "Boolean Float ID Int String",
  const: "true false null",
});

const gqlSchemaAfter = ["type", "interface", "input"];
const gqlTypeAfter = ["enum", "union", "scalar", "implements", "on"];
const gqlIdentPat = p.seq(p.char(cs.identStart), p.span(cs.identCont));

export default defineLang(
  {
    name: "graphql",
    aliases: ["gql"],
    group: "data",
    extensions: ["graphql", "gql"],
  },
  (g) => {
    const root = g.mode("root");
    const block = g.mode("block");
    const schemaHead = g.mode("schemaHead");
    const schemaBlock = g.mode("schemaBlock");
    const schemaArgs = g.mode("schemaArgs");
    const gqlType = g.mode("gqlType");
    const typeExpect = g.expectIdent("typeExpect", { table: gqlTopTable, fallback: "type" });
    const blockStr = g.interpString("blockStr", {
      close: '"""',
      multiline: true,
      escLits: ['\\"""'],
    });

    const shared = [
      lineComment("#"),
      lit('"""', "str", { trans: g.push(blockStr) }),
      string('"', { escape: esc.backslash("u4", "uBrace") }),
      sigilIdent("$", { emit: "var" }),
      sigilIdent("@", { emit: "var" }),
      number(),
      lit("{", "punct", { trans: g.push(block) }),
      lit("}", "punct", { trans: g.pop(root) }),
      lit(["(", ")", "[", "]", ".", ",", ";", ":"], "punct"),
      lit(CODE_OPER, "oper"),
    ] as const;

    gqlType
      .skipSpaces()
      .onNewline(g.pop())
      .onDefault(g.popReconsume())
      .rules(
        lineComment("#"),
        lit("[", "punct", { trans: g.push(gqlType) }),
        lit("]", "punct", { trans: g.pop() }),
        lit("!", "oper"),
        ident({ table: gqlBodyTable, fallback: "type" }),
      );

    schemaArgs
      .skipSpaces()
      .onNewline(g.stay())
      .onDefault(g.popReconsume())
      .rules(
        lineComment("#"),
        lit('"""', "str", { trans: g.push(blockStr) }),
        string('"', { escape: esc.backslash("u4", "uBrace") }),
        sigilIdent("@", { emit: "var" }),
        number(),
        lit(")", "punct", { trans: g.pop() }),
        lit(":", "punct", { trans: g.push(gqlType) }),
        lit([",", "[", "]"], "punct"),
        lit(CODE_OPER, "oper"),
        ident({ table: gqlBodyTable, fallback: "var" }),
      );

    schemaBlock
      .skipSpaces()
      .onNewline(g.stay())
      .rules(
        lineComment("#"),
        lit('"""', "str", { trans: g.push(blockStr) }),
        string('"', { escape: esc.backslash("u4", "uBrace") }),
        sigilIdent("@", { emit: "var" }),
        number(),
        lit("}", "punct", { trans: g.pop() }),
        lit("(", "punct", { trans: g.push(schemaArgs) }),
        lit(":", "punct", { trans: g.push(gqlType) }),
        lit([",", "[", "]"], "punct"),
        lit(CODE_OPER, "oper"),
        rule(p.seq(gqlIdentPat.emit("prop"), p.look(p.seq(p.span(cs.ws), p.choice(":", "("))))),
        ident({ table: gqlBodyTable, callParen: true, fallback: "var" }),
      );

    schemaHead
      .skipSpaces()
      .onNewline(g.stay())
      .onDefault(g.popReconsume())
      .rules(
        lineComment("#"),
        lit("{", "punct", { trans: g.to(schemaBlock) }),
        lit("&", "oper"),
        sigilIdent("@", { emit: "var" }),
        identRule({ table: gqlTopTable, fallback: "type" })
          .onWord("implements", g.stay())
          .toRule(),
      );

    root
      .skipSpaces()
      .rules(
        ...shared,
        identRule({ table: gqlTopTable, callParen: true, fallback: "var" })
          .onWords(gqlSchemaAfter, g.push(schemaHead))
          .onWords(gqlTypeAfter, g.push(typeExpect)),
      );

    block
      .skipSpaces()
      .rules(
        rule(
          p.seq(
            p.lit("...").emit("punct"),
            p.span(cs.allWs),
            p.lit("on").emit("kwd"),
            p.notLook(p.char(cs.identCont)),
          ),
          { trans: g.push(typeExpect) },
        ),
        ...shared,
        ident({ table: gqlBodyTable, callParen: true, fallback: "var" }),
      );
  },
);
