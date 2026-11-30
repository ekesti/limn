#![cfg(all(
    feature = "all-langs",
    feature = "themes",
    feature = "render",
    feature = "detect"
))]

use std::collections::HashMap;
use std::path::{Path, PathBuf};

use limn::render::{AnsiOptions, AnsiRenderer, HtmlOptions, HtmlRenderer, HtmlWrapper};
use limn::{detect, lang, render, theme};

#[derive(Debug)]
enum Json {
    Null,
    Bool(bool),
    Num(u64),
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

    fn as_u32(&self) -> u32 {
        match self {
            Self::Num(n) => *n as u32,
            other => panic!("expected number, got {other:?}"),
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
        let start = self.pos;
        while self.pos < self.bytes.len() && self.bytes[self.pos].is_ascii_digit() {
            self.pos += 1;
        }
        let s = core::str::from_utf8(&self.bytes[start..self.pos]).unwrap();
        Json::Num(s.parse().unwrap())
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

fn list_token_fixture_files() -> Vec<PathBuf> {
    let dir = Path::new(env!("CARGO_MANIFEST_DIR"))
        .join("..")
        .join("fixtures")
        .join("tokens");
    let entries =
        std::fs::read_dir(&dir).unwrap_or_else(|e| panic!("read_dir {}: {e}", dir.display()));
    let mut files: Vec<PathBuf> = entries
        .filter_map(|res| {
            let path = res.ok()?.path();
            if path.extension().and_then(|ext| ext.to_str()) == Some("json") {
                Some(path)
            } else {
                None
            }
        })
        .collect();
    files.sort();
    assert!(!files.is_empty(), "no fixture files in {}", dir.display());
    files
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

    let files = list_token_fixture_files();
    assert!(!files.is_empty());
    let mut covered = std::collections::BTreeSet::new();
    let mut total = 0usize;

    for path in files {
        let root = load_json_path(&path);
        for tc in root.as_arr() {
            total += 1;
            let obj = tc.as_obj();
            let name = obj["name"].as_str();
            let lang_name = obj["lang"].as_str();
            let src = obj["src"].as_str();
            let want_toks = obj["tokens"].as_arr();
            if let Some(g) = reg.lookup(lang_name) {
                covered.insert(g.name());
            }

            let got = reg.tokenize(src, lang_name);
            assert_eq!(
                got.len(),
                want_toks.len(),
                "token count mismatch in {name} ({}): got={got:?}",
                path.display()
            );
            for (i, (g, w)) in got.iter().zip(want_toks.iter()).enumerate() {
                let wobj = w.as_obj();
                assert_eq!(
                    (g.start, g.end, g.kind.as_str()),
                    (
                        wobj["start"].as_u32(),
                        wobj["end"].as_u32(),
                        wobj["kind"].as_str()
                    ),
                    "token[{i}] mismatch in {name} ({}, text={:?})",
                    path.display(),
                    g.text(src)
                );
            }
        }
    }

    assert!(total > 0);
    for lang_name in reg.names() {
        assert!(
            covered.contains(lang_name),
            "missing token fixture for language {lang_name}"
        );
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
