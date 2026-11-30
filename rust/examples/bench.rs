use std::hint::black_box;
use std::time::Instant;

use limn::render::{AnsiOptions, AnsiRenderer, HtmlOptions, HtmlRenderer};
use limn::{detect, each_token, lang, theme, tokenize_into};

fn measure(name: &str, bytes_per_iter: usize, iters: usize, mut f: impl FnMut()) {
    // Warmup
    for _ in 0..8 {
        f();
    }
    let start = Instant::now();
    for _ in 0..iters {
        f();
    }
    let elapsed = start.elapsed().as_secs_f64();
    let mb_per_s = (bytes_per_iter as f64 * iters as f64) / (elapsed * 1_000_000.0);
    println!("{name:<24} {mb_per_s:>8.2} MB/s");
}

fn main() {
    let reg = lang::all();
    let samples = [
        ("go", "package main\n// TODO: check\nfunc add(a, b int) int { s := `raw\\n`; return a + b + len(s) }\n".repeat(40)),
        ("ts", "interface User { readonly id: string }\nconst u: User = { id: `u-${1}` };\n".repeat(40)),
        ("py", "@dec\ndef greet(name: str) -> str:\n    return f\"hi {name.upper()} {{ok}}\"\n".repeat(40)),
        ("rs", "#[derive(Debug)]\nfn f<'a>(s: &'a str) -> usize { /* /* nest */ */ let r = r#\"raw\"#; println!(\"{}\", r); 0..10; 1 }\n".repeat(40)),
        ("sql", "-- query\nSELECT id, name FROM users WHERE active = TRUE AND age >= 18;\n".repeat(40)),
        ("json", "{\n  // jsonc\n  \"name\": \"limn\\n\",\n  \"count\": 42,\n  \"ok\": true\n}\n".repeat(40)),
        ("html", "<!DOCTYPE html>\n<html><!-- TODO --><style>.a{color:#fff}</style><script>const x = 1</script></html>\n".repeat(40)),
        ("md", "# Title\n> quote\n**bold** *em* `code` [link](https://example.com)\n```go\npackage main\n```\n".repeat(40)),
    ];

    let detect_src =
        "package main\nimport \"fmt\"\nfunc main() { fmt.Println(\"hello\") }\n".repeat(200);
    measure("detect", detect_src.len(), 20_000, || {
        black_box(detect(black_box(&detect_src)));
    });

    let mut buf = Vec::with_capacity(4096);
    for (name, src) in &samples {
        let g = reg.lookup(name);
        measure(&format!("tokenize_into/{name}"), src.len(), 5_000, || {
            buf.clear();
            tokenize_into(&mut buf, black_box(src), g, Some(reg));
            black_box(buf.len());
        });
    }

    let go_src = &samples[0].1;
    let go_g = reg.lookup("go");
    measure("each_token/go", go_src.len(), 5_000, || {
        let mut total = 0usize;
        each_token(black_box(go_src), go_g, Some(reg), |tok| {
            total += tok.len();
        });
        black_box(total);
    });

    let render_src =
        "package main\n// comment TODO fix\nfunc add(a, b int) int { return a + b }\n".repeat(20);
    let ansi_renderer = AnsiRenderer::new(AnsiOptions {
        theme: Some(&theme::TOKYO_NIGHT),
        ..AnsiOptions::default()
    });
    measure("render::ansi/go", render_src.len(), 5_000, || {
        black_box(ansi_renderer.highlight(reg, black_box(&render_src), "go"));
    });
    let html_renderer = HtmlRenderer::new(HtmlOptions {
        theme: Some(&theme::TOKYO_NIGHT),
        ..HtmlOptions::default()
    });
    measure("render::html/go", render_src.len(), 5_000, || {
        black_box(html_renderer.highlight(reg, black_box(&render_src), "go"));
    });
}
