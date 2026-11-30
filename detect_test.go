package limn_test

import (
	"strings"
	"testing"

	"github.com/ekesti/limn"
	"github.com/ekesti/limn/lang"
)

func TestDetect(t *testing.T) {
	cases := []struct {
		name string
		src  string
		want string
	}{
		{"go", "package main\nimport \"fmt\"\nfunc main() { fmt.Println(\"hi\") }\n", "go"},
		{"ts", "export interface User { id: string; active: boolean }\nconst x: number = 1;", "ts"},
		{"tsx", "export interface Props { label: string }\nexport const Btn = (p: Props) => <button className=\"b\">{p.label}</button>;", "tsx"},
		{"py", "def __init__(self, x):\n    self.x = x\n    if x is None:\n        return False\n", "py"},
		{"rs", "pub fn main() {\n    let mut v = vec![1, 2];\n    println!(\"{:?}\", v);\n}\n", "rs"},
		{"cpp", "#include <iostream>\n#include <vector>\nint main() { std::cout << 1; }\n", "cpp"},
		{"cs", "using System;\nnamespace App { class Program { static void Main() { Console.WriteLine(1); } } }", "cs"},
		{"java", "import java.util.List;\npublic class Main { public static void main(String[] args) { System.out.println(1); } }", "java"},
		{"kt", "class Foo {\n    companion object { val x = 1 }\n    fun run() {}\n}", "kt"},
		{"swift", "import Foundation\nfunc greet(x: Int?) { guard let y = x else { return } }\n", "swift"},
		{"zig", "const std = @import(\"std\");\npub fn main() void { comptime var x = 1 orelse 2; }\n", "zig"},
		{"dart", "import 'package:flutter/material.dart';\nclass App extends StatelessWidget { Widget build(BuildContext ctx) => Container(); }", "dart"},
		{"php", "<?php\n$x = 1;\necho $x;\n", "php"},
		{"sql", "SELECT id, name FROM users WHERE active = true;", "sql"},
		{"nix", "{ pkgs, ... }: pkgs.stdenv.mkDerivation { pname = \"limn\"; }", "nix"},
		{"json", "{\n  \"name\": \"limn\",\n  \"version\": 1,\n  \"ok\": true\n}", "json"},
		{"yaml", "name: limn\nversion: 1\nitems:\n  - one\n  - two\n", "yaml"},
		{"toml", "[package]\nname = \"limn\"\nversion = \"0.1.0\"\n", "toml"},
		{"html", "<!DOCTYPE html>\n<html><body><div class=\"a\">hi</div></body></html>", "html"},
		{"xml", "<?xml version=\"1.0\"?>\n<svg xmlns=\"http://www.w3.org/2000/svg\"></svg>", "xml"},
		{"vue", "<template><div>{{ count }}</div></template>\n<script setup lang=\"ts\">const count = 1</script>", "vue"},
		{"svelte", "{#if ok}<button on:click={fn}>hi</button>{/if}", "svelte"},
		{"astro", "---\nconst title = 'hi'\n---\n<div client:load>{title}</div>", "astro"},
		{"md", "# Heading\n\n```go\npackage main\n```\n", "md"},
		{"bash", "#!/usr/bin/env bash\nif [ -f foo ]; then\n  echo \"ok\"\nfi\n", "bash"},
		{"docker", "FROM golang:1.24\nWORKDIR /app\nRUN go build ./...\n", "docker"},
		{"make", ".PHONY: test\ntest:\n\tgo test ./...\n", "make"},
		{"diff", "diff --git a/a.go b/a.go\n@@ -1,2 +1,2 @@\n-old\n+new\n", "diff"},
		{"http", "GET /api/v1/items HTTP/1.1\nHost: example.com\n\n{\"ok\":true}", "http"},
		{"plain", "just a plain sentence without code markers.", "plain"},
	}

	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			if got := limn.Detect(tc.src); got != tc.want {
				t.Errorf("Detect() = %q, want %q", got, tc.want)
			}
		})
	}

	// Large input (> 4KB) must still be fast and accurate.
	large := "package main\nfunc f() {}\n" + strings.Repeat("// filler comment\n", 1000)
	if got := limn.Detect(large); got != "go" {
		t.Errorf("Detect(large) = %q, want go", got)
	}
}

func TestDetectIn(t *testing.T) {
	all := lang.All()
	sub := limn.NewRegistry(lang.Go(), lang.JS(), lang.C())

	if got := limn.DetectIn("export interface User { id: string }\nconst x: number = 1;", sub); got != "js" {
		t.Errorf("DetectIn(ts in {go,js,c}) = %q, want js", got)
	}
	if got := limn.DetectIn("#include <iostream>\nint main() { std::cout << 1; }\n", sub); got != "c" {
		t.Errorf("DetectIn(cpp in {go,js,c}) = %q, want c", got)
	}
	if got := limn.DetectIn("package main\nfunc main() {}\n", sub); got != "go" {
		t.Errorf("DetectIn(go in {go,js,c}) = %q, want go", got)
	}
	if got := limn.DetectIn("#!/usr/bin/env python3\ndef foo(x):\n    return x + 1\n", sub); got != "plain" && sub.Lookup(got) == nil {
		t.Errorf("DetectIn(py shebang in {go,js,c}) returned unregistered %q", got)
	}
	if got := limn.DetectIn("just a plain sentence without code markers.", sub); got != "plain" {
		t.Errorf("DetectIn(plain) = %q, want plain", got)
	}
	if got := limn.DetectIn("package main\nfunc main() {}\n", nil); got != "plain" {
		t.Errorf("DetectIn(nil) = %q, want plain", got)
	}
	if got := limn.DetectIn("package main\nfunc main() {}\n", limn.NewRegistry()); got != "plain" {
		t.Errorf("DetectIn(empty) = %q, want plain", got)
	}
	for _, sample := range []string{
		"package main\nfunc main() {}\n",
		"#!/usr/bin/env bash\necho ok\n",
		"just a plain sentence without code markers.",
	} {
		if got, want := limn.DetectIn(sample, all), limn.Detect(sample); got != want {
			t.Errorf("DetectIn(all) = %q, Detect = %q", got, want)
		}
	}
}

func TestDetectZeroAllocs(t *testing.T) {
	reg := lang.All()
	src := "package main\nimport \"fmt\"\nfunc main() { fmt.Println(\"hello world\") }\n"
	if allocs := testing.AllocsPerRun(100, func() {
		if got := limn.Detect(src); got != "go" {
			t.Fatalf("Detect = %q, want go", got)
		}
	}); allocs != 0 {
		t.Errorf("Detect allocs/op = %.1f, want 0", allocs)
	}
	if allocs := testing.AllocsPerRun(100, func() {
		if got := limn.DetectIn(src, reg); got != "go" {
			t.Fatalf("DetectIn = %q, want go", got)
		}
	}); allocs != 0 {
		t.Errorf("DetectIn allocs/op = %.1f, want 0", allocs)
	}
}
