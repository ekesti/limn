import { describe, expect, test } from "bun:test";
import { Registry } from "limn-hl";
import { detectIn } from "limn-hl/detect";
import { all, go, py, ts } from "limn-hl/lang";
import { tokyoNight } from "limn-hl/theme";
import MarkdownIt from "markdown-it";
import markdownItLimn from "../src/index.js";

describe("@limn-hl/markdown-it", () => {
  test("highlights fenced code blocks without double <pre> wrapping", () => {
    const md = new MarkdownIt().use(markdownItLimn, {
      registry: all(),
      theme: tokyoNight,
    });
    const html = md.render("```go\npackage main\n```\n");

    expect(html.match(/<pre\b/g)?.length).toBe(1);
    expect(html.match(/<code\b/g)?.length).toBe(1);
    expect(html).toContain('class="limn limn-lang-go"');
    expect(html).toContain('data-lang="go"');
    expect(html).toContain(`background:${tokyoNight.bg}`);
    expect(html).toContain("package</span>");
  });

  test("supports CSS classes, custom prefix, and info-string metadata", () => {
    const md = new MarkdownIt().use(markdownItLimn, {
      registry: new Registry([ts()]),
      classes: true,
      classPrefix: "code",
    });
    const html = md.render("```ts title=demo.ts {1}\nconst x = 1;\n```\n");

    expect(html).toContain('class="code code-lang-ts"');
    expect(html).toContain('<span class="code-kwd">const</span>');
    expect(html).not.toContain("style=");
  });

  test("renders accurate line numbers", () => {
    const md = new MarkdownIt().use(markdownItLimn, {
      registry: new Registry([py()]),
      classes: true,
      lineNumbers: true,
    });
    const html = md.render("```py\nx = 1\ny = 2\n```\n");

    expect(html).toContain("limn-numbered");
    expect(html).toContain('<span class="limn-numbers" aria-hidden="true">1\n2</span>');
  });

  test("auto-detects unlabeled fenced blocks when detect is passed", () => {
    const md = new MarkdownIt().use(markdownItLimn, {
      registry: new Registry([go(), py()]),
      classes: true,
      detect: detectIn,
    });
    const html = md.render("```\npackage main\nfunc main() {}\n```\n");

    expect(html).toContain('data-lang="go"');
    expect(html).toContain('<span class="limn-kwd">package</span>');
  });
});
