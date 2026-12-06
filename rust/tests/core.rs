use limn::{
    Grammar, Registry, Token, TokenKind, each_token, each_token_while, split_lines, tokenize,
    tokenize_into,
};

fn assert_valid_partition(label: &str, src: &str, toks: &[Token]) {
    if src.is_empty() {
        assert!(
            toks.is_empty(),
            "{label}: expected 0 tokens for empty input"
        );
        return;
    }
    let mut prev_end = 0u32;
    for (i, tok) in toks.iter().enumerate() {
        assert!(
            tok.start < tok.end,
            "{label}: invalid span token[{i}]={tok:?}"
        );
        assert_eq!(
            tok.start, prev_end,
            "{label}: gap/overlap at token[{i}]: prev={prev_end}, start={}",
            tok.start
        );
        assert!(
            tok.end as usize <= src.len(),
            "{label}: out of bounds token[{i}]={tok:?}, len={}",
            src.len()
        );
        if i > 0 {
            assert_ne!(
                toks[i - 1].kind,
                tok.kind,
                "{label}: uncoalesced adjacent same-kind tokens at {i}: {:?}",
                (&toks[i - 1], tok)
            );
        }
        prev_end = tok.end;
    }
    assert_eq!(prev_end as usize, src.len(), "{label}: incomplete coverage");
}

#[test]
fn custom_grammar_and_registry_ops() {
    let mini = Grammar::new("mini", &["mn"], |src, e| {
        let bytes = src.as_bytes();
        let mut pos = 0;
        while pos < bytes.len() {
            let start = pos;
            let b = bytes[start];
            if b == b'/' && start + 1 < bytes.len() && bytes[start + 1] == b'*' {
                pos = src[start + 2..]
                    .find("*/")
                    .map(|idx| start + 2 + idx + 2)
                    .unwrap_or(bytes.len());
                e.emit(start, pos, TokenKind::Comment);
            } else if b.is_ascii_alphabetic() || b == b'_' {
                pos += 1;
                while pos < bytes.len()
                    && (bytes[pos].is_ascii_alphanumeric() || bytes[pos] == b'_')
                {
                    pos += 1;
                }
                match &src[start..pos] {
                    "let" | "return" => e.emit(start, pos, TokenKind::Keyword),
                    _ if bytes.get(pos) == Some(&b'(') => e.emit(start, pos, TokenKind::Func),
                    _ => {}
                }
            } else if b.is_ascii_digit() {
                pos += 1;
                while pos < bytes.len() && bytes[pos].is_ascii_digit() {
                    pos += 1;
                }
                e.emit(start, pos, TokenKind::Number);
            } else {
                pos += 1;
            }
        }
    });

    let reg = Registry::new([mini]);
    assert!(reg.lookup("MN").is_some());
    assert_eq!(reg.names(), vec!["mini"]);

    let src = "/* note */ let x = add(1, 2);";
    let toks = reg.tokenize(src, "mini");
    assert_valid_partition("mini", src, &toks);
    assert!(
        toks.iter()
            .any(|t| t.kind == TokenKind::Comment && t.text(src) == "/* note */")
    );
    assert!(
        toks.iter()
            .any(|t| t.kind == TokenKind::Keyword && t.text(src) == "let")
    );
    assert!(
        toks.iter()
            .any(|t| t.kind == TokenKind::Func && t.text(src) == "add")
    );
    assert!(
        toks.iter()
            .any(|t| t.kind == TokenKind::Number && t.text(src) == "1")
    );

    let custom2 = Grammar::new("plain2", &[], |_, _| {});
    let extended = reg.with([custom2]);
    assert_eq!(extended.names(), vec!["mini", "plain2"]);

    // Reusable destination buffer + streaming + early termination.
    let mut reused = Vec::new();
    tokenize_into(&mut reused, src, reg.lookup("mini"), Some(&reg));
    assert_eq!(reused, toks);

    let mut streamed = Vec::new();
    each_token(src, reg.lookup("mini"), Some(&reg), |t| streamed.push(t));
    assert_eq!(streamed, toks);

    let mut limited = Vec::new();
    each_token_while(src, reg.lookup("mini"), Some(&reg), |t| {
        limited.push(t);
        limited.len() < 3
    });
    assert_eq!(limited.len(), 3);
}

#[test]
fn split_lines_preserves_offsets() {
    let src = "a\nb\nc";
    let toks = vec![Token::new(0, src.len() as u32, TokenKind::Comment)];
    let lines = split_lines(src, &toks);
    assert_eq!(lines.len(), 3);
    assert_eq!(lines[0][0].text(src), "a");
    assert_eq!(lines[1][0].text(src), "b");
    assert_eq!(lines[2][0].text(src), "c");
    assert!(split_lines("", &[]).is_empty());
    assert_eq!(tokenize("", None, None).len(), 0);
}

#[cfg(feature = "all-langs")]
#[test]
fn adversarial_inputs_all_languages() {
    let reg = limn::lang::all();
    let long_nest = format!("{}{}{}", "${".repeat(40), "1", "}".repeat(40));
    let adversarial = [
        "",
        "x",
        "\"unclosed string",
        "'unclosed",
        "`unclosed ${nested",
        "/* unclosed /* nested",
        "'''unclosed",
        "r#\"unclosed",
        "// 中文注释\nconst x = \"你好世界\" + 1\n",
        "cat <<你好你好你好你好你好你好\nhello 😀\n你好你好你好你好你好你好\n",
        "a { content: \"\\中\\😀\"; }\r\n",
        &long_nest,
    ];

    for name in reg.names() {
        for &src in &adversarial {
            let toks = reg.tokenize(src, name);
            assert_valid_partition(name, src, &toks);
        }
    }
}

#[cfg(feature = "lang-js")]
#[test]
fn js_regex_highlights_without_registry() {
    let src = "const re = /abc\\d+/gi;";
    let toks = limn::tokenize(src, Some(limn::lang::js()), None);
    let kinds: Vec<(&str, limn::TokenKind)> = toks.iter().map(|t| (t.text(src), t.kind)).collect();
    assert!(kinds.contains(&("/", limn::TokenKind::Punctuation)));
    assert!(kinds.contains(&("abc", limn::TokenKind::String)));
    assert!(kinds.contains(&("\\d", limn::TokenKind::Escape)));
    assert!(kinds.contains(&("+", limn::TokenKind::Operator)));
    assert!(kinds.contains(&("gi", limn::TokenKind::Keyword)));
}

#[cfg(all(feature = "detect", feature = "all-langs"))]
#[test]
fn detect_in_restricts_to_registry() {
    let sub = Registry::new([
        limn::lang::go().clone(),
        limn::lang::js().clone(),
        limn::lang::c().clone(),
    ]);
    assert_eq!(
        limn::detect_in(
            "export interface User { id: string }\nconst x: number = 1;",
            &sub
        ),
        "js"
    );
    assert_eq!(
        limn::detect_in(
            "#include <iostream>\nint main() { std::cout << 1; }\n",
            &sub
        ),
        "c"
    );
    assert_eq!(
        limn::detect_in("package main\nfunc main() {}\n", &sub),
        "go"
    );
    let py = limn::detect_in(
        "#!/usr/bin/env python3\ndef foo(x):\n    return x + 1\n",
        &sub,
    );
    assert!(py == "plain" || sub.lookup(py).is_some());
    assert_eq!(
        limn::detect_in("just a plain sentence without code markers.", &sub),
        "plain"
    );
    let empty = Registry::new([]);
    assert_eq!(
        limn::detect_in("package main\nfunc main() {}\n", &empty),
        "plain"
    );

    let all = limn::lang::all();
    let sample = "package main\nfunc main() {}\n";
    assert_eq!(limn::detect_in(sample, all), limn::detect(sample));
}

#[cfg(feature = "themes")]
#[test]
fn themes_metadata_and_palettes() {
    use limn::theme;

    let names = theme::names();
    assert!(!names.is_empty());

    for &name in names {
        let th = theme::by_name(name).unwrap_or_else(|| panic!("missing theme {name}"));
        assert_eq!(th.name, name);
        assert!(matches!(th.scheme.as_str(), "light" | "dark"));
        assert!(!th.bg.hex.is_empty() && th.bg.rgb.is_some());
        assert!(!th.fg.hex.is_empty() && th.fg.rgb.is_some());
        assert!(!th.numbers.hex.is_empty() && th.numbers.rgb.is_some());

        for kind in TokenKind::all_semantic() {
            let slot = &th.tokens[kind.index()];
            assert!(!slot.hex.is_empty() && slot.rgb.is_some());
        }
    }

    assert!(theme::by_name("TOKYO-NIGHT").is_some());
    assert_eq!(
        theme::by_name("undefined-theme").map(|t| t.name.as_ref()),
        Some(theme::UNDEFINED_THEME.name.as_ref())
    );

    let dyn_hex = String::from("#ff00aa");
    let custom = theme::TOKYO_NIGHT
        .clone()
        .with_name(String::from("runtime-custom"))
        .with_token(TokenKind::Keyword, theme::Color::owned(dyn_hex))
        .with_style(
            TokenKind::Keyword,
            theme::FontStyle::BOLD | theme::FontStyle::UNDERLINE,
        )
        .with_token(TokenKind::Comment, theme::Color::owned("#666666"))
        .with_style(TokenKind::Comment, theme::FontStyle::NONE);
    assert_eq!(custom.name, "runtime-custom");
    assert_eq!(
        custom.tokens[TokenKind::Keyword.index()].as_str(),
        "#ff00aa"
    );
    assert_eq!(
        custom.tokens[TokenKind::Keyword.index()].rgb,
        Some(theme::Rgb::new(255, 0, 170))
    );

    #[cfg(all(feature = "render", feature = "lang-js"))]
    {
        let reg = limn::Registry::new([limn::lang::js().clone()]);
        let html = limn::render::HtmlRenderer::new(limn::render::HtmlOptions {
            theme: Some(&custom),
            ..Default::default()
        })
        .highlight(&reg, "const x = 1 // hi", "js");
        assert!(
            html.contains("style=\"color:#ff00aa;font-weight:bold;text-decoration:underline\"")
        );
        assert!(html.contains("style=\"color:#666666\""));
        assert!(!html.contains("font-style:italic"));

        let ansi = limn::render::AnsiRenderer::new(limn::render::AnsiOptions {
            theme: Some(&custom),
        })
        .highlight(&reg, "const x = 1 // hi", "js");
        assert!(ansi.contains("\x1b[1;4;38;2;255;0;170mconst\x1b[0m"));
        assert!(ansi.contains("\x1b[38;2;102;102;102m// hi\x1b[0m"));

        let css_out = limn::render::css(&custom, "");
        assert!(css_out.contains(
            ".limn-kwd { color: #ff00aa; font-weight: bold; text-decoration: underline; }"
        ));
        assert!(!css_out.contains("font-style: italic"));

        let rules = limn::render::css_var_rules("");
        assert!(rules.contains(".limn { background: var(--limn-bg); color: var(--limn-fg); }"));
        assert!(rules.contains(".limn-numbers { color: var(--limn-numbers); }"));
        assert!(rules.contains(".limn-kwd { color: var(--limn-kwd); }"));
        assert!(rules.contains(".limn-cmnt { color: var(--limn-cmnt); font-style: italic; }"));
        assert!(limn::render::css_var_rules("sh").contains(".sh-err { color: var(--sh-err); }"));
    }
}

#[cfg(feature = "all-langs")]
#[test]
fn each_token_while_vm_prefix_parity() {
    let reg = limn::lang::all();
    for (lang, src) in [
        ("rs", "fn main() { let x = 1; let y = \"hi\"; }\n"),
        (
            "html",
            "<div><script>const a = 1; const b = 2;</script><p>end</p></div>\n",
        ),
    ] {
        let full = reg.tokenize(src, lang);
        assert!(full.len() > 5);
        for k in [1, 3, 5, full.len() / 2] {
            let mut prefix = Vec::new();
            reg.each_token_while(src, lang, |t| {
                prefix.push(t);
                prefix.len() < k
            });
            assert_eq!(prefix, full[..k], "lang={lang} k={k}");
        }
    }
}

#[cfg(feature = "all-langs")]
fn byte_kinds(len: usize, toks: &[limn::Token]) -> Vec<TokenKind> {
    let mut out = vec![TokenKind::Plain; len];
    let mut cursor = 0usize;
    for t in toks {
        let s = t.start as usize;
        let e = t.end as usize;
        assert_eq!(
            s, cursor,
            "non-contiguous token: expected {cursor}, got {s}..{e}"
        );
        assert!(
            e > s && e <= len,
            "invalid token bounds {s}..{e} for len {len}"
        );
        for b in &mut out[s..e] {
            *b = t.kind;
        }
        cursor = e;
    }
    assert_eq!(cursor, len, "tokens ended at {cursor}, expected {len}");
    out
}

#[cfg(feature = "all-langs")]
#[test]
fn scan_from_checkpoint_parity_all_361_fixtures() {
    use std::fs;
    use std::path::Path;

    use limn::Checkpoint;

    let reg = limn::lang::all();
    let root = Path::new(env!("CARGO_MANIFEST_DIR")).join("../fixtures/testdata");
    let mut total_files = 0usize;
    let mut total_checkpoints = 0usize;
    let mut total_embed_checkpoints = 0usize;

    let mut lang_dirs: Vec<_> = fs::read_dir(&root)
        .expect("read fixtures/testdata")
        .map(|e| e.unwrap().path())
        .filter(|p| p.is_dir())
        .collect();
    lang_dirs.sort();

    for lang_dir in lang_dirs {
        let lang = lang_dir.file_name().unwrap().to_str().unwrap();
        if reg.lookup(lang).is_none() {
            continue;
        }
        let mut files: Vec<_> = fs::read_dir(&lang_dir)
            .unwrap()
            .map(|e| e.unwrap().path())
            .filter(|p| p.is_file())
            .collect();
        files.sort();

        for file in files {
            let src = fs::read_to_string(&file).unwrap();
            total_files += 1;

            let full = reg.tokenize(&src, lang);
            let expected = byte_kinds(src.len(), &full);

            let mut scan_toks = Vec::new();
            let mut cps: Vec<(usize, Checkpoint)> = Vec::new();
            reg.scan_from(
                &src,
                0,
                &Checkpoint::initial(),
                lang,
                |t| scan_toks.push(t),
                |off, cp| {
                    assert!(
                        off > 0 && off < src.len(),
                        "bad cp offset {off} in {file:?}"
                    );
                    assert_eq!(
                        src.as_bytes()[off - 1],
                        b'\n',
                        "cp not at line start in {file:?}"
                    );
                    if let Some(&(prev_off, _)) = cps.last() {
                        assert!(
                            off > prev_off,
                            "non-monotonic cp {off} <= {prev_off} in {file:?}"
                        );
                    }
                    cps.push((off, cp.clone()));
                    true
                },
            );
            assert_eq!(
                byte_kinds(src.len(), &scan_toks),
                expected,
                "initial scan_from mismatch in {file:?}"
            );

            for (idx, (off, cp)) in cps.iter().enumerate() {
                total_checkpoints += 1;
                if !cp.is_initial() && format!("{cp:?}").contains("embeds: [") {
                    total_embed_checkpoints += 1;
                }
                let mut res_toks = Vec::new();
                let mut res_cps: Vec<(usize, Checkpoint)> = Vec::new();
                reg.scan_from(
                    &src[*off..],
                    *off,
                    cp,
                    lang,
                    |t| res_toks.push(t),
                    |o, c| {
                        res_cps.push((o, c.clone()));
                        true
                    },
                );
                // Verify exact byte-for-byte coverage in [off..src.len())
                let mut shifted = Vec::with_capacity(res_toks.len());
                for t in &res_toks {
                    assert!(
                        t.start as usize >= *off,
                        "token before base_offset in {file:?} at {off}"
                    );
                    shifted.push(Token::new(
                        t.start - *off as u32,
                        t.end - *off as u32,
                        t.kind,
                    ));
                }
                let got = byte_kinds(src.len() - *off, &shifted);
                assert_eq!(
                    got,
                    expected[*off..],
                    "resumed token mismatch in {file:?} (lang={lang}) resuming at offset {off}, cp={cp:?}"
                );
                assert_eq!(
                    res_cps,
                    cps[idx + 1..],
                    "resumed checkpoints mismatch in {file:?} (lang={lang}) resuming at offset {off}"
                );
            }
        }
    }

    assert!(
        total_files >= 350,
        "expected >= 350 fixtures, got {total_files}"
    );
    assert!(
        total_checkpoints >= 500,
        "expected many checkpoints, got {total_checkpoints}"
    );
    assert!(
        total_embed_checkpoints > 0,
        "expected Tier 2 embed checkpoints, got 0"
    );
}

#[cfg(feature = "all-langs")]
#[test]
fn scan_from_tier2_embedded_html_md_heredoc_and_early_stop() {
    use limn::Checkpoint;

    let reg = limn::lang::all();

    // 1. HTML with embedded <script>: verify checkpoints inside JS, early
    //    convergence, and closing </script> edit.
    let html = "<!doctype html>\n<html>\n<script>\nconst a = 1;\nconst b = 2;\nconst c = 3;\n</script>\n<p>hi</p>\n</html>\n";
    let mut cps = Vec::new();
    reg.scan_from(
        html,
        0,
        &Checkpoint::initial(),
        "html",
        |_| {},
        |off, cp| {
            cps.push((off, cp.clone()));
            true
        },
    );
    let b_off = html.find("const b = 2;").unwrap();
    let c_off = html.find("const c = 3;").unwrap();
    let b_cp = cps
        .iter()
        .find(|(o, _)| *o == b_off)
        .expect("checkpoint at line inside <script>")
        .1
        .clone();
    let c_cp = cps
        .iter()
        .find(|(o, _)| *o == c_off)
        .expect("checkpoint at next line inside <script>")
        .1
        .clone();
    assert!(!b_cp.is_initial());
    assert_eq!(b_cp, c_cp);

    // Edit line b (`2` -> `9`), resume from b_off and stop as soon as
    // checkpoint converges at c_off.
    let edited = html.replace("const b = 2;", "const b = 9;");
    let mut line_toks = Vec::new();
    let mut stopped_at = None;
    reg.scan_from(
        &edited[b_off..],
        b_off,
        &b_cp,
        "html",
        |t| line_toks.push(t),
        |off, cp| {
            if off >= c_off && cp == &c_cp {
                stopped_at = Some(off);
                return false;
            }
            true
        },
    );
    assert_eq!(stopped_at, Some(c_off));
    assert_eq!(line_toks.first().unwrap().start as usize, b_off);
    assert_eq!(line_toks.last().unwrap().end as usize, c_off);

    // Edit line b to close </script> early mid-line and at col 0!
    for replaced in [
        html.replace("const b = 2;", "const b = 9;</script><p>x</p>"),
        html.replace("const b = 2;", "</script><p>x</p>"),
    ] {
        let full = reg.tokenize(&replaced, "html");
        let expected = byte_kinds(replaced.len(), &full);
        let mut res = Vec::new();
        reg.scan_from(
            &replaced[b_off..],
            b_off,
            &b_cp,
            "html",
            |t| res.push(t),
            |_, _| true,
        );
        let shifted: Vec<_> = res
            .iter()
            .map(|t| Token::new(t.start - b_off as u32, t.end - b_off as u32, t.kind))
            .collect();
        assert_eq!(
            byte_kinds(replaced.len() - b_off, &shifted),
            expected[b_off..]
        );
    }

    // 2. Markdown with nested HTML -> <script> -> JS (depth 2 embed!)
    let md = "# Title\n\n```html\n<script>\nlet a = 1;\nlet b = 2;\n</script>\n```\n\nfooter\n";
    let md_full = reg.tokenize(md, "md");
    let md_expected = byte_kinds(md.len(), &md_full);
    let mut md_cps = Vec::new();
    reg.scan_from(
        md,
        0,
        &Checkpoint::initial(),
        "md",
        |_| {},
        |off, cp| {
            md_cps.push((off, cp.clone()));
            true
        },
    );
    let js_b_off = md.find("let b = 2;").unwrap();
    let js_b_cp = md_cps
        .iter()
        .find(|(o, _)| *o == js_b_off)
        .expect("depth-2 embed checkpoint")
        .1
        .clone();
    let mut md_res = Vec::new();
    reg.scan_from(
        &md[js_b_off..],
        js_b_off,
        &js_b_cp,
        "md",
        |t| md_res.push(t),
        |_, _| true,
    );
    let shifted: Vec<_> = md_res
        .iter()
        .map(|t| Token::new(t.start - js_b_off as u32, t.end - js_b_off as u32, t.kind))
        .collect();
    assert_eq!(
        byte_kinds(md.len() - js_b_off, &shifted),
        md_expected[js_b_off..]
    );

    // 3. Bash heredoc (selfMode embed!)
    let sh = "cat <<EOF\nhello $USER\nline 2 $HOME\nEOF\necho done\n";
    let sh_full = reg.tokenize(sh, "bash");
    let sh_expected = byte_kinds(sh.len(), &sh_full);
    let mut sh_cps = Vec::new();
    reg.scan_from(
        sh,
        0,
        &Checkpoint::initial(),
        "bash",
        |_| {},
        |off, cp| {
            sh_cps.push((off, cp.clone()));
            true
        },
    );
    let l2_off = sh.find("line 2").unwrap();
    let l2_cp = sh_cps
        .iter()
        .find(|(o, _)| *o == l2_off)
        .expect("heredoc checkpoint")
        .1
        .clone();
    let mut sh_res = Vec::new();
    reg.scan_from(
        &sh[l2_off..],
        l2_off,
        &l2_cp,
        "bash",
        |t| sh_res.push(t),
        |_, _| true,
    );
    let shifted: Vec<_> = sh_res
        .iter()
        .map(|t| Token::new(t.start - l2_off as u32, t.end - l2_off as u32, t.kind))
        .collect();
    assert_eq!(
        byte_kinds(sh.len() - l2_off, &shifted),
        sh_expected[l2_off..]
    );
}

#[test]
fn custom_scanner_checkpoints_and_resume() {
    // Host-defined scanner supporting multi-line `/* ... */` comments and
    // reporting resumable state at each line start (works even under
    // `--no-default-features`).
    let custom = Grammar::new("hostlang", &[], |src, e| {
        let mut in_comment = !e.resume_state().is_empty();
        let bytes = src.as_bytes();
        let mut i = 0usize;
        while i < bytes.len() {
            if in_comment {
                let start = i;
                while i < bytes.len() {
                    if bytes[i] == b'\n' {
                        i += 1;
                        e.emit(start, i, TokenKind::Comment);
                        if !e.checkpoint(i, b"in-block-comment") {
                            return;
                        }
                        break;
                    }
                    if i + 1 < bytes.len() && bytes[i] == b'*' && bytes[i + 1] == b'/' {
                        i += 2;
                        in_comment = false;
                        e.emit(start, i, TokenKind::Comment);
                        break;
                    }
                    i += 1;
                }
                if i == bytes.len() && in_comment {
                    e.emit(start, i, TokenKind::Comment);
                }
                continue;
            }
            if bytes[i] == b'\n' {
                i += 1;
                if !e.checkpoint(i, &[]) {
                    return;
                }
                continue;
            }
            if i + 1 < bytes.len() && bytes[i] == b'/' && bytes[i + 1] == b'*' {
                in_comment = true;
                let start = i;
                i += 2;
                e.emit(start, i, TokenKind::Comment);
                continue;
            }
            if src[i..].starts_with("fn") {
                e.emit(i, i + 2, TokenKind::Keyword);
                i += 2;
                continue;
            }
            i += 1;
        }
    });

    let reg = Registry::new([custom]);
    let src = "fn a\n/* line1\nline2\nend */ fn b\nfn c\n";

    // Normal tokenize works and reports wants_checkpoints() == false
    // implicitly.
    let full = reg.tokenize(src, "hostlang");
    assert_valid_partition("hostlang full", src, &full);

    // Full scan_from collects checkpoints at every line start.
    let mut scan_toks = Vec::new();
    let mut cps = Vec::new();
    reg.scan_from(
        src,
        0,
        &limn::Checkpoint::initial(),
        "hostlang",
        |t| scan_toks.push(t),
        |off, cp| {
            cps.push((off, cp.clone()));
            true
        },
    );
    let coalesce = |toks: &[Token]| -> Vec<Token> {
        let mut out: Vec<Token> = Vec::new();
        for &t in toks {
            if let Some(last) = out.last_mut()
                && last.kind == t.kind
                && last.end == t.start
            {
                last.end = t.end;
            } else {
                out.push(t);
            }
        }
        out
    };
    assert_eq!(coalesce(&scan_toks), full);
    assert_eq!(cps.len(), 5);
    assert!(cps[0].1.is_initial());
    assert!(!cps[1].1.is_initial()); // inside /* comment (16-byte heap-spilled state)
    assert_eq!(cps[1].1, cps[2].1); // identical comment state on line 2 and line 3
    assert!(cps[3].1.is_initial()); // converged back to initial after */
    // Resuming from line 2 (inside multi-line comment) matches tail exactly.
    let line2_off = src.find("line2").unwrap();
    let line2_cp = cps
        .iter()
        .find(|(o, _)| *o == line2_off)
        .expect("line2 checkpoint")
        .1
        .clone();
    let mut resumed = Vec::new();
    reg.scan_from(
        &src[line2_off..],
        line2_off,
        &line2_cp,
        "hostlang",
        |t| resumed.push(t),
        |_, _| true,
    );
    let expected_tail: Vec<Token> = full
        .iter()
        .copied()
        .filter(|t| t.end as usize > line2_off)
        .map(|t| {
            if (t.start as usize) < line2_off {
                Token::new(line2_off as u32, t.end, t.kind)
            } else {
                t
            }
        })
        .collect();
    assert_eq!(coalesce(&resumed), expected_tail);

    // Early stop from on_checkpoint delivers tokens only up to stop offset.
    let mut stopped_toks = Vec::new();
    let mut stopped_at = 0usize;
    reg.scan_from(
        &src[line2_off..],
        line2_off,
        &line2_cp,
        "hostlang",
        |t| stopped_toks.push(t),
        |off, _| {
            stopped_at = off;
            false
        },
    );
    assert_eq!(stopped_at, src.find("end */").unwrap());
    assert_eq!(stopped_toks.last().unwrap().end as usize, stopped_at);
    assert_eq!(stopped_toks[0].kind, TokenKind::Comment);
}

#[test]
#[cfg(feature = "all-langs")]
fn custom_checkpoint_isolation_and_http_embed_resume() {
    use std::sync::atomic::{AtomicBool, Ordering};

    static SAW_EMBED_WANTS_CP: AtomicBool = AtomicBool::new(false);
    static SAW_RESUMED_FLAG: AtomicBool = AtomicBool::new(false);
    static PRESERVED_STATE: AtomicBool = AtomicBool::new(false);

    let plug = Grammar::new("plugcp", &[], |src, e| {
        if e.wants_checkpoints() {
            SAW_EMBED_WANTS_CP.store(true, Ordering::SeqCst);
        }
        e.emit(0, src.len(), TokenKind::String);
        let _ = e.checkpoint(src.len(), b"x");
    });
    let host = Grammar::new("hostembed", &[], |src, e| {
        if e.is_resumed() {
            SAW_RESUMED_FLAG.store(true, Ordering::SeqCst);
        }
        let js = e.lookup("js");
        e.embed(src, 0, src.len().min(5), js, TokenKind::Plain);
        if e.resume_state() == b"s7" {
            PRESERVED_STATE.store(true, Ordering::SeqCst);
        }
        // Checkpoint behind already-emitted range must be ignored.
        e.emit(0, src.len(), TokenKind::Comment);
        let _ = e.checkpoint(1, b"bad");
        let _ = e.checkpoint(src.len(), b"s7");
    });

    let reg = limn::lang::all().with([plug, host]);

    // 1. Custom grammar inside Markdown fence must not emit bare custom
    //    checkpoints.
    let md_src = "```plugcp\nfirst\nsecond\n```\n";
    let second_off = md_src.find("second").unwrap();
    let mut md_cps = Vec::new();
    reg.scan_from(
        md_src,
        0,
        &limn::Checkpoint::initial(),
        "md",
        |_| {},
        |off, cp| {
            md_cps.push((off, cp.clone()));
            true
        },
    );
    assert!(!SAW_EMBED_WANTS_CP.load(Ordering::SeqCst));
    assert!(!md_cps.iter().any(|(o, _)| *o == second_off));

    // 2. Untracked embed preserves custom parent's resume_state & behind-offset
    //    checkpoint is ignored.
    let mut host_cps = Vec::new();
    reg.scan_from(
        "const a = 1\n",
        0,
        &limn::Checkpoint::initial(),
        "hostembed",
        |_| {},
        |off, cp| {
            host_cps.push((off, cp.clone()));
            true
        },
    );
    assert_eq!(host_cps.len(), 1);
    assert_eq!(host_cps[0].0, 12);
    reg.scan_from(
        "const b = 2\n",
        12,
        &host_cps[0].1,
        "hostembed",
        |_| {},
        |_, _| true,
    );
    assert!(SAW_RESUMED_FLAG.load(Ordering::SeqCst));
    assert!(PRESERVED_STATE.load(Ordering::SeqCst));

    // 3. HTTP scan_from matches fresh scan when `###` is inserted at a cached
    //    JSON-body line start.
    let raw = "POST https://example.com\nContent-Type: application/json\n\n{\n  \"ok\": true\n}\n\n\n### Existing\nGET https://example.com/ping\n";
    let off = raw.find("}\n\n").unwrap() + 2;
    let mut cp_at_off = None;
    reg.scan_from(
        raw,
        0,
        &limn::Checkpoint::initial(),
        "http",
        |_| {},
        |o, cp| {
            if o == off {
                cp_at_off = Some(cp.clone());
            }
            true
        },
    );
    let edited = format!(
        "{}### Health\nGET https://example.com/health\n{}",
        &raw[..off],
        &raw[off..]
    );
    let mut inc = Vec::new();
    reg.scan_from(
        &edited[off..],
        off,
        cp_at_off.as_ref().expect("cached cp"),
        "http",
        |t| inc.push(t),
        |_, _| true,
    );
    let fresh: Vec<Token> = reg
        .tokenize(&edited, "http")
        .into_iter()
        .filter(|t| t.start as usize >= off)
        .collect();
    assert_eq!(inc[0].kind, TokenKind::Comment);
    assert_eq!(
        &edited[inc[0].start as usize..inc[0].end as usize],
        "### Health"
    );
    assert_eq!(fresh[0].kind, TokenKind::Comment);

    // 4. ObjC `#import <...>` leaves no leaked stack frame vs `#import "..."`.
    let a = "#import \"Foundation/Foundation.h\"\n@interface Foo\n@end\n";
    let b = "#import <Foundation/Foundation.h>\n@interface Foo\n@end\n";
    let (mut cps_a, mut cps_b) = (Vec::new(), Vec::new());
    reg.scan_from(
        a,
        0,
        &limn::Checkpoint::initial(),
        "objc",
        |_| {},
        |_, c| {
            cps_a.push(c.clone());
            true
        },
    );
    reg.scan_from(
        b,
        0,
        &limn::Checkpoint::initial(),
        "objc",
        |_| {},
        |_, c| {
            cps_b.push(c.clone());
            true
        },
    );
    assert_eq!(cps_a, cps_b);
}

#[test]
fn checkpoint_size_is_16_bytes() {
    assert_eq!(std::mem::size_of::<limn::Checkpoint>(), 16);
}
