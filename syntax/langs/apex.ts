import { codeLang, cs, esc, lit, p, sigilIdent, strSpec } from "../dsl/index.ts";

export default codeLang({
  name: "apex",
  group: "app",
  extensions: ["trigger"],
  words: {
    foldCase: true,
    keywords:
      "abstract after and asc as before break bulk by catch class commit continue convertcurrency delete desc do else enum exception extends final finally for from future get global group having if implements in inherited insert instanceof interface into last like limit merge new not nulls offset on or order outer override package private protected public return rollback savepoint select sharing static super switch system testmethod then this throw trigger try undelete update upsert using virtual webservice when where while with without",
    types:
      "Blob Boolean Date Datetime Decimal Double Id Integer Long Object String Time List Set Map SObject Database void",
    constants: "true false null",
    typeAfter: "class interface enum extends new instanceof",
    typeListAfter: "implements",
    typePathSep: ".",
    typeParams: "<>",
    genericCall: "<>",
  },
  comments: { line: "//", block: ["/*", "*/"] },
  strings: [strSpec("'").escape(esc.backslash("u4"))],
  numberSuffix: p.char(cs.of("lLdD")),
  rules: [
    sigilIdent("@", { emit: "kwd" }),
    lit(["===", "!==", "=>"], "oper"),
  ],
});
