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
} from "../dsl/compat-index.ts";

const lang: LangSpec = {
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
                pat.mark("fenceStart"),
                pat.spanBytes(" ", 0, 3),
                pat.mark("capStart"),
                pat.choice(
                  pat.seq(
                    pat.spanBytes("`", 3),
                    pat.mark("fenceEnd"),
                    pat.notLook(pat.seq(pat.spanNot("\n`"), pat.lit("`"))),
                  ),
                  pat.seq(pat.spanBytes("~", 3), pat.mark("fenceEnd")),
                ),
                pat.spanBytes(" \t"),
                pat.mark("langStart"),
                pat.spanNot(" \t,\n{"),
                pat.mark("langEnd"),
                pat.spanNot("\n"),
                pat.mark("infoEnd"),
                pat.emit("fenceStart", "fenceEnd", "kwd"),
                pat.emit("fenceEnd", "infoEnd", "type"),
                pat.opt(pat.lit("\n")),
                pat.mark("bodyStart"),
                pat.scanFenceClose(
                  "capStart",
                  "fenceEnd",
                  3,
                  "bodyEnd",
                  "closeEnd",
                ),
                pat.embedFirstWord("bodyStart", "bodyEnd", "langStart", "langEnd"),
                pat.emit("bodyEnd", "closeEnd", "kwd"),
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
                pat.token(
                  pat.seq(pat.span(CCBit.Digit, undefined, 1), pat.bytes(".)")),
                  "oper",
                ),
                pat.lit(" "),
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
                pat.mark("codeStart"),
                pat.spanBytes("`", 1),
                pat.mark("capEnd"),
                pat.scanInlineClose("codeStart", "capEnd", "codeEnd", "closeEnd"),
                pat.emit("codeStart", "codeEnd", "str"),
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
                pat.token(
                  pat.seq(
                    pat.opt(pat.lit("!")),
                    pat.lit("["),
                    pat.spanNot("]\n"),
                    pat.lit("]"),
                  ),
                  "func",
                ),
                pat.token(pat.lit("("), "punct"),
                pat.token(pat.spanNot(")\n"), "str"),
                pat.opt(pat.token(pat.lit(")"), "punct")),
              ),
            ),
          ],
        },
      ],
};

export default lang;
