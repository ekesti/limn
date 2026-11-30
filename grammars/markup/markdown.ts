import {
  CCBit,
  type LangSpec,
  lit,
  nextRuneRule,
  pat,
  patRule,
  type RuleDef,
  spanToEol,
  type TokenKey,
  tr,
  WS_BYTES,
} from "../../tools/compiler/dsl/index.ts";

export const MARKDOWN_LANGS: readonly LangSpec[] = [
    {
      name: "md",
      aliases: ["markdown"],
      group: "markup",
      extensions: ["md", "markdown"],
      tables: [],
      modes: [
        {
          name: "lineStart",
          newlineTrans: tr.set("lineStart"),
          defaultTrans: tr.setReconsume("lineAfterIndent"),
          rules: [
            patRule(
              { firstBytes: " `~" },
              pat.seq(
                pat.mark(0),
                pat.spanBytes(" ", 0, 3),
                pat.choice(
                  pat.seq(
                    pat.capRun("`", 3),
                    pat.mark(1),
                    pat.notLook(pat.seq(pat.spanNot("\n`"), pat.lit("`"))),
                  ),
                  pat.seq(pat.capRun("~", 3), pat.mark(1)),
                ),
                pat.spanBytes(" \t"),
                pat.mark(6),
                pat.spanNot(" \t,\n{"),
                pat.mark(7),
                pat.spanNot("\n"),
                pat.mark(2),
                pat.emit(0, 1, "kwd"),
                pat.emit(1, 2, "type"),
                pat.opt(pat.lit("\n")),
                pat.mark(3),
                pat.scanCapClose(3, 4, 5),
                pat.embedFirstWord(3, 4, 6, 7),
                pat.emit(4, 5, "kwd"),
                pat.opt(pat.lit("\n")),
              ),
              { atLineStart: true },
            ),
            lit(["   ", "  ", " "], "plain", tr.set("lineAfterIndent")),
          ],
        },
        {
          name: "lineAfterIndent",
          newlineTrans: tr.set("lineStart"),
          defaultTrans: tr.setReconsume("inline"),
          rules: [
            spanToEol("#", "section", {
              repeatPrefix: true,
              maxRepeat: 6,
              requireSpaceAfter: true,
            }),
            patRule(
              { firstBytes: "-*_" },
              pat.token(
                pat.choice(
                  ...["-", "*", "_"].map((ch) =>
                    pat.seq(
                      pat.lit(ch),
                      pat.spanBytes(WS_BYTES),
                      pat.lit(ch),
                      pat.spanBytes(WS_BYTES),
                      pat.lit(ch),
                      pat.spanBytes(ch + WS_BYTES),
                      pat.atEol(),
                    ),
                  ),
                ),
                "cmnt",
              ),
            ),
            spanToEol(">", "cmnt"),
            lit(["-", "*", "+"], "oper", tr.set("inline"), { nextBytes: " " }),
            patRule(
              { firstCC: CCBit.Digit },
              pat.seq(
                pat.mark(0),
                pat.span(CCBit.Digit, undefined, 1),
                pat.bytes(".)"),
                pat.mark(1),
                pat.lit(" "),
                pat.emit(0, 1, "oper"),
              ),
              { trans: tr.set("inline") },
            ),
          ],
        },
        {
          name: "inline",
          newlineTrans: tr.set("lineStart"),
          rules: [
            lit(["\\"], "plain", undefined, { nextBytes: "\n" }),
            nextRuneRule("\\", "esc"),
            patRule(
              { firstBytes: "`" },
              pat.seq(
                pat.mark(0),
                pat.capRun("`", 1),
                pat.scanCapInline(1, 2),
                pat.emit(0, 1, "str"),
              ),
            ),
            ...(["*", "~"] as const).map((q): RuleDef => {
              const dd = q + q;
              const kind: TokenKey = q === "*" ? "kwd" : "del";
              return patRule(
                { firstBytes: q },
                pat.token(
                  pat.seq(
                    pat.lit(dd),
                    pat.choice(
                      pat.seq(
                        pat.notLook(pat.lit(dd)),
                        pat.notCls("\n"),
                        pat.repeat(
                          pat.seq(
                            pat.notLook(pat.choice(pat.lit(dd), pat.lit("\n"))),
                            pat.notCls(""),
                          ),
                        ),
                        pat.lit(dd),
                      ),
                      // Streaming fallback: highlight unclosed **bold / ~~strike to EOL.
                      pat.seq(pat.notCls(" \t\n" + q), pat.spanNot("\n")),
                    ),
                  ),
                  kind,
                ),
              );
            }),
            patRule(
              { firstBytes: "_" },
              pat.token(
                pat.seq(
                  pat.lit("__"),
                  pat.notLook(pat.bytes(" _\t\n")),
                  pat.repeat(
                    pat.seq(
                      pat.notLook(pat.choice(pat.lit("__"), pat.lit("\n"))),
                      pat.notCls(""),
                    ),
                    1,
                  ),
                  pat.lit("__"),
                  pat.notLook(pat.cls(CCBit.IdentCont)),
                ),
                "kwd",
              ),
              { prevNot: CCBit.IdentCont },
            ),
            patRule(
              { firstBytes: "*" },
              pat.token(
                pat.seq(
                  pat.lit("*"),
                  pat.notLook(pat.bytes(" *\t\n")),
                  pat.spanNot("*\n", 1),
                  pat.lit("*"),
                ),
                "type",
              ),
            ),
            patRule(
              { firstBytes: "_" },
              pat.token(
                pat.seq(
                  pat.lit("_"),
                  pat.notLook(pat.bytes(" _\t\n")),
                  pat.spanNot("_\n", 1),
                  pat.lit("_"),
                  pat.notLook(pat.cls(CCBit.IdentCont)),
                ),
                "type",
              ),
              { prevNot: CCBit.IdentCont },
            ),
            patRule(
              { firstBytes: "![" },
              pat.seq(
                pat.mark(0),
                pat.opt(pat.lit("!")),
                pat.lit("["),
                pat.spanNot("]\n"),
                pat.lit("]"),
                pat.mark(1),
                pat.lit("("),
                pat.mark(2),
                pat.spanNot(")\n"),
                pat.mark(3),
                pat.emit(0, 1, "func"),
                pat.emit(1, 2, "punct"),
                pat.emit(2, 3, "str"),
                pat.opt(pat.seq(pat.lit(")"), pat.mark(4), pat.emit(3, 4, "punct"))),
              ),
            ),
          ],
        },
      ],
    },
];
