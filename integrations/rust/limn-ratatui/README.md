## limn-ratatui

[`ratatui`](https://crates.io/crates/ratatui) (`ratatui-core`) adapter for [`limn-hl`](https://github.com/ekesti/limn). Streams tokens into `Text`, `Line`, and `Span` values.

### Install

```sh
cargo add limn-ratatui
```

### Usage

```rust
use limn_ratatui::limn::{lang, theme};
use limn_ratatui::{Options, Renderer};

let renderer = Renderer::new(Options {
    theme: Some(&theme::TOKYO_NIGHT),
    background: true,
    ..Default::default()
});

let src = "fn main() {\n    println!(\"hello\");\n}\n";
let text = renderer.highlight(lang::all(), src, "rs");
```

Spans without `'\t'` (or with `tab_width: 0`) borrow directly from `src`. Use `highlight_owned` for `Text<'static>`, or `render` when you already have `Vec<Token>`. Disable default features (`default-features = false`) to pick a custom subset of languages from `limn-hl`.

See [Framework Integrations](https://limn.ekesti.dev/guides/integrations) for more details.
