import { describe, expect, test } from "bun:test";
import type { Root } from "hast";
import { Registry } from "limn-hl";
import { detectIn } from "limn-hl/detect";
import { all, go, py, ts } from "limn-hl/lang";
import { githubDark, tokyoNight } from "limn-hl/theme";
import rehypeStringify from "rehype-stringify";
import remarkParse from "remark-parse";
import remarkRehype from "remark-rehype";
import { unified } from "unified";
import rehypeLimn, { type RehypeLimnOptions } from "../src/index.js";

function renderMd(md: string, opts: RehypeLimnOptions): string {
  return String(
    unified()
      .use(remarkParse)
      .use(remarkRehype)
      .use(rehypeLimn, opts)
      .use(rehypeStringify)
      .processSync(md),
  );
}

describe("@limn-hl/rehype", () => {
  test("highlights fenced code blocks with inline theme styles", () => {
    const md = "```go\npackage main\nfunc main() { println(\"hi\") }\n```\n";
    const html = renderMd(md, { registry: all(), theme: tokyoNight });

    expect(html).toContain('class="limn limn-lang-go"');
    expect(html).toContain('data-lang="go"');
    expect(html).toContain(`background:${tokyoNight.bg}`);
    expect(html).toContain(`color:${tokyoNight.fg}`);
    expect(html).toContain("<span style=");
    expect(html).toContain('package</span>');
    expect(html).toContain('"hi"</span>');
  });

  test("emits CSS classes instead of inline styles when classes: true", () => {
    const md = "```ts\nconst x = 42;\n```\n";
    const html = renderMd(md, {
      registry: new Registry([ts()]),
      classes: true,
      classPrefix: "hl",
    });

    expect(html).toContain('class="hl hl-lang-ts"');
    expect(html).toContain('data-lang="ts"');
    expect(html).toContain('<span class="hl-kwd">const</span>');
    expect(html).toContain('<span class="hl-num">42</span>');
    expect(html).not.toContain("style=");
  });

  test("adds accurate line numbers without trailing phantom line", () => {
    const md = "```py\ndef add(a, b):\n    return a + b\n```\n";
    const html = renderMd(md, {
      registry: new Registry([py()]),
      theme: githubDark,
      lineNumbers: true,
    });

    expect(html).toContain("limn-numbered");
    expect(html).toContain("display:flex");
    expect(html).toContain(
      '<span class="limn-numbers" aria-hidden="true"',
    );
    expect(html).toContain(">1\n2</span>");
    expect(html).not.toContain(">1\n2\n3</span>");
  });

  test("auto-detects language for unlabeled code blocks when detect is provided", () => {
    const md = "```\npackage main\n\nimport \"fmt\"\n\nfunc main() { fmt.Println(1) }\n```\n";
    const html = renderMd(md, {
      registry: new Registry([go(), py()]),
      classes: true,
      detect: detectIn,
    });

    expect(html).toContain('class="limn limn-lang-go"');
    expect(html).toContain('data-lang="go"');
    expect(html).toContain('<span class="limn-kwd">package</span>');
  });

  test("escapes HTML special characters safely and preserves non-code content", () => {
    const md = "# Title\n\n```ts\nconst ok = a < b && c > d;\n```\n\nInline `code` stays intact.\n";
    const html = renderMd(md, { registry: new Registry([ts()]), classes: true });

    expect(html).toContain("<h1>Title</h1>");
    expect(html).toContain("Inline <code>code</code> stays intact.");
    expect(html).toContain("&#x3C;");
    expect(html).toContain("&#x26;&#x26;");
    expect(html).not.toContain("< b");
  });

  test("mutates HAST directly without string re-parsing", () => {
    const tree: Root = {
      type: "root",
      children: [
        {
          type: "element",
          tagName: "pre",
          properties: {},
          children: [
            {
              type: "element",
              tagName: "code",
              properties: { className: ["lang-go"] },
              children: [{ type: "text", value: "var n = 1\n" }],
            },
          ],
        },
      ],
    };

    const transform = rehypeLimn({ registry: new Registry([go()]), classes: true });
    transform(tree);

    const pre = tree.children[0];
    expect(pre?.type).toBe("element");
    if (pre?.type === "element") {
      expect(pre.properties?.dataLang).toBe("go");
      const code = pre.children[0];
      expect(code?.type).toBe("element");
      if (code?.type === "element") {
        expect(code.children[0]).toEqual({
          type: "element",
          tagName: "span",
          properties: { className: ["limn-kwd"] },
          children: [{ type: "text", value: "var" }],
        });
      }
    }
  });
});
