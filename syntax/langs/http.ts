import {
  ALL_WS_BYTES,
  type LangSpec,
  lit,
  pat,
  type PatNode,
  patRule,
  tr,
} from "../dsl/index.ts";

const httpBodyPat: PatNode = pat.choice(
  pat.seq(
    pat.look(pat.seq(pat.spanBytes(ALL_WS_BYTES), pat.bytes("{["))),
    pat.embed(pat.skipToLimit(), { lookup: "json" }),
  ),
  pat.seq(
    pat.look(
      pat.seq(
        pat.spanBytes(ALL_WS_BYTES),
        pat.choice(pat.lit("<!DOCTYPE"), pat.lit("<html")),
      ),
    ),
    pat.embed(pat.skipToLimit(), { lookup: "html" }),
  ),
  pat.seq(
    pat.look(pat.seq(pat.spanBytes(ALL_WS_BYTES), pat.lit("<"))),
    pat.embed(pat.skipToLimit(), { lookup: "xml" }),
  ),
  pat.skipToLimit(),
);

const httpSpec: LangSpec = {
  name: "http",
  group: "shell",
  extensions: ["http"],
  tables: [],
  modes: [
    {
      name: "firstLine",
      newlineTrans: tr.set("headers"),
      rules: [
        patRule(
          { notFirstBytes: " \n\r" },
          pat.seq(
            pat.token(pat.spanNot(" \n\r", 1), "kwd"),
            pat.lit(" "),
            pat.token(pat.spanNot(" \n\r", 1), "str"),
            pat.opt(
              pat.seq(pat.lit(" "), pat.token(pat.spanNot("\n\r", 1), "const")),
            ),
            pat.spanNot("\n"),
          ),
          { atLineStart: true },
        ),
      ],
    },
    {
      name: "headers",
      newlineTrans: tr.set("httpBody"),
      rules: [
        lit(["\r"], "plain"),
        patRule(
          { notFirstBytes: ":\n\r" },
          pat.seq(
            pat.token(pat.spanNot(":\n\r", 1), "prop"),
            pat.token(pat.lit(":"), "oper"),
            pat.spanBytes(" \t"),
            pat.token(pat.spanNot("\n\r"), "str"),
            pat.opt(pat.lit("\r")),
            pat.lit("\n"),
          ),
          { atLineStart: true },
        ),
        patRule(
          { notFirstBytes: "\n" },
          pat.seq(pat.spanNot("\n", 1), pat.opt(pat.lit("\n"))),
          { atLineStart: true },
        ),
      ],
    },
    {
      name: "httpBody",
      rules: [patRule({ allNonNl: true }, httpBodyPat)],
    },
  ],
};

export default httpSpec;
