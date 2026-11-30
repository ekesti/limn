import {
  CCBit,
  type LangSpec,
  pat,
  patRule,
  WS_BYTES,
} from "../tools/compiler/dsl/index.ts";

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
              pat.seq(
                pat.mark(0),
                pat.lit("#"),
                pat.skipToLimit(),
                pat.mark(1),
                pat.emit(0, 1, "cmnt", true),
              ),
              pat.seq(
                pat.mark(0),
                pat.lit("from", true),
                pat.notLook(pat.cls(CCBit.IdentCont)),
                pat.mark(1),
                pat.emit(0, 1, "kwd"),
                pat.spanBytes(WS_BYTES),
                pat.mark(2),
                pat.choice(
                  pat.seq(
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
                    pat.mark(3),
                    pat.spanBytes(WS_BYTES, 1),
                    pat.mark(4),
                    pat.lit("as", true),
                    pat.mark(5),
                    pat.spanBytes(WS_BYTES, 1),
                    pat.mark(6),
                    pat.spanNot(" \t#\n\r", 1),
                    pat.mark(7),
                    pat.spanBytes(WS_BYTES),
                    pat.opt(
                      pat.seq(
                        pat.mark(8),
                        pat.lit("#"),
                        pat.skipToLimit(),
                        pat.mark(9),
                        pat.emit(8, 9, "cmnt", true),
                      ),
                    ),
                    pat.skipToLimit(),
                    pat.embedDirect(2, 3, "bash-args"),
                    pat.emit(4, 5, "kwd"),
                    pat.emit(6, 7, "type"),
                  ),
                  pat.seq(
                    pat.skipToLimit(),
                    pat.mark(3),
                    pat.embedDirect(2, 3, "bash-args"),
                  ),
                ),
              ),
              pat.seq(
                pat.mark(0),
                pat.span(CCBit.IdentCont, undefined, 1),
                pat.mark(1),
                pat.choice(
                  pat.seq(
                    pat.tableHas(0, 0, 1),
                    pat.emit(0, 1, "kwd"),
                    pat.spanBytes(WS_BYTES),
                    pat.mark(2),
                    pat.skipToLimit(),
                    pat.mark(3),
                    pat.embedDirect(2, 3, "bash"),
                  ),
                  pat.seq(
                    pat.tableHas(1, 0, 1),
                    pat.emit(0, 1, "kwd"),
                    pat.spanBytes(WS_BYTES),
                    pat.mark(2),
                    pat.skipToLimit(),
                    pat.mark(3),
                    pat.embedDirect(2, 3, "bash-args"),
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
