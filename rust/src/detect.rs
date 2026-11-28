use crate::cursor::{find_byte, find_bytes, is_ident_cont, is_ident_start};

const DETECT_MAX_BYTES: usize = 4096;

#[allow(dead_code)]
#[repr(usize)]
#[derive(Copy, Clone)]
enum Lang {
    Go,
    Js,
    Ts,
    Jsx,
    Tsx,
    Py,
    Rs,
    C,
    Cpp,
    Cs,
    Java,
    Kt,
    Swift,
    Zig,
    Dart,
    Php,
    Sql,
    Rb,
    Lua,
    Nix,
    Json,
    Yaml,
    Toml,
    Ini,
    Html,
    Xml,
    Css,
    Scss,
    Vue,
    Svelte,
    Astro,
    Md,
    Bash,
    Docker,
    Make,
    Diff,
}

const NAMES: [&str; 36] = [
    "go", "js", "ts", "jsx", "tsx", "py", "rs", "c", "cpp", "cs", "java", "kt", "swift", "zig",
    "dart", "php", "sql", "rb", "lua", "nix", "json", "yaml", "toml", "ini", "html", "xml", "css",
    "scss", "vue", "svelte", "astro", "md", "bash", "docker", "make", "diff",
];

/// Guesses the canonical language name for `src` using O(1) prefix inspection
/// and a single-pass structural/keyword scorer. Returns `"plain"` if confidence
/// is low.
#[must_use]
pub fn detect(mut src: &str) -> &'static str {
    if src.len() > DETECT_MAX_BYTES {
        let mut cut = DETECT_MAX_BYTES;
        while cut > 0 && !src.is_char_boundary(cut) {
            cut -= 1;
        }
        src = &src[..cut];
    }
    let trimmed = src.trim();
    if trimmed.is_empty() {
        return "plain";
    }

    // Strong O(1) header/shebang checks.
    if let Some(after_shebang) = trimmed.strip_prefix("#!") {
        let shebang = match after_shebang.find('\n') {
            Some(nl) => &after_shebang[..nl],
            None => after_shebang,
        };
        if shebang.contains("bash") || shebang.contains("/sh") || shebang.contains("zsh") {
            return "bash";
        }
        if shebang.contains("python") {
            return "py";
        }
        if shebang.contains("node") || shebang.contains("deno") || shebang.contains("bun") {
            return "js";
        }
        if shebang.contains("ruby") {
            return "rb";
        }
        if shebang.contains("lua") {
            return "lua";
        }
        if shebang.contains("php") {
            return "php";
        }
    }
    if trimmed.starts_with("<?php") {
        return "php";
    }
    if trimmed.starts_with("<?xml") {
        return "xml";
    }
    if has_prefix_fold(trimmed, "<!doctype html") {
        return "html";
    }
    if starts_with_http_method(trimmed) {
        return "http";
    }
    if let Some(rest) = trimmed.strip_prefix("---\n")
        && rest.contains("\n---")
        && (trimmed.contains("client:") || trimmed.contains("set:html") || trimmed.contains('<'))
    {
        return "astro";
    }

    let mut scores = [0i32; 36];

    let tb = trimmed.as_bytes();
    if (tb[0] == b'{' && tb[tb.len() - 1] == b'}') || (tb[0] == b'[' && tb[tb.len() - 1] == b']') {
        scores[Lang::Json as usize] += 25;
    }

    let bytes = src.as_bytes();
    let n = bytes.len();
    let mut i = 0;
    let mut at_line_start = true;
    let mut has_jsx_tag = false;

    while i < n {
        if at_line_start {
            let line_start_pos = i;
            while i < n && matches!(bytes[i], b' ' | b'\t') {
                i += 1;
            }
            if i >= n {
                break;
            }
            at_line_start = false;
            let rest = &bytes[i..];
            match bytes[i] {
                b'#' => {
                    if rest.starts_with(b"# ")
                        || rest.starts_with(b"## ")
                        || rest.starts_with(b"### ")
                    {
                        scores[Lang::Md as usize] += 35;
                    } else if rest.starts_with(b"#include ") {
                        scores[Lang::C as usize] += 80;
                        scores[Lang::Cpp as usize] += 80;
                    }
                }
                b'`' if rest.starts_with(b"```") => {
                    scores[Lang::Md as usize] += 50;
                }
                b'@' => {
                    if rest.starts_with(b"@import ")
                        || rest.starts_with(b"@media ")
                        || rest.starts_with(b"@layer ")
                    {
                        scores[Lang::Css as usize] += 45;
                        scores[Lang::Scss as usize] += 45;
                    } else if rest.starts_with(b"@mixin ")
                        || rest.starts_with(b"@include ")
                        || rest.starts_with(b"@use ")
                    {
                        scores[Lang::Scss as usize] += 90;
                    } else if rest.starts_with(b"@@ ") {
                        scores[Lang::Diff as usize] += 150;
                    }
                }
                b'.' if rest.starts_with(b".PHONY:") => {
                    scores[Lang::Make as usize] += 120;
                }
                b'+' | b'-' if i == line_start_pos && rest.len() > 1 && rest[1] != bytes[i] => {
                    scores[Lang::Diff as usize] += 6;
                }
                b'$' => {
                    scores[Lang::Scss as usize] += 35;
                }
                b'[' => {
                    let line = match find_byte(rest, b'\n') {
                        Some(nl) => &rest[..nl],
                        None => rest,
                    };
                    let tl = trim_ascii_bytes(line);
                    if tl.len() > 2
                        && tl[tl.len() - 1] == b']'
                        && !tl.iter().any(|&b| matches!(b, b',' | b'"' | b'\''))
                    {
                        scores[Lang::Toml as usize] += 25;
                        scores[Lang::Ini as usize] += 25;
                    }
                }
                b'F' | b'R' | b'E' | b'W' => {
                    if rest.starts_with(b"FROM ")
                        || rest.starts_with(b"RUN ")
                        || rest.starts_with(b"ENTRYPOINT ")
                        || rest.starts_with(b"WORKDIR ")
                    {
                        scores[Lang::Docker as usize] += 120;
                    }
                }
                b'd' if rest.starts_with(b"diff --git ") => {
                    scores[Lang::Diff as usize] += 150;
                }
                b'i' => {
                    if rest.starts_with(b"ifneq ") || rest.starts_with(b"ifeq ") {
                        scores[Lang::Make as usize] += 120;
                    } else if rest.starts_with(b"import java.")
                        || rest.starts_with(b"import javax.")
                    {
                        scores[Lang::Java as usize] += 200;
                    } else if rest.starts_with(b"import 'package:") {
                        scores[Lang::Dart as usize] += 150;
                    }
                }
                b'p' if rest.starts_with(b"package ") => {
                    scores[Lang::Go as usize] += 70;
                    scores[Lang::Java as usize] += 40;
                    scores[Lang::Kt as usize] += 40;
                }
                b'u' if rest.starts_with(b"using System") => {
                    scores[Lang::Cs as usize] += 180;
                }
                _ => {}
            }

            let line = match find_byte(rest, b'\n') {
                Some(nl) => &rest[..nl],
                None => rest,
            };
            if let Some(colon) = find_byte(line, b':')
                && colon > 0
                && is_simple_key(&line[..colon])
                && (colon + 1 == line.len() || line[colon + 1] == b' ')
            {
                scores[Lang::Yaml as usize] += 14;
            }
            if let Some(eq) = find_byte(line, b'=')
                && eq > 0
                && is_simple_key(trim_ascii_bytes(&line[..eq]))
            {
                if line.iter().any(|&b| matches!(b, b'"' | b'\'' | b'[')) {
                    scores[Lang::Toml as usize] += 8;
                } else {
                    scores[Lang::Ini as usize] += 8;
                }
            }
            if find_bytes(line, b"\":").is_some() {
                scores[Lang::Json as usize] += 8;
            }
            if find_byte(line, b';').is_some()
                && find_byte(line, b'=').is_some()
                && find_byte(line, b'{').is_none()
            {
                scores[Lang::Nix as usize] += 8;
            }
        }

        let ch = bytes[i];
        if ch == b'\n' {
            at_line_start = true;
            i += 1;
            continue;
        }

        if is_ident_start(ch) {
            let start = i;
            i += 1;
            while i < n && is_ident_cont(bytes[i]) {
                i += 1;
            }
            let w = &bytes[start..i];
            let rest = &bytes[i..];
            match w {
                b"func" => {
                    scores[Lang::Go as usize] += 45;
                    scores[Lang::Swift as usize] += 45;
                }
                b"fmt" if i < n && bytes[i] == b'.' => {
                    scores[Lang::Go as usize] += 80;
                }
                b"chan" | b"defer" | b"fallthrough" | b"go" => {
                    scores[Lang::Go as usize] += 40;
                }
                b"const" | b"let" | b"async" | b"await" | b"export" | b"import" => {
                    scores[Lang::Js as usize] += 10;
                    scores[Lang::Ts as usize] += 10;
                }
                b"function" | b"typeof" | b"undefined" => {
                    scores[Lang::Js as usize] += 25;
                    scores[Lang::Ts as usize] += 20;
                }
                b"console" if rest.starts_with(b".log") => {
                    scores[Lang::Js as usize] += 40;
                    scores[Lang::Ts as usize] += 30;
                }
                b"document" if i < n && bytes[i] == b'.' => {
                    scores[Lang::Js as usize] += 25;
                }
                b"interface" => {
                    scores[Lang::Ts as usize] += 45;
                    scores[Lang::Tsx as usize] += 35;
                }
                b"satisfies" => {
                    scores[Lang::Ts as usize] += 60;
                }
                b"className" if i < n && bytes[i] == b'=' => {
                    scores[Lang::Jsx as usize] += 60;
                    scores[Lang::Tsx as usize] += 65;
                }
                b"def" | b"None" | b"True" | b"False" => {
                    scores[Lang::Py as usize] += 25;
                }
                b"__init__" => {
                    scores[Lang::Py as usize] += 100;
                }
                b"elif" => {
                    scores[Lang::Py as usize] += 30;
                    scores[Lang::Bash as usize] += 30;
                }
                b"self" if i < n && bytes[i] == b'.' => {
                    scores[Lang::Py as usize] += 35;
                }
                b"mut" | b"pub" | b"crate" | b"match" => {
                    scores[Lang::Rs as usize] += 30;
                }
                b"println" if i < n && bytes[i] == b'!' => {
                    scores[Lang::Rs as usize] += 90;
                }
                b"impl" => {
                    scores[Lang::Rs as usize] += 45;
                }
                b"std" if rest.starts_with(b"::") => {
                    scores[Lang::Cpp as usize] += 90;
                }
                b"iostream" | b"vector" => {
                    scores[Lang::Cpp as usize] += 80;
                }
                b"template" if i < n && bytes[i] == b'<' => {
                    scores[Lang::Cpp as usize] += 70;
                }
                b"nullptr" => {
                    scores[Lang::Cpp as usize] += 60;
                }
                b"Console" if i < n && bytes[i] == b'.' => {
                    scores[Lang::Cs as usize] += 90;
                }
                b"System" if rest.starts_with(b".out.") => {
                    scores[Lang::Java as usize] += 100;
                }
                b"main" if start >= 19 && &bytes[start - 19..start] == b"public static void " => {
                    scores[Lang::Java as usize] += 150;
                }
                b"companion" if rest.starts_with(b" object") => {
                    scores[Lang::Kt as usize] += 120;
                }
                b"fun" => {
                    scores[Lang::Kt as usize] += 40;
                }
                b"val" | b"when" | b"object" => {
                    scores[Lang::Kt as usize] += 25;
                }
                b"guard" if rest.starts_with(b" let ") => {
                    scores[Lang::Swift as usize] += 120;
                }
                b"comptime" => {
                    scores[Lang::Zig as usize] += 120;
                }
                b"orelse" => {
                    scores[Lang::Zig as usize] += 80;
                }
                b"BuildContext" => {
                    scores[Lang::Dart as usize] += 120;
                }
                b"Widget" => {
                    scores[Lang::Dart as usize] += 90;
                }
                b"SELECT" | b"select" => {
                    scores[Lang::Sql as usize] += 60;
                }
                b"FROM" | b"WHERE" => {
                    scores[Lang::Sql as usize] += 40;
                }
                b"pkgs" => {
                    scores[Lang::Nix as usize] += 80;
                }
                b"mkDerivation" => {
                    scores[Lang::Nix as usize] += 150;
                }
                b"nixpkgs" => {
                    scores[Lang::Nix as usize] += 90;
                }
                b"local" => {
                    scores[Lang::Lua as usize] += 35;
                }
                b"elseif" => {
                    scores[Lang::Lua as usize] += 60;
                }
                b"attr_accessor" => {
                    scores[Lang::Rb as usize] += 120;
                }
                b"end" if i < n && bytes[i] == b'\n' => {
                    scores[Lang::Rb as usize] += 25;
                }
                b"echo" => {
                    scores[Lang::Bash as usize] += 25;
                }
                b"then" | b"fi" | b"done" => {
                    scores[Lang::Bash as usize] += 30;
                }
                b"esac" => {
                    scores[Lang::Bash as usize] += 80;
                }
                b"struct" | b"enum" => {
                    scores[Lang::Rs as usize] += 10;
                    scores[Lang::Go as usize] += 10;
                    scores[Lang::Zig as usize] += 15;
                    scores[Lang::Swift as usize] += 10;
                }
                b"nil" => {
                    scores[Lang::Go as usize] += 15;
                    scores[Lang::Lua as usize] += 15;
                    scores[Lang::Rb as usize] += 15;
                    scores[Lang::Swift as usize] += 15;
                }
                b"xmlns" if i < n && bytes[i] == b'=' => {
                    scores[Lang::Xml as usize] += 70;
                }
                _ => {}
            }
            continue;
        }

        let rest = &bytes[i..];
        match ch {
            b':' => {
                if i + 1 < n && bytes[i + 1] == b'=' {
                    scores[Lang::Go as usize] += 40;
                    i += 2;
                    continue;
                }
                if rest.starts_with(b": string")
                    || rest.starts_with(b": number")
                    || rest.starts_with(b": boolean")
                {
                    scores[Lang::Ts as usize] += 40;
                    scores[Lang::Tsx as usize] += 30;
                }
            }
            b'/' => {
                if i + 1 < n && bytes[i + 1] == b'>' {
                    has_jsx_tag = true;
                    i += 2;
                    continue;
                }
            }
            b'<' => {
                if rest.starts_with(b"<template>") {
                    scores[Lang::Vue as usize] += 120;
                } else if rest.starts_with(b"<script setup") {
                    scores[Lang::Vue as usize] += 150;
                } else if rest.starts_with(b"<html") {
                    scores[Lang::Html as usize] += 80;
                } else if rest.starts_with(b"<div") || rest.starts_with(b"<span") {
                    scores[Lang::Html as usize] += 35;
                } else if rest.starts_with(b"<svg") {
                    scores[Lang::Xml as usize] += 70;
                }
            }
            b'{' if rest.starts_with(b"{#if ") || rest.starts_with(b"{#each ") => {
                scores[Lang::Svelte as usize] += 140;
            }
            b'@' => {
                if rest.starts_with(b"@import(") {
                    scores[Lang::Zig as usize] += 120;
                } else if rest.starts_with(b"@State ") {
                    scores[Lang::Swift as usize] += 80;
                }
            }
            b'&' if rest.starts_with(b"&mut ") => {
                scores[Lang::Rs as usize] += 70;
            }
            b'v' if rest.starts_with(b"v-for=") || rest.starts_with(b"v-if=") => {
                scores[Lang::Vue as usize] += 90;
            }
            b'o' if rest.starts_with(b"on:click") => {
                scores[Lang::Svelte as usize] += 90;
            }
            _ => {}
        }
        i += 1;
    }

    if (scores[Lang::Js as usize] > 0 || scores[Lang::Ts as usize] > 0) && has_jsx_tag {
        if scores[Lang::Ts as usize] > scores[Lang::Js as usize] {
            scores[Lang::Tsx as usize] += scores[Lang::Ts as usize] + 30;
        } else {
            scores[Lang::Jsx as usize] += scores[Lang::Js as usize] + 30;
        }
    }

    let mut best_idx = None;
    let mut best_score = 24;
    for (idx, &s) in scores.iter().enumerate() {
        if s > best_score {
            best_score = s;
            best_idx = Some(idx);
        }
    }
    match best_idx {
        Some(idx) => NAMES[idx],
        None => "plain",
    }
}

fn has_prefix_fold(s: &str, prefix: &str) -> bool {
    let sb = s.as_bytes();
    let pb = prefix.as_bytes();
    sb.len() >= pb.len() && sb[..pb.len()].eq_ignore_ascii_case(pb)
}

fn starts_with_http_method(s: &str) -> bool {
    const METHODS: [&str; 8] = [
        "GET ", "POST ", "PUT ", "DELETE ", "PATCH ", "HEAD ", "OPTIONS ", "HTTP/",
    ];
    METHODS.iter().any(|m| s.starts_with(m))
}

const fn is_simple_key(bytes: &[u8]) -> bool {
    if bytes.is_empty() {
        return false;
    }
    let mut i = 0;
    while i < bytes.len() {
        let ch = bytes[i];
        if !(is_ident_cont(ch) || ch == b'-' || ch == b'.') {
            return false;
        }
        i += 1;
    }
    true
}

const fn trim_ascii_bytes(mut bytes: &[u8]) -> &[u8] {
    while let Some((&b, rest)) = bytes.split_first() {
        if b.is_ascii_whitespace() {
            bytes = rest;
        } else {
            break;
        }
    }
    while let Some((&b, rest)) = bytes.split_last() {
        if b.is_ascii_whitespace() {
            bytes = rest;
        } else {
            break;
        }
    }
    bytes
}
