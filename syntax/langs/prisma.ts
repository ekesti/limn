import {
  blockComment,
  CODE_OPER,
  defineLang,
  esc,
  ident,
  identRule,
  lineComment,
  lit,
  number,
  sigilIdent,
  string,
  words,
} from "../dsl/index.ts";

const prismaTopTable = words({
  kwd: "datasource enum generator model type view",
  type: "BigInt Boolean Bytes DateTime Decimal Float Int Json String Unsupported",
  const: "true false null",
});

const prismaBodyTable = words({
  type: "BigInt Boolean Bytes DateTime Decimal Float Int Json String Unsupported",
  const: "true false null",
});

const prismaTypeAfter = ["model", "enum", "type", "view", "datasource", "generator"];

export default defineLang(
  {
    name: "prisma",
    group: "data",
    extensions: ["prisma"],
  },
  (g) => {
    const root = g.mode("root");
    const block = g.mode("block");
    const typeExpect = g.expectIdent("typeExpect", { table: prismaTopTable, fallback: "type" });

    const shared = [
      lineComment("//"),
      blockComment("/*", "*/"),
      string('"', { escape: esc.backslash("u4") }),
      sigilIdent("@@", { emit: "var" }),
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
        identRule({ table: prismaTopTable, callParen: true, fallback: "var" })
          .onWords(prismaTypeAfter, g.push(typeExpect)),
      );

    block
      .skipSpaces()
      .rules(...shared, ident({ table: prismaBodyTable, callParen: true, fallback: "var" }));
  },
);
