import { describe, expect, test } from "bun:test";
import { Registry } from "limn-hl";
import { detectIn } from "limn-hl/detect";
import { all, go, py, ts } from "limn-hl/lang";
import { githubDark } from "limn-hl/theme";
import { Marked } from "marked";
import markedLimn from "../src/index.js";

describe("@limn-hl/marked", () => {
  test("highlights fenced code blocks synchronously", () => {
    const marked = new Marked(
      markedLimn({ registry: all(), theme: githubDark }),
    );
    const html = marked.parse("```ts\nexport const n = 7;\n```\n", {
      async: false,
    });

    expect(typeof html).toBe("string");
    expect(html).toContain('class="limn limn-lang-ts"');
    expect(html).toContain('data-lang="ts"');
    expect(html).toContain(`background:${githubDark.bg}`);
    expect(html).toContain("export const</span>");
    expect(html).toContain("7</span>");
  });

  test("supports classes mode, info strings, and line numbers", () => {
    const marked = new Marked(
      markedLimn({
        registry: new Registry([py()]),
        classes: true,
        classPrefix: "syn",
        lineNumbers: true,
      }),
    );
    const html = marked.parse("```py linenos\na = 1\nb = 2\n```\n", {
      async: false,
    });

    expect(html).toContain('class="syn syn-lang-py syn-numbered"');
    expect(html).toContain('<span class="syn-numbers" aria-hidden="true">1\n2</span>');
    expect(html).toContain('<span class="syn-num">1</span>');
  });

  test("auto-detects unlabeled blocks when detect is provided", () => {
    const marked = new Marked(
      markedLimn({
        registry: new Registry([go(), py()]),
        classes: true,
        detect: detectIn,
      }),
    );
    const html = marked.parse("```\npackage main\nfunc main() {}\n```\n", {
      async: false,
    });

    expect(html).toContain('data-lang="go"');
    expect(html).toContain('<span class="limn-kwd">package</span>');
  });
});
