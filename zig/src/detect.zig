const std = @import("std");
const cursor = @import("cursor.zig");

const detect_max_bytes: usize = 4096;

const Lang = enum(usize) {
    go,
    js,
    ts,
    jsx,
    tsx,
    py,
    rs,
    c,
    cpp,
    cs,
    java,
    kt,
    swift,
    zig,
    dart,
    php,
    sql,
    rb,
    lua,
    nix,
    json,
    yaml,
    toml,
    ini,
    html,
    xml,
    css,
    scss,
    vue,
    svelte,
    astro,
    md,
    bash,
    docker,
    make,
    diff,
};

const lang_names: []const [:0]const u8 = @typeInfo(Lang).@"enum".field_names;
const lang_count = lang_names.len;

fn isSimpleKey(bytes: []const u8) bool {
    if (bytes.len == 0) return false;
    for (bytes) |ch| {
        if (!(cursor.isIdentCont(ch) or ch == '-' or ch == '.')) return false;
    }
    return true;
}

fn startsWithHttpMethod(s: []const u8) bool {
    const methods = [_][]const u8{ "GET ", "POST ", "PUT ", "DELETE ", "PATCH ", "HEAD ", "OPTIONS ", "HTTP/" };
    for (methods) |m| {
        if (std.mem.startsWith(u8, s, m)) return true;
    }
    return false;
}

fn containsBytes(hay: []const u8, needle: []const u8) bool {
    return std.mem.indexOf(u8, hay, needle) != null;
}

fn addScore(scores: *[lang_count]i32, lang: Lang, pts: i32) void {
    scores[@backingInt(lang)] += pts;
}

/// Guesses the canonical language name for src using O(1) prefix inspection
/// and a single-pass structural/keyword scorer. Returns "plain" if confidence is low.
pub fn detect(src_in: []const u8) [:0]const u8 {
    var src = src_in;
    if (src.len > detect_max_bytes) {
        var cut = detect_max_bytes;
        while (cut > 0 and (src[cut] & 0xc0) == 0x80) cut -= 1;
        src = src[0..cut];
    }
    const trimmed = std.mem.trim(u8, src, " \t\n\r");
    if (trimmed.len == 0) return "plain";

    if (std.mem.startsWith(u8, trimmed, "#!")) {
        const after = trimmed[2..];
        const shebang = if (std.mem.indexOfScalar(u8, after, '\n')) |nl| after[0..nl] else after;
        if (containsBytes(shebang, "bash") or containsBytes(shebang, "/sh") or containsBytes(shebang, "zsh")) return "bash";
        if (containsBytes(shebang, "python")) return "py";
        if (containsBytes(shebang, "node") or containsBytes(shebang, "deno") or containsBytes(shebang, "bun")) return "js";
        if (containsBytes(shebang, "ruby")) return "rb";
        if (containsBytes(shebang, "lua")) return "lua";
        if (containsBytes(shebang, "php")) return "php";
    }
    if (std.mem.startsWith(u8, trimmed, "<?php")) return "php";
    if (std.mem.startsWith(u8, trimmed, "<?xml")) return "xml";
    if (std.ascii.startsWithIgnoreCase(trimmed, "<!doctype html")) return "html";
    if (startsWithHttpMethod(trimmed)) return "http";
    if (std.mem.startsWith(u8, trimmed, "---\n")) {
        if (containsBytes(trimmed[4..], "\n---") and
            (containsBytes(trimmed, "client:") or containsBytes(trimmed, "set:html") or std.mem.indexOfScalar(u8, trimmed, '<') != null))
        {
            return "astro";
        }
    }

    var scores: [lang_count]i32 = @splat(0);
    if ((trimmed[0] == '{' and trimmed[trimmed.len - 1] == '}') or
        (trimmed[0] == '[' and trimmed[trimmed.len - 1] == ']'))
    {
        addScore(&scores, .json, 25);
    }

    const n = src.len;
    var i: usize = 0;
    var at_line_start = true;
    var has_jsx_tag = false;

    while (i < n) {
        if (at_line_start) {
            const line_start_pos = i;
            while (i < n and (src[i] == ' ' or src[i] == '\t')) i += 1;
            if (i >= n) break;
            at_line_start = false;
            const rest = src[i..];
            const line = if (std.mem.indexOfScalar(u8, rest, '\n')) |nl| rest[0..nl] else rest;

            switch (src[i]) {
                '#' => {
                    if (std.mem.startsWith(u8, rest, "# ") or std.mem.startsWith(u8, rest, "## ") or std.mem.startsWith(u8, rest, "### ")) {
                        addScore(&scores, .md, 35);
                    } else if (std.mem.startsWith(u8, rest, "#include ")) {
                        addScore(&scores, .c, 80);
                        addScore(&scores, .cpp, 80);
                    }
                },
                '`' => {
                    if (std.mem.startsWith(u8, rest, "```")) addScore(&scores, .md, 50);
                },
                '@' => {
                    if (std.mem.startsWith(u8, rest, "@import ") or std.mem.startsWith(u8, rest, "@media ") or std.mem.startsWith(u8, rest, "@layer ")) {
                        addScore(&scores, .css, 45);
                        addScore(&scores, .scss, 45);
                    } else if (std.mem.startsWith(u8, rest, "@mixin ") or std.mem.startsWith(u8, rest, "@include ") or std.mem.startsWith(u8, rest, "@use ")) {
                        addScore(&scores, .scss, 90);
                    } else if (std.mem.startsWith(u8, rest, "@@ ")) {
                        addScore(&scores, .diff, 150);
                    }
                },
                '.' => {
                    if (std.mem.startsWith(u8, rest, ".PHONY:")) addScore(&scores, .make, 120);
                },
                '+', '-' => {
                    if (i == line_start_pos and rest.len > 1 and rest[1] != src[i]) {
                        addScore(&scores, .diff, 6);
                    }
                },
                '$' => addScore(&scores, .scss, 35),
                '[' => {
                    const tl = std.mem.trim(u8, line, " \t\n\r");
                    if (tl.len > 2 and tl[tl.len - 1] == ']' and std.mem.indexOfAny(u8, tl, ",\"'") == null) {
                        addScore(&scores, .toml, 25);
                        addScore(&scores, .ini, 25);
                    }
                },
                'F', 'R', 'E', 'W' => {
                    if (std.mem.startsWith(u8, rest, "FROM ") or std.mem.startsWith(u8, rest, "RUN ") or
                        std.mem.startsWith(u8, rest, "ENTRYPOINT ") or std.mem.startsWith(u8, rest, "WORKDIR "))
                    {
                        addScore(&scores, .docker, 120);
                    }
                },
                'd' => {
                    if (std.mem.startsWith(u8, rest, "diff --git ")) addScore(&scores, .diff, 150);
                },
                'i' => {
                    if (std.mem.startsWith(u8, rest, "ifneq ") or std.mem.startsWith(u8, rest, "ifeq ")) {
                        addScore(&scores, .make, 120);
                    } else if (std.mem.startsWith(u8, rest, "import java.") or std.mem.startsWith(u8, rest, "import javax.")) {
                        addScore(&scores, .java, 200);
                    } else if (std.mem.startsWith(u8, rest, "import 'package:")) {
                        addScore(&scores, .dart, 150);
                    }
                },
                'p' => {
                    if (std.mem.startsWith(u8, rest, "package ")) {
                        addScore(&scores, .go, 70);
                        addScore(&scores, .java, 40);
                        addScore(&scores, .kt, 40);
                    }
                },
                'u' => {
                    if (std.mem.startsWith(u8, rest, "using System")) addScore(&scores, .cs, 180);
                },
                else => {},
            }

            if (std.mem.indexOfScalar(u8, line, ':')) |colon| {
                if (colon > 0 and isSimpleKey(line[0..colon]) and (colon + 1 == line.len or line[colon + 1] == ' ')) {
                    addScore(&scores, .yaml, 14);
                }
            }
            const eq = std.mem.indexOfScalar(u8, line, '=');
            if (eq) |eq_pos| {
                if (eq_pos > 0 and isSimpleKey(std.mem.trim(u8, line[0..eq_pos], " \t\n\r"))) {
                    if (std.mem.indexOfAny(u8, line, "\"'[") != null) {
                        addScore(&scores, .toml, 8);
                    } else {
                        addScore(&scores, .ini, 8);
                    }
                }
            }
            if (containsBytes(line, "\":")) addScore(&scores, .json, 8);
            if (eq != null and std.mem.indexOfScalar(u8, line, ';') != null and std.mem.indexOfScalar(u8, line, '{') == null) {
                addScore(&scores, .nix, 8);
            }
        }

        const ch = src[i];
        if (ch == '\n') {
            at_line_start = true;
            i += 1;
            continue;
        }

        if (cursor.isIdentStart(ch)) {
            const start = i;
            i += 1;
            while (i < n and cursor.isIdentCont(src[i])) i += 1;
            const w = src[start..i];
            const rest = src[i..];

            if (std.mem.eql(u8, w, "func")) {
                addScore(&scores, .go, 45);
                addScore(&scores, .swift, 45);
            } else if (std.mem.eql(u8, w, "fmt") and i < n and src[i] == '.') {
                addScore(&scores, .go, 80);
            } else if (std.mem.eql(u8, w, "chan") or std.mem.eql(u8, w, "defer") or std.mem.eql(u8, w, "fallthrough") or std.mem.eql(u8, w, "go")) {
                addScore(&scores, .go, 40);
            } else if (std.mem.eql(u8, w, "const") or std.mem.eql(u8, w, "let") or std.mem.eql(u8, w, "async") or
                std.mem.eql(u8, w, "await") or std.mem.eql(u8, w, "export") or std.mem.eql(u8, w, "import"))
            {
                addScore(&scores, .js, 10);
                addScore(&scores, .ts, 10);
            } else if (std.mem.eql(u8, w, "function") or std.mem.eql(u8, w, "typeof") or std.mem.eql(u8, w, "undefined")) {
                addScore(&scores, .js, 25);
                addScore(&scores, .ts, 20);
            } else if (std.mem.eql(u8, w, "console") and std.mem.startsWith(u8, rest, ".log")) {
                addScore(&scores, .js, 40);
                addScore(&scores, .ts, 30);
            } else if (std.mem.eql(u8, w, "document") and i < n and src[i] == '.') {
                addScore(&scores, .js, 25);
            } else if (std.mem.eql(u8, w, "interface")) {
                addScore(&scores, .ts, 45);
                addScore(&scores, .tsx, 35);
            } else if (std.mem.eql(u8, w, "satisfies")) {
                addScore(&scores, .ts, 60);
            } else if (std.mem.eql(u8, w, "className") and i < n and src[i] == '=') {
                addScore(&scores, .jsx, 60);
                addScore(&scores, .tsx, 65);
            } else if (std.mem.eql(u8, w, "def") or std.mem.eql(u8, w, "None") or std.mem.eql(u8, w, "True") or std.mem.eql(u8, w, "False")) {
                addScore(&scores, .py, 25);
            } else if (std.mem.eql(u8, w, "__init__")) {
                addScore(&scores, .py, 100);
            } else if (std.mem.eql(u8, w, "elif")) {
                addScore(&scores, .py, 30);
                addScore(&scores, .bash, 30);
            } else if (std.mem.eql(u8, w, "self") and i < n and src[i] == '.') {
                addScore(&scores, .py, 35);
            } else if (std.mem.eql(u8, w, "mut") or std.mem.eql(u8, w, "pub") or std.mem.eql(u8, w, "crate") or std.mem.eql(u8, w, "match")) {
                addScore(&scores, .rs, 30);
            } else if (std.mem.eql(u8, w, "println") and i < n and src[i] == '!') {
                addScore(&scores, .rs, 90);
            } else if (std.mem.eql(u8, w, "impl")) {
                addScore(&scores, .rs, 45);
            } else if (std.mem.eql(u8, w, "std") and std.mem.startsWith(u8, rest, "::")) {
                addScore(&scores, .cpp, 90);
            } else if (std.mem.eql(u8, w, "iostream") or std.mem.eql(u8, w, "vector")) {
                addScore(&scores, .cpp, 80);
            } else if (std.mem.eql(u8, w, "template") and i < n and src[i] == '<') {
                addScore(&scores, .cpp, 70);
            } else if (std.mem.eql(u8, w, "nullptr")) {
                addScore(&scores, .cpp, 60);
            } else if (std.mem.eql(u8, w, "Console") and i < n and src[i] == '.') {
                addScore(&scores, .cs, 90);
            } else if (std.mem.eql(u8, w, "System") and std.mem.startsWith(u8, rest, ".out.")) {
                addScore(&scores, .java, 100);
            } else if (std.mem.eql(u8, w, "main") and start >= 19 and std.mem.eql(u8, src[start - 19 .. start], "public static void ")) {
                addScore(&scores, .java, 150);
            } else if (std.mem.eql(u8, w, "companion") and std.mem.startsWith(u8, rest, " object")) {
                addScore(&scores, .kt, 120);
            } else if (std.mem.eql(u8, w, "fun")) {
                addScore(&scores, .kt, 40);
            } else if (std.mem.eql(u8, w, "val") or std.mem.eql(u8, w, "when") or std.mem.eql(u8, w, "object")) {
                addScore(&scores, .kt, 25);
            } else if (std.mem.eql(u8, w, "guard") and std.mem.startsWith(u8, rest, " let ")) {
                addScore(&scores, .swift, 120);
            } else if (std.mem.eql(u8, w, "comptime")) {
                addScore(&scores, .zig, 120);
            } else if (std.mem.eql(u8, w, "orelse")) {
                addScore(&scores, .zig, 80);
            } else if (std.mem.eql(u8, w, "BuildContext")) {
                addScore(&scores, .dart, 120);
            } else if (std.mem.eql(u8, w, "Widget")) {
                addScore(&scores, .dart, 90);
            } else if (std.mem.eql(u8, w, "SELECT") or std.mem.eql(u8, w, "select")) {
                addScore(&scores, .sql, 60);
            } else if (std.mem.eql(u8, w, "FROM") or std.mem.eql(u8, w, "WHERE")) {
                addScore(&scores, .sql, 40);
            } else if (std.mem.eql(u8, w, "pkgs")) {
                addScore(&scores, .nix, 80);
            } else if (std.mem.eql(u8, w, "mkDerivation")) {
                addScore(&scores, .nix, 150);
            } else if (std.mem.eql(u8, w, "nixpkgs")) {
                addScore(&scores, .nix, 90);
            } else if (std.mem.eql(u8, w, "local")) {
                addScore(&scores, .lua, 35);
            } else if (std.mem.eql(u8, w, "elseif")) {
                addScore(&scores, .lua, 60);
            } else if (std.mem.eql(u8, w, "attr_accessor")) {
                addScore(&scores, .rb, 120);
            } else if (std.mem.eql(u8, w, "end") and i < n and src[i] == '\n') {
                addScore(&scores, .rb, 25);
            } else if (std.mem.eql(u8, w, "echo")) {
                addScore(&scores, .bash, 25);
            } else if (std.mem.eql(u8, w, "then") or std.mem.eql(u8, w, "fi") or std.mem.eql(u8, w, "done")) {
                addScore(&scores, .bash, 30);
            } else if (std.mem.eql(u8, w, "esac")) {
                addScore(&scores, .bash, 80);
            } else if (std.mem.eql(u8, w, "struct") or std.mem.eql(u8, w, "enum")) {
                addScore(&scores, .rs, 10);
                addScore(&scores, .go, 10);
                addScore(&scores, .zig, 15);
                addScore(&scores, .swift, 10);
            } else if (std.mem.eql(u8, w, "nil")) {
                addScore(&scores, .go, 15);
                addScore(&scores, .lua, 15);
                addScore(&scores, .rb, 15);
                addScore(&scores, .swift, 15);
            } else if (std.mem.eql(u8, w, "xmlns") and i < n and src[i] == '=') {
                addScore(&scores, .xml, 70);
            } else if (std.mem.eql(u8, w, "v") and (std.mem.startsWith(u8, rest, "-for=") or std.mem.startsWith(u8, rest, "-if="))) {
                addScore(&scores, .vue, 90);
            } else if (std.mem.eql(u8, w, "on") and std.mem.startsWith(u8, rest, ":click")) {
                addScore(&scores, .svelte, 90);
            }
            continue;
        }

        const rest = src[i..];
        switch (ch) {
            ':' => {
                if (i + 1 < n and src[i + 1] == '=') {
                    addScore(&scores, .go, 40);
                    i += 2;
                    continue;
                }
                if (std.mem.startsWith(u8, rest, ": string") or std.mem.startsWith(u8, rest, ": number") or std.mem.startsWith(u8, rest, ": boolean")) {
                    addScore(&scores, .ts, 40);
                    addScore(&scores, .tsx, 30);
                }
            },
            '/' => {
                if (i + 1 < n and src[i + 1] == '>') {
                    has_jsx_tag = true;
                    i += 2;
                    continue;
                }
            },
            '<' => {
                if (std.mem.startsWith(u8, rest, "<template>")) {
                    addScore(&scores, .vue, 120);
                } else if (std.mem.startsWith(u8, rest, "<script setup")) {
                    addScore(&scores, .vue, 150);
                } else if (std.mem.startsWith(u8, rest, "<html")) {
                    addScore(&scores, .html, 80);
                } else if (std.mem.startsWith(u8, rest, "<div") or std.mem.startsWith(u8, rest, "<span")) {
                    addScore(&scores, .html, 35);
                } else if (std.mem.startsWith(u8, rest, "<svg")) {
                    addScore(&scores, .xml, 70);
                }
            },
            '{' => {
                if (std.mem.startsWith(u8, rest, "{#if ") or std.mem.startsWith(u8, rest, "{#each ")) {
                    addScore(&scores, .svelte, 140);
                }
            },
            '@' => {
                if (std.mem.startsWith(u8, rest, "@import(")) {
                    addScore(&scores, .zig, 120);
                } else if (std.mem.startsWith(u8, rest, "@State ")) {
                    addScore(&scores, .swift, 80);
                }
            },
            '&' => {
                if (std.mem.startsWith(u8, rest, "&mut ")) addScore(&scores, .rs, 70);
            },
            else => {},
        }
        i += 1;
    }

    if ((scores[@backingInt(Lang.js)] > 0 or scores[@backingInt(Lang.ts)] > 0) and has_jsx_tag) {
        if (scores[@backingInt(Lang.ts)] > scores[@backingInt(Lang.js)]) {
            scores[@backingInt(Lang.tsx)] += scores[@backingInt(Lang.ts)] + 30;
        } else {
            scores[@backingInt(Lang.jsx)] += scores[@backingInt(Lang.js)] + 30;
        }
    }

    var best_idx: ?usize = null;
    var best_score: i32 = 24;
    for (scores, 0..) |s, idx| {
        if (s > best_score) {
            best_score = s;
            best_idx = idx;
        }
    }
    return if (best_idx) |idx| lang_names[idx] else "plain";
}
