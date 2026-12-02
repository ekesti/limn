# @limn-hl/rehype

Rehype plugin for [`limn-hl`](https://github.com/ekesti/limn). Builds HAST `<span>` nodes directly from `eachToken` with zero HTML re-parsing.

## Install

```sh
npm install limn-hl @limn-hl/rehype
```

## Usage

```ts
import rehypeLimn from "@limn-hl/rehype";
import { detectIn } from "limn-hl/detect";
import { all } from "limn-hl/lang";
import { tokyoNight } from "limn-hl/theme";
import rehypeStringify from "rehype-stringify";
import remarkParse from "remark-parse";
import remarkRehype from "remark-rehype";
import { unified } from "unified";

const html = String(
  unified()
    .use(remarkParse)
    .use(remarkRehype)
    .use(rehypeLimn, {
      registry: all(),
      theme: tokyoNight,
      lineNumbers: true,
      detect: detectIn,
    })
    .use(rehypeStringify)
    .processSync(markdown),
);
```

Pass a custom `new Registry([...])` instead of `all()` and omit `detect` to tree-shake unused languages and the detector. See [`docs/integrations.md`](https://github.com/ekesti/limn/blob/main/docs/integrations.md) for full options and CSS-class styling.
