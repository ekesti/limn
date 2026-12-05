import { cs, defineLang, lineSpan, lit, p, rule } from "../dsl/index.ts";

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
    const hunk = g.mode("hunk");

    const fileHeaders = [
      lineSpan("diff ", "section", { atLineStart: true, trans: g.to(root) }),
      lineSpan("index ", "section", { atLineStart: true, trans: g.to(root) }),
      lineSpan("new file mode ", "section", { atLineStart: true, trans: g.to(root) }),
      lineSpan("deleted file mode ", "section", { atLineStart: true, trans: g.to(root) }),
      lineSpan("old mode ", "section", { atLineStart: true, trans: g.to(root) }),
      lineSpan("new mode ", "section", { atLineStart: true, trans: g.to(root) }),
      lineSpan("rename from ", "section", { atLineStart: true, trans: g.to(root) }),
      lineSpan("rename to ", "section", { atLineStart: true, trans: g.to(root) }),
      lineSpan("copy from ", "section", { atLineStart: true, trans: g.to(root) }),
      lineSpan("copy to ", "section", { atLineStart: true, trans: g.to(root) }),
      lineSpan("similarity index ", "section", { atLineStart: true, trans: g.to(root) }),
      lineSpan("dissimilarity index ", "section", { atLineStart: true, trans: g.to(root) }),
      lineSpan("Binary files ", "section", { atLineStart: true, trans: g.to(root) }),
      lineSpan("\\ No newline at end of file", "cmnt", { atLineStart: true }),
      rule(p.seq(p.span(cs.of("@"), { min: 2 }), " ").emit("kwd"), {
        atLineStart: true,
        trans: g.to(hunkHead),
      }),
    ] as const;

    root.rules(
      ...fileHeaders,
      lineSpan("--- ", "section", { atLineStart: true }),
      lineSpan("+++ ", "section", { atLineStart: true }),
      lineSpan("+", "ins", { atLineStart: true }),
      lineSpan("-", "del", { atLineStart: true }),
    );

    hunkHead
      .defaultKind("kwd")
      .onNewline(g.to(hunk))
      .rules(
        rule(p.seq(" ", p.span(cs.of("@"), { min: 2 })).emit("kwd"), {
          trans: g.to(hunkTail),
        }),
      );

    hunkTail.defaultKind("cmnt").onNewline(g.to(hunk));

    hunk.rules(
      ...fileHeaders,
      // Inside a hunk, `--- ` is a deleted line unless it is a new git file header (`--- a/` / `--- /dev/null`).
      lineSpan("--- a/", "section", { atLineStart: true, trans: g.to(root) }),
      lineSpan("--- /dev/null", "section", { atLineStart: true, trans: g.to(root) }),
      lineSpan("+++ b/", "section", { atLineStart: true, trans: g.to(root) }),
      lineSpan("+++ /dev/null", "section", { atLineStart: true, trans: g.to(root) }),
      lineSpan("+", "ins", { atLineStart: true }),
      lineSpan(" +", "ins", { atLineStart: true }),
      lineSpan("-", "del", { atLineStart: true }),
      lineSpan(" -", "del", { atLineStart: true }),
    );
  },
);
