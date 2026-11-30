export interface Sample {
  readonly id: string;
  readonly label: string;
  readonly lang: string;
  readonly code: string;
}

export const SAMPLES: readonly Sample[] = [
  {
    id: "rust",
    label: "Rust",
    lang: "rs",
    code: `use limn::{detect, tokenize, TokenKind};

/* Nested block comments /* stay commented */ all the way through. */
#[inline(always)]
pub fn inspect<'a>(r#match: &'a str) -> (&'a str, usize) {
    let reg = limn::lang::all();
    let lang = detect(r#match);
    let raw = r##"multi-hash raw "# string with "quotes""##;
    let esc = (b'\\'', b"\\x1b[32m", 0xdead_beef_u32, 1_000.5f64);

    // TODO: verify lifetime 'static vs char literal 'x'
    let _tag: &'static str = if raw.contains('x') { lang } else { "plain" };
    let tokens = tokenize(r#match, reg.lookup(lang), &reg);
    let hits = tokens.iter().filter(|t| t.kind != TokenKind::Plain).count();

    println!("{lang}: {hits} spans ({esc:?})");
    (lang, hits)
}
`,
  },
  {
    id: "typescript",
    label: "TypeScript",
    lang: "ts",
    code: `import { detect } from "limn-hl/detect";
import { all } from "limn-hl/lang";
import { HtmlRenderer } from "limn-hl/render";
import { undefinedTheme } from "limn-hl/theme";

type Result<T> = T extends string ? { lang: string; out: T } : never;

export class Highlighter {
  #reg = all();
  #html = new HtmlRenderer({ theme: undefinedTheme });
  #tagRe = /<\\/?[a-z][\\w-]*\\b[^>]*>/gi; // regex literal, not division

  format(title: string, code: string, total = 1_000_000n): Result<string> {
    const ratio = Number(total) / 2 / 100; // division, not regex
    const lang = detect(code);
    const out = this.#html.highlight(this.#reg, code, lang);
    const header = \`\${title} [\${\`\${lang}:\${this.#tagRe.test(out) ? "html" : ratio}\`}]\`;
    return { lang, out: \`<!-- \${header} -->\\n\${out}\` };
  }
}
`,
  },
  {
    id: "go",
    label: "Go",
    lang: "go",
    code: `package main

import (
\t"fmt"
\t"github.com/ekesti/limn"
\t"github.com/ekesti/limn/lang"
)

type Number interface{ ~int | ~float64 }

type Metric[T Number] struct {
\tName  string \`json:"name,omitempty"\`
\tValue T      \`json:"value"\`
}

func run[T Number](ch <-chan Metric[T]) {
\t// Raw backticks preserve \\"escapes\\" verbatim; runes & hex-floats highlight cleanly
\traw := \`func add(a, b int) int { return a + b } // "\\n" stays raw\`
\tnums := []any{0x1.fp3, 3.14i, 1_000_000, '\\'', '\\u2603'}
\treg := lang.All()
\tdetected := limn.DetectIn(raw, reg)

\tselect {
\tcase m := <-ch:
\t\tfmt.Printf("[%s] %s=%v %v\\n", detected, m.Name, m.Value, nums)
\tdefault:
\t}
}
`,
  },
  {
    id: "markdown",
    label: "Markdown",
    lang: "md",
    code: `# limn markdown edge cases

Math \`2 * 3 * 4\` and intraword \`foo_bar_baz\` stay plain outside emphasis:
2 * 3 * 4, foo_bar_baz, _italic_, **bold**, ![badge](img.svg), [repo](https://github.com/ekesti/limn).

- [x] Fence info attributes (\`rs,no_run\`) still embed Rust
- [x] Four-backtick fences can wrap triple-backtick blocks

\`\`\`rs,no_run
fn main() {
    let items = [1, 2, 3];
    println!("{items:?}");
}
\`\`\`

\`\`\`\`md
Nested fence preview:
\`\`\`ts
export const ok = true;
\`\`\`
\`\`\`\`
`,
  },
  {
    id: "html",
    label: "HTML + CSS + JS",
    lang: "html",
    code: `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <style>
      :root { --accent: #5da994; }
      .card > code::before { content: "TS\\20"; color: var(--accent); }
      .card:has(button:hover) { border-color: color-mix(in srgb, var(--accent) 45%, transparent); }
    </style>
  </head>
  <body>
    <!-- Safe comment containing <script>alert(1)</script> stays comment -->
    <div class="card
      elevated" data-count="42">
      <span>Hi &amp; welcome &#x2713;</span>
    </div>
    <SCRIPT>
      const commentRe = /\\/\\*[\\s\\S]*?\\*\\//g;
      const msg = \`clean=\${!commentRe.test("/* ok */")} ratio=\${10 / 2}\`;
      console.log(msg);
    </SCRIPT>
  </body>
</html>
`,
  },
  {
    id: "python",
    label: "Python",
    lang: "py",
    code: `from dataclasses import dataclass


@dataclass(slots=True, frozen=True)
class Sample:
    """Triple-quoted doc with "quotes" and escaped \\""" stays string."""

    name: str
    score: float

    def format(self, meta: dict[str, int]) -> str:
        # Case-insensitive prefixes (RF / b) + nested f-string expressions & specs
        ansi = b"\\x1b[32m"
        raw_fmt = RF"path=C:\\tmp\\{self.name} {(scaled := self.score * 1_000 + 0j)=}"
        match meta.get(self.name):
            case int(n) if n > 0:
                return f"{ansi.decode()}{self.name}: {meta[self.name]:>4d} ({raw_fmt})"
            case _:
                return f"{self.name}: n/a"
`,
  },
  {
    id: "typst",
    label: "Typst",
    lang: "typst",
    code: `= Markup vs Code Mode

This is a set of rules for true or false and not none in context.
/* Nested /* block comments */ work in Typst too. */

#set text(font: "JetBrains Mono", size: 11pt)
#let ratio = 97.3%
#if ratio > 95% [for in true stay plain inside markup brackets]
#{ let sum = 1em + 2.5pt; sum }

Inline math $sum_(i=1)^n x_i^2$ and embedded fenced code:

\`\`\`zig
const std = @import("std");
pub fn main() void {
    std.debug.print("ratio={d:.1}%\\n", .{97.3});
}
\`\`\`

\`\`\`
untagged raw block stays str
\`\`\`
`,
  },
  {
    id: "sql",
    label: "SQL",
    lang: "sql",
    code: `/* Doubled single quotes inside strings & window functions */
WITH RECURSIVE recent AS (
  SELECT
    repo,
    lang,
    payload->>'owner' AS owner,
    COUNT(*) AS n,
    AVG(equiv_score)::numeric(6, 4) AS avg_equiv
  FROM eval_runs
  WHERE note <> 'O''Brien''s "raw" test'
    AND created_at >= CURRENT_DATE - INTERVAL '7 days'
  GROUP BY repo, lang, payload->>'owner'
)
-- TODO: rank weakest languages per owner
SELECT
  lang,
  owner,
  avg_equiv,
  RANK() OVER (PARTITION BY owner ORDER BY avg_equiv ASC) AS rnk
FROM recent
WHERE n >= 50
LIMIT 20;
`,
  },
  {
    id: "diff",
    label: "Diff",
    lang: "diff",
    code: `diff --git a/detect.go b/detect.go
index 8a3f112..4c91e04 100644
--- a/detect.go
+++ b/detect.go
@@ -351,7 +351,11 @@ func scoreDetect(b string, s *detectScorer) {
 \t\t\t\tfor j < le && j-i < 3 && b[j] >= 33 && b[j] < 128 && !isDetectIdentCont(b[j]) {
 \t\t\t\t\tj++
 \t\t\t\t}
 \t\t\t\tif j > i {
-\t\t\t\t\ts.addPrefixed("LP:", b[i:j])
+\t\t\t\t\tif j < rle && (b[j] == ' ' || b[j] == '\\t') {
+\t\t\t\t\t\ts.addPrefixedSuffix("LP:", b[i:j], " ")
+\t\t\t\t\t} else {
+\t\t\t\t\t\ts.addPrefixed("LP:", b[i:j])
+\t\t\t\t\t}
 \t\t\t\t}
 \t\t\t}
\\ No newline at end of file
`,
  },
  {
    id: "yaml",
    label: "YAML",
    lang: "yaml",
    code: `# Anchors, escaped quoted keys, non-number scalars, and explicit-indent block scalars
defaults: &defaults
  version: 1.2.3
  released: 2026-11-30
  "a: \\"quoted\\" key": true
  timeout_ms: 2500
  fallback: null

jobs:
  verify:
    <<: *defaults
    matrix: [go, rust, ts, zig]
    script: |2-
        # Inside |2- block scalar: not a YAML comment
        key: "not a YAML mapping"
      echo "dedented back to indent=2"
`,
  },
];
