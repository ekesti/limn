# @limn-hl/marked

`marked` (v13+) extension for [`limn-hl`](https://github.com/ekesti/limn).

## Install

```sh
npm install limn-hl @limn-hl/marked
```

## Usage

```ts
import markedLimn from "@limn-hl/marked";
import { Registry } from "limn-hl";
import { detectIn } from "limn-hl/detect";
import { bash, py, ts } from "limn-hl/lang";
import { githubDark } from "limn-hl/theme";
import { Marked } from "marked";

const marked = new Marked(
  markedLimn({
    registry: new Registry([ts(), py(), bash()]),
    theme: githubDark,
    detect: detectIn,
  }),
);

const html = marked.parse(markdown, { async: false });
```

Use `all()` from `limn-hl/lang` to enable all 85 built-in languages. See [`docs/integrations.md`](https://github.com/ekesti/limn/blob/main/docs/integrations.md) for all options.
