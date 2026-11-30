import {
  ALL_WS_BYTES,
  type LangSpec,
  lit,
  pat,
  type PatNode,
  patRule,
  tr,
} from "../tools/compiler/dsl/index.ts";

const httpBodyPat: PatNode = pat.seq(
  pat.mark(0),
  pat.choice(
    pat.seq(
      pat.look(pat.seq(pat.spanBytes(ALL_WS_BYTES), pat.bytes("{["))),
      pat.skipToLimit(),
      pat.mark(1),
      pat.embedLookup(0, 1, "json"),
    ),
    pat.seq(
      pat.look(
        pat.seq(
          pat.spanBytes(ALL_WS_BYTES),
          pat.choice(pat.lit("<!DOCTYPE"), pat.lit("<html")),
        ),
      ),
      pat.skipToLimit(),
      pat.mark(1),
      pat.embedLookup(0, 1, "html"),
    ),
    pat.seq(
      pat.look(pat.seq(pat.spanBytes(ALL_WS_BYTES), pat.lit("<"))),
      pat.skipToLimit(),
      pat.mark(1),
      pat.embedLookup(0, 1, "xml"),
    ),
    pat.skipToLimit(),
  ),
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
            pat.mark(0),
            pat.spanNot(" \n\r", 1),
            pat.mark(1),
            pat.lit(" "),
            pat.mark(2),
            pat.spanNot(" \n\r", 1),
            pat.mark(3),
            pat.emit(0, 1, "kwd"),
            pat.emit(2, 3, "str"),
            pat.opt(
              pat.seq(
                pat.lit(" "),
                pat.mark(4),
                pat.spanNot("\n\r", 1),
                pat.mark(5),
                pat.emit(4, 5, "const"),
              ),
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
            pat.mark(0),
            pat.spanNot(":\n\r", 1),
            pat.mark(1),
            pat.lit(":"),
            pat.mark(2),
            pat.spanBytes(" \t"),
            pat.mark(3),
            pat.spanNot("\n\r"),
            pat.mark(4),
            pat.opt(pat.lit("\r")),
            pat.lit("\n"),
            pat.emit(0, 1, "prop"),
            pat.emit(1, 2, "oper"),
            pat.emit(3, 4, "str"),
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
