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

const gqlTypeAfter = ["type", "interface", "input", "enum", "union", "scalar", "implements", "on"];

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

    root
      .skipSpaces()
      .rules(
        ...shared,
        identRule({ table: gqlTopTable, callParen: true, fallback: "var" })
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
