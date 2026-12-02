# @limn-hl/markdown-it

`markdown-it` plugin for [`limn-hl`](https://github.com/ekesti/limn). Hooks `md.options.highlight` without double `<pre>` wrapping.

## Install

```sh
npm install limn-hl @limn-hl/markdown-it
```

## Usage

```ts
import markdownItLimn from "@limn-hl/markdown-it";
import { detectIn } from "limn-hl/detect";
import { all } from "limn-hl/lang";
import { tokyoNight } from "limn-hl/theme";
import MarkdownIt from "markdown-it";

const md = new MarkdownIt().use(markdownItLimn, {
  registry: all(),
  theme: tokyoNight,
  detect: detectIn,
});

const html = md.render(markdown);
```

Pass a custom `new Registry([...])` instead of `all()` and omit `detect` to tree-shake unused languages and the detector. See [`docs/integrations.md`](https://github.com/ekesti/limn/blob/main/docs/integrations.md) for all options.
