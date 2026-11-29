use std::fs;
use std::hint::black_box;
use std::path::Path;
use std::time::{Duration, Instant};

use limn::render::HtmlOptions;
use limn::{lang, render, theme, tokenize_into};
use syntect::highlighting::ThemeSet;
use syntect::html::highlighted_html_for_string;
use syntect::parsing::SyntaxSet;

struct CorpusFile {
    filename: &'static str,
    limn_lang: &'static str,
    ext: &'static str,
}

fn measure(bytes_per_iter: usize, mut f: impl FnMut()) -> f64 {
    for _ in 0..8 {
        f();
    }
    let target = Duration::from_millis(500);
    let mut iters: usize = 1;
    loop {
        let start = Instant::now();
        for _ in 0..iters {
            f();
        }
        let elapsed = start.elapsed();
        if elapsed >= target || iters >= (1 << 24) {
            return (bytes_per_iter as f64 * iters as f64) / (elapsed.as_secs_f64() * 1_000_000.0);
        }
        if elapsed < Duration::from_millis(10) {
            iters *= 16;
        } else {
            iters *= 2;
        }
    }
}

fn syntect_version() -> &'static str {
    let lock = include_str!("../Cargo.lock");
    let mut lines = lock.lines();
    while let Some(line) = lines.next() {
        if line == r#"name = "syntect""# {
            if let Some(ver) = lines.next() {
                if let Some(rest) = ver.strip_prefix("version = \"") {
                    return rest.trim_end_matches('"');
                }
            }
        }
    }
    "5.x"
}

fn main() {
    let reg = lang::all();
    let ps = SyntaxSet::load_defaults_newlines();
    let ts = ThemeSet::load_defaults();
    let syn_theme = &ts.themes["base16-ocean.dark"];

    let files = [
        CorpusFile {
            filename: "sample.go",
            limn_lang: "go",
            ext: "go",
        },
        CorpusFile {
            filename: "sample.js",
            limn_lang: "js",
            ext: "js",
        },
        CorpusFile {
            filename: "sample.rs",
            limn_lang: "rs",
            ext: "rs",
        },
        CorpusFile {
            filename: "sample.json",
            limn_lang: "json",
            ext: "json",
        },
    ];

    let corpus_dir = Path::new(env!("CARGO_MANIFEST_DIR")).join("../corpus");
    println!(
        "Rust syntect: {} (theme=base16-ocean.dark)\n",
        syntect_version()
    );
    println!(
        "{:<14} {:>6} | {:>12} | {:>12} | {:>12}",
        "File", "Bytes", "limn tok", "limn html", "syntect html"
    );
    println!("{}", "-".repeat(70));

    let mut tok_buf = Vec::with_capacity(1024);
    for f in &files {
        let src = fs::read_to_string(corpus_dir.join(f.filename)).expect("read corpus file");
        let n = src.len();
        let g = reg.lookup(f.limn_lang);
        let syntax = ps
            .find_syntax_by_extension(f.ext)
            .expect("syntect syntax missing");

        let limn_tok = measure(n, || {
            tok_buf.clear();
            tokenize_into(&mut tok_buf, black_box(&src), g, Some(reg));
            black_box(tok_buf.len());
        });
        let limn_html = measure(n, || {
            let out = render::html(
                reg,
                black_box(&src),
                HtmlOptions {
                    lang: f.limn_lang,
                    theme: Some(&theme::TOKYO_NIGHT),
                    hide_line_numbers: true,
                    ..HtmlOptions::default()
                },
            );
            black_box(out.len());
        });
        let syntect_html = measure(n, || {
            let out = highlighted_html_for_string(black_box(&src), &ps, syntax, syn_theme)
                .expect("syntect highlight");
            black_box(out.len());
        });

        println!(
            "{:<14} {:>6} | {:>9.2} MB | {:>9.2} MB | {:>9.2} MB",
            f.filename, n, limn_tok, limn_html, syntect_html
        );
    }
}
