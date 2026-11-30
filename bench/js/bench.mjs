import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import hljs from "highlight.js";
import Prism from "prismjs";
import loadLanguages from "prismjs/components/index.js";
import { createHighlighter } from "shiki";

import { tokenizeInto } from "../../js/dist/index.js";
import { all } from "../../js/dist/lang.js";
import { HtmlRenderer } from "../../js/dist/render/index.js";
import { tokyoNight } from "../../js/dist/theme.js";

loadLanguages(["go", "rust", "json"]);

let sink = 0;
function blackBox(n) {
  sink ^= n;
}

function measure(bytesPerIter, fn) {
  for (let i = 0; i < 8; i++) {
    fn();
  }
  const targetNs = 500_000_000n;
  let iters = 1;
  for (;;) {
    const t0 = process.hrtime.bigint();
    for (let i = 0; i < iters; i++) {
      fn();
    }
    const elapsedNs = process.hrtime.bigint() - t0;
    if (elapsedNs >= targetNs || iters >= 1 << 24) {
      const elapsedSec = Number(elapsedNs) / 1e9;
      return (bytesPerIter * iters) / (elapsedSec * 1_000_000);
    }
    if (elapsedNs < 10_000_000n) {
      iters *= 16;
    } else {
      iters *= 2;
    }
  }
}

function pkgVersion(pkgName) {
  const pkgPath = fileURLToPath(
    import.meta.resolve(`${pkgName}/package.json`),
  );
  return JSON.parse(fs.readFileSync(pkgPath, "utf8")).version;
}

const here = path.dirname(fileURLToPath(import.meta.url));
const corpusDir = path.resolve(here, "..", "corpus");

const reg = all();
const shiki = await createHighlighter({
  themes: ["tokyo-night"],
  langs: ["go", "javascript", "rust", "json"],
});

const files = [
  { filename: "sample.go", limnLang: "go", prismLang: "go", hljsLang: "go", shikiLang: "go" },
  { filename: "sample.js", limnLang: "js", prismLang: "javascript", hljsLang: "javascript", shikiLang: "javascript" },
  { filename: "sample.rs", limnLang: "rs", prismLang: "rust", hljsLang: "rust", shikiLang: "rust" },
  { filename: "sample.json", limnLang: "json", prismLang: "json", hljsLang: "json", shikiLang: "json" },
];

console.log(`Runtime: Node.js ${process.version}`);
console.log(
  `Versions: prismjs=${pkgVersion("prismjs")}, highlight.js=${pkgVersion("highlight.js")}, shiki=${pkgVersion("shiki")}\n`,
);
console.log(
  `${"File".padEnd(14)} ${"Bytes".padStart(6)} | ${"limn tok".padStart(11)} | ${"limn html".padStart(11)} | ${"prism".padStart(11)} | ${"hljs".padStart(11)} | ${"shiki".padStart(11)}`,
);
console.log("-".repeat(86));

const htmlRenderer = new HtmlRenderer({ theme: tokyoNight });
const tokBuf = [];
for (const f of files) {
  const raw = fs.readFileSync(path.join(corpusDir, f.filename));
  const src = raw.toString("utf8");
  const bytes = raw.length;
  const g = reg.lookup(f.limnLang);

  const limnTok = measure(bytes, () => {
    tokBuf.length = 0;
    tokenizeInto(tokBuf, src, g, reg);
    blackBox(tokBuf.length);
  });
  const limnHtml = measure(bytes, () => {
    const out = htmlRenderer.highlight(reg, src, f.limnLang);
    blackBox(out.length);
  });
  const prismHtml = measure(bytes, () => {
    const out = Prism.highlight(src, Prism.languages[f.prismLang], f.prismLang);
    blackBox(out.length);
  });
  const hljsHtml = measure(bytes, () => {
    const out = hljs.highlight(src, { language: f.hljsLang }).value;
    blackBox(out.length);
  });
  const shikiHtml = measure(bytes, () => {
    const out = shiki.codeToHtml(src, { lang: f.shikiLang, theme: "tokyo-night" });
    blackBox(out.length);
  });

  console.log(
    `${f.filename.padEnd(14)} ${String(bytes).padStart(6)} | ${limnTok.toFixed(2).padStart(8)} MB | ${limnHtml.toFixed(2).padStart(8)} MB | ${prismHtml.toFixed(2).padStart(8)} MB | ${hljsHtml.toFixed(2).padStart(8)} MB | ${shikiHtml.toFixed(2).padStart(8)} MB`,
  );
}

if (sink === Number.MAX_SAFE_INTEGER) {
  console.log(sink);
}
