import {
  blockComment,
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

const prismaTopTable = words({
  kwd: "datasource enum generator model type view",
  type: "BigInt Boolean Bytes DateTime Decimal Float Int Json String Unsupported",
  const: "true false null",
});

const prismaBodyTable = words({
  type: "BigInt Boolean Bytes DateTime Decimal Float Int Json String Unsupported",
  const: "true false null",
});

const prismaModelAfter = ["model", "type", "view"];
const prismaTypeAfter = ["datasource", "generator"];
const prismaIdentPat = p.seq(p.char(cs.identStart), p.span(cs.identCont));

export default defineLang(
  {
    name: "prisma",
    group: "data",
    extensions: ["prisma"],
  },
  (g) => {
    const root = g.mode("root");
    const block = g.mode("block");
    const modelHead = g.mode("modelHead");
    const modelLine = g.mode("modelLine");
    const modelFieldType = g.mode("modelFieldType");
    const modelRest = g.mode("modelRest");
    const enumHead = g.mode("enumHead");
    const enumBlock = g.mode("enumBlock");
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

    modelRest
      .skipSpaces()
      .onNewline(g.to(modelLine))
      .rules(
        lineComment("//"),
        blockComment("/*", "*/"),
        string('"', { escape: esc.backslash("u4") }),
        sigilIdent("@@", { emit: "var" }),
        sigilIdent("@", { emit: "var" }),
        number(),
        lit("}", "punct", { trans: g.pop() }),
        lit(["(", ")", "[", "]", ".", ",", ";", ":"], "punct"),
        lit(CODE_OPER, "oper"),
        ident({ table: prismaBodyTable, callParen: true, fallback: "var" }),
      );

    modelFieldType
      .skipSpaces()
      .onNewline(g.to(modelLine))
      .onDefault(g.toReconsume(modelRest))
      .rules(
        lineComment("//"),
        blockComment("/*", "*/"),
        ident({ table: prismaBodyTable, fallback: "type", trans: g.to(modelRest) }),
      );

    modelLine
      .skipSpaces()
      .onNewline(g.stay())
      .onDefault(g.toReconsume(modelRest))
      .rules(
        lineComment("//"),
        blockComment("/*", "*/"),
        lit("}", "punct", { trans: g.pop() }),
        sigilIdent("@@", { emit: "var", trans: g.to(modelRest) }),
        rule(prismaIdentPat.emit("prop"), { trans: g.to(modelFieldType) }),
      );

    modelHead
      .skipSpaces()
      .onNewline(g.stay())
      .onDefault(g.popReconsume())
      .rules(
        lineComment("//"),
        blockComment("/*", "*/"),
        lit("{", "punct", { trans: g.to(modelLine) }),
        rule(prismaIdentPat.emit("type")),
      );

    enumBlock
      .skipSpaces()
      .onNewline(g.stay())
      .rules(
        lineComment("//"),
        blockComment("/*", "*/"),
        string('"', { escape: esc.backslash("u4") }),
        sigilIdent("@@", { emit: "var" }),
        sigilIdent("@", { emit: "var" }),
        lit("}", "punct", { trans: g.pop() }),
        lit(["(", ")", "[", "]", ".", ",", ";", ":"], "punct"),
        lit(CODE_OPER, "oper"),
        ident({ table: prismaBodyTable, fallback: "const" }),
      );

    enumHead
      .skipSpaces()
      .onNewline(g.stay())
      .onDefault(g.popReconsume())
      .rules(
        lineComment("//"),
        blockComment("/*", "*/"),
        lit("{", "punct", { trans: g.to(enumBlock) }),
        rule(prismaIdentPat.emit("type")),
      );

    root
      .skipSpaces()
      .rules(
        ...shared,
        identRule({ table: prismaTopTable, callParen: true, fallback: "var" })
          .onWords(prismaModelAfter, g.push(modelHead))
          .onWord("enum", g.push(enumHead))
          .onWords(prismaTypeAfter, g.push(typeExpect)),
      );

    block
      .skipSpaces()
      .rules(...shared, ident({ table: prismaBodyTable, callParen: true, fallback: "var" }));
  },
);
