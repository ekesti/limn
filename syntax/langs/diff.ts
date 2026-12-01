import { defineLang, lineSpan, lit } from "../dsl/index.ts";

export default defineLang(
  {
    name: "diff",
    aliases: ["patch"],
    group: "shell",
    extensions: ["diff", "patch"],
  },
  (g) => {
    const root = g.mode("root");
    const hunkHead = g.mode("hunkHead");
    const hunkTail = g.mode("hunkTail");

    root.rules(
      lineSpan("diff ", "section", { atLineStart: true }),
      lineSpan("index ", "section", { atLineStart: true }),
      lineSpan("--- ", "section", { atLineStart: true }),
      lineSpan("+++ ", "section", { atLineStart: true }),
      lineSpan("new file mode ", "section", { atLineStart: true }),
      lineSpan("deleted file mode ", "section", { atLineStart: true }),
      lineSpan("old mode ", "section", { atLineStart: true }),
      lineSpan("new mode ", "section", { atLineStart: true }),
      lineSpan("rename from ", "section", { atLineStart: true }),
      lineSpan("rename to ", "section", { atLineStart: true }),
      lineSpan("copy from ", "section", { atLineStart: true }),
      lineSpan("copy to ", "section", { atLineStart: true }),
      lineSpan("similarity index ", "section", { atLineStart: true }),
      lineSpan("dissimilarity index ", "section", { atLineStart: true }),
      lineSpan("Binary files ", "section", { atLineStart: true }),
      lineSpan("\\ No newline at end of file", "cmnt", { atLineStart: true }),
      lit("@@ ", "kwd", { atLineStart: true, trans: g.to(hunkHead) }),
      lineSpan("+", "ins", { atLineStart: true }),
      lineSpan("-", "del", { atLineStart: true }),
    );

    hunkHead
      .defaultKind("kwd")
      .onNewline(g.to(root))
      .rules(lit(" @@", "kwd", { trans: g.to(hunkTail) }));

    hunkTail.defaultKind("cmnt").onNewline(g.to(root));
  },
);
