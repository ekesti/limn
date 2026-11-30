import {
  CCBit,
  type LangSpec,
  pat,
  patRule,
  WS_BYTES,
} from "../dsl/index.ts";

const dockerSpec: LangSpec = {
  name: "docker",
  aliases: ["dockerfile"],
  group: "shell",
  filenames: ["dockerfile"],
  tables: [
    { foldCase: true, groups: [["kwd", "run cmd entrypoint"]] },
    {
      foldCase: true,
      groups: [
        [
          "kwd",
          "add arg copy env expose from healthcheck label maintainer onbuild shell stopsignal user volume workdir",
        ],
      ],
    },
  ],
  modes: [
    {
      name: "root",
      rules: [
        patRule(
          { allNonNl: true },
          pat.seq(
            pat.lineContLimit("\\"),
            pat.spanBytes(WS_BYTES),
            pat.choice(
              pat.token(pat.seq(pat.lit("#"), pat.skipToLimit()), "cmnt", true),
              pat.seq(
                pat.token(
                  pat.seq(
                    pat.lit("from", true),
                    pat.notLook(pat.cls(CCBit.IdentCont)),
                  ),
                  "kwd",
                ),
                pat.spanBytes(WS_BYTES),
                pat.choice(
                  pat.seq(
                    pat.embed(
                      pat.repeat(
                        pat.seq(
                          pat.notLook(
                            pat.seq(
                              pat.spanBytes(WS_BYTES, 1),
                              pat.lit("as", true),
                              pat.spanBytes(WS_BYTES, 1),
                            ),
                          ),
                          pat.notCls("\n#"),
                        ),
                        1,
                      ),
                      { direct: "bash-args" },
                    ),
                    pat.spanBytes(WS_BYTES, 1),
                    pat.token(pat.lit("as", true), "kwd"),
                    pat.spanBytes(WS_BYTES, 1),
                    pat.token(pat.spanNot(" \t#\n\r", 1), "type"),
                    pat.spanBytes(WS_BYTES),
                    pat.opt(
                      pat.token(
                        pat.seq(pat.lit("#"), pat.skipToLimit()),
                        "cmnt",
                        true,
                      ),
                    ),
                    pat.skipToLimit(),
                  ),
                  pat.embed(pat.skipToLimit(), { direct: "bash-args" }),
                ),
              ),
              pat.seq(
                pat.mark("cmdStart"),
                pat.span(CCBit.IdentCont, undefined, 1),
                pat.mark("cmdEnd"),
                pat.choice(
                  pat.seq(
                    pat.tableHas(0, "cmdStart", "cmdEnd"),
                    pat.emit("cmdStart", "cmdEnd", "kwd"),
                    pat.spanBytes(WS_BYTES),
                    pat.embed(pat.skipToLimit(), { direct: "bash" }),
                  ),
                  pat.seq(
                    pat.tableHas(1, "cmdStart", "cmdEnd"),
                    pat.emit("cmdStart", "cmdEnd", "kwd"),
                    pat.spanBytes(WS_BYTES),
                    pat.embed(pat.skipToLimit(), { direct: "bash-args" }),
                  ),
                ),
              ),
              pat.skipToLimit(),
            ),
          ),
          { atLineStart: true },
        ),
      ],
    },
  ],
};

export default dockerSpec;
