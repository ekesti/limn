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
            let slot = th.tokens[kind.index()];
            assert!(!slot.hex.is_empty() && slot.rgb.is_some());
        }
    }

    assert!(theme::by_name("TOKYO-NIGHT").is_some());
    assert_eq!(
        theme::by_name("undefined-theme").map(|t| t.name),
        Some(theme::UNDEFINED_THEME.name)
    );
}
