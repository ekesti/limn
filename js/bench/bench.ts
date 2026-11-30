import { detect } from "../src/detect.js";
import { eachToken, type Token, tokenizeInto } from "../src/index.js";
import { all } from "../src/lang.js";
import { AnsiRenderer, HtmlRenderer } from "../src/render/index.js";
import { tokyoNight } from "../src/theme.js";

let sink = 0;

function blackBox<T>(val: T): T {
  if (typeof val === "number") {
    sink ^= val;
  } else if (typeof val === "string") {
    sink ^= val.length;
  }
  return val;
}

function measure(
  name: string,
  bytesPerIter: number,
  iters: number,
  fn: () => void,
): void {
  for (let i = 0; i < 8; i++) {
    fn();
  }
  const start = Bun.nanoseconds();
  for (let i = 0; i < iters; i++) {
    fn();
  }
  const elapsedSec = (Bun.nanoseconds() - start) / 1e9;
  const mbPerSec = (bytesPerIter * iters) / (elapsedSec * 1_000_000);
  console.log(`${name.padEnd(24)} ${mbPerSec.toFixed(2).padStart(8)} MB/s`);
}

function main(): void {
  const reg = all();
  const encoder = new TextEncoder();

  const samples: [string, string][] = [
    [
      "go",
      "package main\n// TODO: check\nfunc add(a, b int) int { s := `raw\\n`; return a + b + len(s) }\n".repeat(
        40,
      ),
    ],
    [
      "ts",
      "interface User { readonly id: string }\nconst u: User = { id: `u-${1}` };\n".repeat(
        40,
      ),
    ],
    [
      "py",
      '@dec\ndef greet(name: str) -> str:\n    return f"hi {name.upper()} {{ok}}"\n'.repeat(
        40,
      ),
    ],
    [
      "rs",
      '#[derive(Debug)]\nfn f<\'a>(s: &\'a str) -> usize { /* /* nest */ */ let r = r#"raw"#; println!("{}", r); 0..10; 1 }\n'.repeat(
        40,
      ),
    ],
    [
      "sql",
      "-- query\nSELECT id, name FROM users WHERE active = TRUE AND age >= 18;\n".repeat(
        40,
      ),
    ],
    [
      "json",
      '{\n  // jsonc\n  "name": "limn\\n",\n  "count": 42,\n  "ok": true\n}\n'.repeat(
        40,
      ),
    ],
    [
      "html",
      "<!DOCTYPE html>\n<html><!-- TODO --><style>.a{color:#fff}</style><script>const x = 1</script></html>\n".repeat(
        40,
      ),
    ],
    [
      "md",
      "# Title\n> quote\n**bold** *em* `code` [link](https://example.com)\n```go\npackage main\n```\n".repeat(
        40,
      ),
    ],
  ];

  const detectSrc =
    'package main\nimport "fmt"\nfunc main() { fmt.Println("hello") }\n'.repeat(
      200,
    );
  measure("detect", encoder.encode(detectSrc).length, 20_000, () => {
    blackBox(detect(detectSrc));
  });

  const buf: Token[] = [];
  for (const [name, src] of samples) {
    const g = reg.lookup(name);
    measure(`tokenizeInto/${name}`, encoder.encode(src).length, 5_000, () => {
      buf.length = 0;
      tokenizeInto(buf, src, g, reg);
      blackBox(buf.length);
    });
  }

  const goSrc = samples[0]![1];
  const goG = reg.lookup("go");
  measure("eachToken/go", encoder.encode(goSrc).length, 5_000, () => {
    let total = 0;
    eachToken(goSrc, goG, reg, (tok) => {
      total += tok.end - tok.start;
    });
    blackBox(total);
  });

  const renderSrc =
    "package main\n// comment TODO fix\nfunc add(a, b int) int { return a + b }\n".repeat(
      20,
    );
  const renderBytes = encoder.encode(renderSrc).length;
  const ansiRenderer = new AnsiRenderer({ theme: tokyoNight });
  measure("render.ansi/go", renderBytes, 5_000, () => {
    blackBox(ansiRenderer.highlight(reg, renderSrc, "go"));
  });
  const htmlRenderer = new HtmlRenderer({ theme: tokyoNight });
  measure("render.html/go", renderBytes, 5_000, () => {
    blackBox(htmlRenderer.highlight(reg, renderSrc, "go"));
  });

  if (sink === Number.MAX_SAFE_INTEGER) {
    console.log(sink);
  }
}

main();
