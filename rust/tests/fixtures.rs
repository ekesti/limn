#![cfg(all(
    feature = "all-langs",
    feature = "themes",
    feature = "render",
    feature = "detect"
))]

use std::collections::{BTreeSet, HashMap};
use std::path::Path;

use limn::render::{AnsiOptions, AnsiRenderer, HtmlOptions, HtmlRenderer, HtmlWrapper};
use limn::{Token, TokenKind, detect, lang, render, theme};

#[derive(Debug)]
enum Json {
    Null,
    Bool(bool),
    Num,
    Str(String),
    Arr(Vec<Self>),
    Obj(HashMap<String, Self>),
}

impl Json {
    fn as_obj(&self) -> &HashMap<String, Self> {
        match self {
            Self::Obj(m) => m,
            other => panic!("expected object, got {other:?}"),
        }
    }

    fn as_arr(&self) -> &[Self] {
        match self {
            Self::Arr(a) => a,
            other => panic!("expected array, got {other:?}"),
        }
    }

    fn as_str(&self) -> &str {
        match self {
            Self::Str(s) => s,
            other => panic!("expected string, got {other:?}"),
        }
    }

    fn as_bool(&self) -> bool {
        match self {
            Self::Bool(b) => *b,
            other => panic!("expected bool, got {other:?}"),
        }
    }
}

struct JsonParser<'a> {
    bytes: &'a [u8],
    pos: usize,
}

impl<'a> JsonParser<'a> {
    const fn new(src: &'a str) -> Self {
        Self {
            bytes: src.as_bytes(),
            pos: 0,
        }
    }

    const fn skip_ws(&mut self) {
        while self.pos < self.bytes.len() && self.bytes[self.pos].is_ascii_whitespace() {
            self.pos += 1;
        }
    }

    fn parse_value(&mut self) -> Json {
        self.skip_ws();
        let ch = self.bytes[self.pos];
        match ch {
            b'{' => self.parse_obj(),
            b'[' => self.parse_arr(),
            b'"' => Json::Str(self.parse_str()),
            b't' => {
                self.pos += 4;
                Json::Bool(true)
            }
            b'f' => {
                self.pos += 5;
                Json::Bool(false)
            }
            b'n' => {
                self.pos += 4;
                Json::Null
            }
            b'0'..=b'9' => self.parse_num(),
            _ => panic!("unexpected byte {} at {}", ch as char, self.pos),
        }
    }

    fn parse_obj(&mut self) -> Json {
        self.pos += 1;
        let mut map = HashMap::new();
        self.skip_ws();
        if self.bytes[self.pos] == b'}' {
            self.pos += 1;
            return Json::Obj(map);
        }
        loop {
            self.skip_ws();
            let key = self.parse_str();
            self.skip_ws();
            assert_eq!(self.bytes[self.pos], b':');
            self.pos += 1;
            let val = self.parse_value();
            map.insert(key, val);
            self.skip_ws();
            match self.bytes[self.pos] {
                b',' => self.pos += 1,
                b'}' => {
                    self.pos += 1;
                    break;
                }
                other => panic!("expected , or }} in object, got {}", other as char),
            }
        }
        Json::Obj(map)
    }

    fn parse_arr(&mut self) -> Json {
        self.pos += 1;
        let mut arr = Vec::new();
        self.skip_ws();
        if self.bytes[self.pos] == b']' {
            self.pos += 1;
            return Json::Arr(arr);
        }
        loop {
            arr.push(self.parse_value());
            self.skip_ws();
            match self.bytes[self.pos] {
                b',' => self.pos += 1,
                b']' => {
                    self.pos += 1;
                    break;
                }
                other => panic!("expected , or ] in array, got {}", other as char),
            }
        }
        Json::Arr(arr)
    }

    fn parse_str(&mut self) -> String {
        assert_eq!(self.bytes[self.pos], b'"');
        self.pos += 1;
        let mut out = String::new();
        while self.pos < self.bytes.len() {
            let b = self.bytes[self.pos];
            if b == b'"' {
                self.pos += 1;
                return out;
            }
            if b == b'\\' {
                self.pos += 1;
                let esc = self.bytes[self.pos];
                self.pos += 1;
                match esc {
                    b'"' => out.push('"'),
                    b'\\' => out.push('\\'),
                    b'/' => out.push('/'),
                    b'b' => out.push('\x08'),
                    b'f' => out.push('\x0c'),
                    b'n' => out.push('\n'),
                    b'r' => out.push('\r'),
                    b't' => out.push('\t'),
                    b'u' => {
                        let hex =
                            core::str::from_utf8(&self.bytes[self.pos..self.pos + 4]).unwrap();
                        let code = u32::from_str_radix(hex, 16).unwrap();
                        self.pos += 4;
                        let ch = char::from_u32(code).unwrap();
                        out.push(ch);
                    }
                    other => panic!("unsupported JSON escape \\{}", other as char),
                }
                continue;
            }
            let s = core::str::from_utf8(&self.bytes[self.pos..]).unwrap();
            let ch = s.chars().next().unwrap();
            out.push(ch);
            self.pos += ch.len_utf8();
        }
        panic!("unterminated JSON string");
    }

    fn parse_num(&mut self) -> Json {
        while self.pos < self.bytes.len() && self.bytes[self.pos].is_ascii_digit() {
            self.pos += 1;
        }
        Json::Num
    }
}

fn load_json_path(path: &Path) -> Json {
    let raw =
        std::fs::read_to_string(path).unwrap_or_else(|e| panic!("read {}: {e}", path.display()));
    JsonParser::new(&raw).parse_value()
}

fn load_json(rel: &str) -> Json {
    let path = Path::new(env!("CARGO_MANIFEST_DIR")).join("..").join(rel);
    load_json_path(&path)
}

fn strip_case_ext(name: &str) -> &str {
    match name.rfind('.') {
        Some(dot) if dot > 0 => &name[..dot],
        _ => name,
    }
}

fn assert_token_invariants(src: &str, toks: &[Token], label: &str) {
    let mut prev_end = 0u32;
    let mut prev_kind: Option<TokenKind> = None;
    for (i, tok) in toks.iter().enumerate() {
        assert!(
            tok.start == prev_end && tok.end > tok.start,
            "{label}: invalid span at [{i}] ({}..{}, expected start={prev_end})",
            tok.start,
            tok.end
        );
        if let Some(pk) = prev_kind {
            assert_ne!(
                tok.kind,
                pk,
                "{label}: adjacent tokens [{}, {i}] share kind {}",
                i - 1,
                tok.kind.as_str()
            );
        }
        prev_end = tok.end;
        prev_kind = Some(tok.kind);
    }
    assert_eq!(
        prev_end as usize,
        src.len(),
        "{label}: tokens ended at {prev_end}, expected src.len()={}",
        src.len()
    );
}

fn format_snapshot(src: &str, toks: &[Token]) -> String {
    if src.is_empty() {
        return String::new();
    }
    let mut out = String::new();
    let bytes = src.as_bytes();
    let mut pos = 0usize;
    let mut ti = 0usize;

    while pos < bytes.len() {
        let nl = bytes[pos..].iter().position(|&b| b == b'\n');
        let has_nl = nl.is_some();
        let line_end = if let Some(rel) = nl {
            pos + rel
        } else {
            bytes.len()
        };
        let next_pos = if has_nl { line_end + 1 } else { bytes.len() };
        let line_text = &src[pos..line_end];

        if line_text.is_empty() {
            out.push_str("|\n");
        } else {
            out.push_str("| ");
            out.push_str(line_text);
            out.push('\n');
        }

        while ti < toks.len() && (toks[ti].end as usize) <= pos {
            ti += 1;
        }
        for tok in &toks[ti..] {
            if (tok.start as usize) >= next_pos {
                break;
            }
            if tok.kind == TokenKind::Plain {
                continue;
            }
            let seg_start = (tok.start as usize).max(pos);
            let seg_end = (tok.end as usize).min(line_end);
            let covers_nl = has_nl && (tok.end as usize) > line_end;
            let n_carets = src[seg_start..seg_end].chars().count();
            if n_carets == 0 && !covers_nl {
                continue;
            }
            out.push_str("  ");
            for ch in src[pos..seg_start].chars() {
                out.push(if ch == '\t' { '\t' } else { ' ' });
            }
            for _ in 0..n_carets {
                out.push('^');
            }
            if covers_nl {
                out.push('~');
            }
            out.push(' ');
            out.push_str(tok.kind.as_str());
            out.push('\n');
        }
        pos = next_pos;
    }
    out
}

fn opt_str<'a>(obj: &'a HashMap<String, Json>, key: &str) -> &'a str {
    match obj.get(key) {
        Some(v) => v.as_str(),
        None => "",
    }
}

fn opt_bool(obj: &HashMap<String, Json>, key: &str) -> bool {
    match obj.get(key) {
        Some(v) => v.as_bool(),
        None => false,
    }
}

#[test]
fn fixtures_tokens() {
    let reg = lang::all();
    assert!(!reg.names().is_empty());

    let root = Path::new(env!("CARGO_MANIFEST_DIR")).join("..");
    let cases_root = root.join("fixtures").join("testdata");
    let snaps_root = root.join("fixtures").join("snapshots");

    let mut lang_dirs: Vec<String> = std::fs::read_dir(&cases_root)
        .unwrap_or_else(|e| panic!("read_dir {}: {e}", cases_root.display()))
        .filter_map(|res| {
            let entry = res.ok()?;
            if entry.file_type().ok()?.is_dir() {
                Some(entry.file_name().to_string_lossy().into_owned())
            } else {
                None
            }
        })
        .collect();
    lang_dirs.sort();

    let mut covered = BTreeSet::new();
    let mut expected_snaps = BTreeSet::new();
    let mut total = 0usize;

    for lang_name in lang_dirs {
        let g = reg
            .lookup(&lang_name)
            .unwrap_or_else(|| panic!("unknown language directory fixtures/testdata/{lang_name}"));
        covered.insert(g.name());

        let lang_dir = cases_root.join(&lang_name);
        let mut files: Vec<String> = std::fs::read_dir(&lang_dir)
            .unwrap_or_else(|e| panic!("read_dir {}: {e}", lang_dir.display()))
            .filter_map(|res| {
                let entry = res.ok()?;
                let name = entry.file_name().to_string_lossy().into_owned();
                if !name.starts_with('.') && entry.file_type().ok()?.is_file() {
                    Some(name)
                } else {
                    None
                }
            })
            .collect();
        files.sort();

        for file in files {
            let stem = strip_case_ext(&file);
            let snap_rel = format!("{lang_name}/{stem}.snap");
            assert!(
                expected_snaps.insert(snap_rel.clone()),
                "duplicate case stem {lang_name}/{stem}"
            );
            total += 1;

            let case_path = lang_dir.join(&file);
            let snap_path = snaps_root.join(&lang_name).join(format!("{stem}.snap"));
            let src = std::fs::read_to_string(&case_path)
                .unwrap_or_else(|e| panic!("read {}: {e}", case_path.display()));
            let want = std::fs::read_to_string(&snap_path).unwrap_or_else(|e| {
                panic!("read {}: {e} (run `just snap-update`)", snap_path.display())
            });

            let toks = reg.tokenize(&src, &lang_name);
            let label = format!("{lang_name}/{stem}");
            assert_token_invariants(&src, &toks, &label);
            let got = format_snapshot(&src, &toks);
            assert_eq!(
                got,
                want,
                "snapshot mismatch for {label} ({})",
                snap_path.display()
            );
        }
    }

    assert!(total > 0);
    for lang_name in reg.names() {
        assert!(
            covered.contains(lang_name),
            "missing token fixture for language {lang_name}"
        );
    }

    for entry in std::fs::read_dir(&snaps_root)
        .unwrap_or_else(|e| panic!("read_dir {}: {e}", snaps_root.display()))
    {
        let entry = entry.unwrap();
        if !entry.file_type().unwrap().is_dir() {
            continue;
        }
        let lang_name = entry.file_name().to_string_lossy().into_owned();
        for f in std::fs::read_dir(entry.path()).unwrap() {
            let f = f.unwrap();
            let name = f.file_name().to_string_lossy().into_owned();
            if name.ends_with(".snap") {
                let rel = format!("{lang_name}/{name}");
                assert!(
                    expected_snaps.contains(&rel),
                    "orphan snapshot fixtures/snapshots/{rel} (run `just snap-update`)"
                );
            }
        }
    }
}

#[test]
fn fixtures_detect() {
    let cases = load_json("fixtures/detect.json");
    let arr = cases.as_arr();
    assert!(!arr.is_empty());

    for dc in arr {
        let obj = dc.as_obj();
        let name = obj["name"].as_str();
        let src = obj["src"].as_str();
        let want = obj["want"].as_str();
        assert_eq!(detect(src), want, "detect mismatch in {name}");
    }
}

#[test]
fn fixtures_render() {
    let reg = lang::all();
    let cases = load_json("fixtures/render.json");
    let arr = cases.as_arr();
    assert!(!arr.is_empty());

    for rc in arr {
        let obj = rc.as_obj();
        let name = obj["name"].as_str();
        let op = obj["op"].as_str();
        let lang_name = opt_str(obj, "lang");
        let theme_name = opt_str(obj, "theme");
        let src = opt_str(obj, "src");
        let classes = opt_bool(obj, "classes");
        let class_prefix = opt_str(obj, "classPrefix");
        let wrapper_str = opt_str(obj, "wrapper");
        let line_numbers = opt_bool(obj, "lineNumbers");
        let italic_comments = opt_bool(obj, "italicComments");
        let want = obj["want"].as_str();

        let th = if theme_name.is_empty() {
            None
        } else {
            Some(theme::by_name(theme_name).unwrap_or_else(|| panic!("unknown theme {theme_name}")))
        };

        let got = match op {
            "html" => {
                let wrapper = match wrapper_str {
                    "" | "pre" => HtmlWrapper::Pre,
                    "code" => HtmlWrapper::Code,
                    "none" => HtmlWrapper::None,
                    other => panic!("unknown wrapper {other}"),
                };
                let r = HtmlRenderer::new(HtmlOptions {
                    theme: th,
                    classes,
                    class_prefix,
                    wrapper,
                    line_numbers,
                });
                r.highlight(reg, src, lang_name)
            }
            "ansi" => {
                let r = AnsiRenderer::new(AnsiOptions {
                    theme: th,
                    italic_comments,
                });
                r.highlight(reg, src, lang_name)
            }
            "css" => render::css(th.unwrap(), class_prefix),
            "css_vars" => render::css_vars(th.unwrap(), class_prefix),
            other => panic!("unknown render op {other}"),
        };
        assert_eq!(got, want, "render mismatch in {name}");
    }
}

#[test]
fn fixtures_themes_spec() {
    let names = theme::names();
    assert!(!names.is_empty());

    for &name in names {
        let th = theme::by_name(name).unwrap_or_else(|| panic!("missing theme {name}"));
        assert_eq!(th.name, name);
        assert!(matches!(th.scheme.as_str(), "light" | "dark"));
        assert!(!th.bg.hex.is_empty());
        assert!(!th.fg.hex.is_empty());
        assert!(!th.numbers.hex.is_empty());
        assert!(th.bg.rgb.is_some());
        assert!(th.fg.rgb.is_some());
        assert!(th.numbers.rgb.is_some());

        for kind in limn::TokenKind::all_semantic() {
            let slot = th.tokens[kind.index()];
            assert!(!slot.hex.is_empty());
            assert!(slot.rgb.is_some());
        }
    }

    assert!(theme::by_name("TOKYO-NIGHT").is_some());
    assert_eq!(
        theme::by_name("undefined-theme").map(|t| t.name),
        Some(theme::UNDEFINED_THEME.name)
    );
}
