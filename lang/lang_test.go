package lang_test

import (
	"strings"
	"testing"

	"github.com/ekesti/limn"
	"github.com/ekesti/limn/lang"
)

var languageSamples = map[string]string{
	"astro":   "---\nconst name: string = 'limn'\n---\n<Layout client:load>{name}</Layout>\n",
	"bash":    "#!/usr/bin/env bash\n# TODO check\nNAME=\"world\"\nif [ -n \"$NAME\" ]; then\n  echo \"hi ${NAME} $(pwd)\" --flag\nfi\n",
	"c":       "#include <stdio.h>\n/* comment */\nint main(void) { printf(\"hi\\n\"); return 0; }\n",
	"cpp":     "#include <vector>\nconst char* s = R\"raw(hello)raw\";\nstd::vector<int> v{1, 2};\n",
	"cs":      "#region Test\nusing System;\nclass App { static void Main() => Console.WriteLine(\"ok\"); }\n",
	"css":     "/* styles */\n@media (min-width: 600px) { .btn#ok { color: #ff00aa; width: 10px !important; } }\n",
	"dart":    "@override\nWidget build(BuildContext ctx) { /* /* nested */ */ var s = 'a=$x ${1 + 2}'; return Text(s); }\n",
	"diff":    "diff --git a/x.go b/x.go\n--- a/x.go\n+++ b/x.go\n@@ -1,2 +1,2 @@\n-old\n+new\n",
	"docker":  "FROM golang:1.24 AS build\nWORKDIR /src\nRUN echo \"hi\" && go build ./...\n",
	"go":      "package main\n// TODO: check\nfunc add(a, b int) int { s := `raw\\n`; return a + b + len(s) }\n",
	"graphql": "# query\nquery GetUser($id: ID!) { user(id: $id) { ...Fields name } }\n",
	"html":    "<!DOCTYPE html>\n<html><!-- TODO --><style>.a{color:#fff}</style><script>const x = 1</script></html>\n",
	"http":    "POST /api/items HTTP/1.1\nContent-Type: application/json\n\n{\"ok\": true, \"n\": 1}",
	"ini":     "; config\n[server]\nhost = localhost\nport = 8080\nenabled = true\n",
	"java":    "@Override\npublic class Main { String s = \"\"\"\nhello\n\"\"\"; int n = 42; }\n",
	"js":      "const re = /abc\\d+/gi; const x = a / b / c; const s = `hi ${1 + 2}`;\n",
	"json":    "{\n  // jsonc\n  \"name\": \"limn\\n\",\n  \"count\": 42,\n  \"ok\": true\n}\n",
	"jsx":     "const el = <Button onClick={() => fn(1)} label=\"go\">{items.length}</Button>;\n",
	"kt":      "/* /* nested */ */\n@JvmStatic fun hi(n: Int): String = \"val=${n + 1}\"\n",
	"lua":     "--[[ multi ]]\nlocal s = [=[raw]=]\nfunction add(a, b) return a + b end\n",
	"make":    ".PHONY: test\ntest:\n\t@echo $(VAR) && go test ./...\n",
	"md":      "# Title\n> quote\n**bold** *em* `code` [link](https://example.com)\n```go\npackage main\n```\n",
	"nix":     "{ pkgs ? import <nixpkgs> {} }:\npkgs.mkDerivation { pname = \"limn\"; src = ./.; body = ''${pkgs.hello}''; }\n",
	"php":     "<?php\n$name = \"limn\";\necho \"hello {$name}\\n\";\n",
	"plain":   "just plain text\nwith multiple lines\n",
	"py":      "@dec\ndef greet(name: str) -> str:\n    return f\"hi {name.upper()} {{ok}}\"\n",
	"regex":   "^(?:foo|[a-z0-9_]+)\\d{1,3}$",
	"rb":      "=begin\ndoc\n=end\ndef empty?; \"#{@x}\"; :ok; end\n",
	"rs":      "#[derive(Debug)]\nfn f<'a>(s: &'a str) -> usize { /* /* nest */ */ let r = r#\"raw\"#; println!(\"{}\", r); 0..10; 1 }\n",
	"scss":    "// sass\n$fg: #112233;\n.card { color: $fg; &:hover { padding: 8px; } }\n",
	"sql":     "-- query\nSELECT id, name FROM users WHERE active = TRUE AND age >= 18;\n",
	"svelte":  "<script lang=\"ts\">let n: number = 1</script>\n{#if n > 0}<button on:click={inc}>{n}</button>{/if}\n",
	"swift":   "@MainActor struct User { let s = \"hi \\(1 + 2)\"; func run() {} }\n",
	"toml":    "# manifest\n[package]\nname = \"limn\"\nport = 8080\nenabled = true\n",
	"ts":      "interface User { readonly id: string }\nconst u: User = { id: `u-${1}` };\n",
	"tsx":     "interface P { n: number }\nconst View = ({ n }: P) => <Panel count={n + 1} />;\n",
	"vue":     "<template><div v-if=\"ok\" @click=\"fn\">{{ msg }}</div></template>\n<script setup lang=\"ts\">const msg: string = 'hi'</script>\n<style lang=\"scss\">$c: #fff; .a { color: $c; }</style>\n",
	"xml":     "<?xml version=\"1.0\"?>\n<root attr=\"1\"><![CDATA[raw]]>&amp;</root>\n",
	"yaml":    "---\nname: limn # TODO\nitems:\n  - true\n  - 42\n",
	"zig":     "const std = @import(\"std\");\npub fn main() void { const s = \\\\multiline\n; _ = s; }\n",
}

func assertValidPartition(t *testing.T, langName, src string, toks []limn.Token) {
	t.Helper()
	if len(src) == 0 {
		if len(toks) != 0 {
			t.Fatalf("%s: expected 0 tokens for empty input, got %d", langName, len(toks))
		}
		return
	}
	var prevEnd uint32
	for i, tok := range toks {
		if tok.Start >= tok.End {
			t.Fatalf("%s: invalid empty/reversed token[%d]=%+v", langName, i, tok)
		}
		if tok.Start != prevEnd {
			t.Fatalf("%s: gap/overlap at token[%d]: prevEnd=%d start=%d", langName, i, prevEnd, tok.Start)
		}
		if int(tok.End) > len(src) {
			t.Fatalf("%s: token[%d].End=%d > len(src)=%d", langName, i, tok.End, len(src))
		}
		if i > 0 && toks[i-1].Kind == tok.Kind {
			t.Fatalf("%s: uncoalesced adjacent same-kind tokens at %d: %+v, %+v", langName, i, toks[i-1], tok)
		}
		prevEnd = tok.End
	}
	if int(prevEnd) != len(src) {
		t.Fatalf("%s: incomplete coverage: lastEnd=%d, len(src)=%d", langName, prevEnd, len(src))
	}
}

func TestAllLanguagesCoverageAndInvariants(t *testing.T) {
	reg := lang.All()
	names := reg.Names()
	if len(names) != 40 {
		t.Fatalf("len(Names()) = %d, want 40: %v", len(names), names)
	}

	adversarial := []string{
		"",
		"x",
		"\"unclosed string",
		"'unclosed",
		"`unclosed ${nested",
		"/* unclosed /* nested",
		"'''unclosed",
		`r#"unclosed`,
		"// 中文注释\nconst x = \"你好世界\" + 1\n",
		"\xff\xfe\xfd\x80\x81",
		strings.Repeat("${", 40) + "1" + strings.Repeat("}", 40),
	}

	for _, name := range names {
		sample, ok := languageSamples[name]
		if !ok {
			t.Fatalf("missing test sample for language %q", name)
		}
		toks := reg.Tokenize(sample, name)
		assertValidPartition(t, name, sample, toks)

		if name != "plain" {
			hasSemantic := false
			for _, tok := range toks {
				if tok.Kind != limn.Plain {
					hasSemantic = true
					break
				}
			}
			if !hasSemantic {
				t.Errorf("%s: expected at least one non-Plain token", name)
			}
		}

		for _, adv := range adversarial {
			advToks := reg.Tokenize(adv, name)
			assertValidPartition(t, name, adv, advToks)
		}
	}

	// Verify common aliases resolve.
	for alias, canon := range map[string]string{
		"golang": "go", "javascript": "js", "typescript": "ts", "python": "py",
		"rust": "rs", "yml": "yaml", "markdown": "md", "sh": "bash",
		"dockerfile": "docker", "makefile": "make", "patch": "diff", "txt": "plain",
	} {
		g := reg.Lookup(alias)
		if g == nil || g.Name != canon {
			t.Errorf("Lookup(%q) = %v, want %q", alias, g, canon)
		}
	}
}

func TestCodeEdgeCases(t *testing.T) {
	reg := lang.All()

	// 1. JS regex vs division.
	jsSrc := `const x = a / b / c; return /re\d+/gi;`
	jsKinds := map[string]limn.TokenKind{}
	for _, tok := range reg.Tokenize(jsSrc, "js") {
		if tok.Kind != limn.Plain {
			jsKinds[tok.Text(jsSrc)] = tok.Kind
		}
	}
	if jsKinds["/"] != limn.Operator {
		t.Errorf("JS division '/' = %v, want Operator", jsKinds["/"])
	}
	if jsKinds["/re"] != limn.String || jsKinds[`\d`] != limn.Escape || jsKinds["/gi"] != limn.String {
		t.Errorf("JS regex tokens unexpected: %+v", jsKinds)
	}

	// 2. Rust lifetime vs char vs raw string vs range.
	rsSrc := `fn f<'a>(s: &'a str) { for i in 0..10 { let c = 'x'; let r = r#"hi"#; } }`
	rsKinds := map[string]limn.TokenKind{}
	for _, tok := range reg.Tokenize(rsSrc, "rs") {
		if tok.Kind != limn.Plain {
			rsKinds[tok.Text(rsSrc)] = tok.Kind
		}
	}
	if rsKinds["'a"] != limn.Type {
		t.Errorf("Rust lifetime 'a = %v, want Type", rsKinds["'a"])
	}
	if rsKinds["'x'"] != limn.String {
		t.Errorf("Rust char 'x' = %v, want String", rsKinds["'x'"])
	}
	if rsKinds[`r#"hi"#`] != limn.String {
		t.Errorf("Rust raw string = %v, want String", rsKinds[`r#"hi"#`])
	}
	if rsKinds["0"] != limn.Number || rsKinds["10"] != limn.Number || rsKinds[".."] != limn.Punctuation {
		t.Errorf("Rust range 0..10 unexpected: 0=%v ..=%v 10=%v", rsKinds["0"], rsKinds[".."], rsKinds["10"])
	}

	// 3. Dot member access avoids keyword mis-highlighting.
	dotSrc := `obj.type = req.delete()`
	dotKinds := map[string]limn.TokenKind{}
	for _, tok := range reg.Tokenize(dotSrc, "js") {
		if tok.Kind != limn.Plain {
			dotKinds[tok.Text(dotSrc)] = tok.Kind
		}
	}
	if dotKinds["type"] != limn.Property {
		t.Errorf("obj.type -> %v, want Property", dotKinds["type"])
	}
	if dotKinds["delete"] != limn.Func {
		t.Errorf("req.delete() -> %v, want Func", dotKinds["delete"])
	}

	// 4. UTF-8 byte offsets with multibyte characters.
	utf8Src := "// 你好\nconst x = 1"
	utf8Toks := reg.Tokenize(utf8Src, "js")
	for _, tok := range utf8Toks {
		if tok.Text(utf8Src) == "const" {
			if tok.Start != 10 || tok.End != 15 {
				t.Errorf("const span = [%d,%d), want [10,15)", tok.Start, tok.End)
			}
		}
	}

	// 5. TODO markers in comments.
	todoSrc := "// TODO: fix BUG here\n"
	var sawTodo bool
	for _, tok := range reg.Tokenize(todoSrc, "go") {
		if tok.Text(todoSrc) == "TODO" && tok.Kind == limn.Error {
			sawTodo = true
		}
	}
	if !sawTodo {
		t.Errorf("expected TODO inside comment to be highlighted as Error")
	}

	// 6. JS/TS arrow functions, optional chaining calls, and object/interface property keys.
	assertToken := func(langName, src, text string, want limn.TokenKind) {
		t.Helper()
		for _, tok := range reg.Tokenize(src, langName) {
			if tok.Text(src) == text {
				if tok.Kind != want {
					t.Errorf("%s %q -> %q got %v, want %v", langName, src, text, tok.Kind, want)
				}
				return
			}
		}
		t.Errorf("%s %q: token %q not found", langName, src, text)
	}

	arrowSrc := `const format = (x) => obj.return + obj.default;`
	assertToken("js", arrowSrc, "format", limn.Func)
	assertToken("js", arrowSrc, "=>", limn.Keyword)
	assertToken("js", arrowSrc, "return", limn.Property)
	assertToken("js", arrowSrc, "default", limn.Property)

	objToks := reg.Tokenize(`const cfg = { a: 1, default: 2, method() {}, default() {} };`, "js")
	var gotCfg []string
	for _, tok := range objToks {
		t2 := tok.Text(`const cfg = { a: 1, default: 2, method() {}, default() {} };`)
		if t2 == "a" || t2 == "default" || t2 == "method" {
			gotCfg = append(gotCfg, t2+":"+tok.Kind.String())
		}
	}
	wantCfg := "a:prop default:prop method:func default:func"
	if strings.Join(gotCfg, " ") != wantCfg {
		t.Errorf("JS object keys/methods = %q, want %q", strings.Join(gotCfg, " "), wantCfg)
	}

	fnForms := `const f1 = async (a, b) => a; const f2 = x => x; const f3 = function() {}; const n = (a + b) * 2; fn?.();`
	assertToken("js", fnForms, "f1", limn.Func)
	assertToken("js", fnForms, "f2", limn.Func)
	assertToken("js", fnForms, "f3", limn.Func)
	assertToken("js", fnForms, " n ", limn.Plain)
	assertToken("js", fnForms, "fn", limn.Func)

	tsSrc := `const id = <T>(x: T): T => x; interface C { default?: boolean; }`
	assertToken("ts", tsSrc, "id", limn.Func)
	assertToken("ts", tsSrc, "default", limn.Property)

	assertToken("js", `switch (x) { case 1: break; default: break; }`, "default", limn.Keyword)

	ternarySrc := `function f(a: number, b: string) { return cond ? a : b; }`
	assertToken("ts", ternarySrc, "a", limn.Plain)
	assertToken("ts", ternarySrc, " b", limn.Plain)

	// Nested template literals and false-positive arrow guards.
	nestedTpl := "const s = `a ${`b ${1 + 2}`} c`;"
	assertToken("js", nestedTpl, "1", limn.Number)
	assertToken("js", nestedTpl, "2", limn.Number)

	guardSrc := `const s = (a = "=>"); const u = (a /* => */);`
	assertToken("js", guardSrc, " s ", limn.Plain)
	assertToken("js", guardSrc, " u ", limn.Plain)

	// Object literal inside switch case keeps object keys as Property while switch default stays Keyword.
	swSrc := `switch (x) { case 1: return { a: 1, default: 2 }; default: break; }`
	var swDefaults []limn.TokenKind
	for _, tok := range reg.Tokenize(swSrc, "js") {
		if tok.Text(swSrc) == "default" {
			swDefaults = append(swDefaults, tok.Kind)
		}
	}
	if len(swDefaults) != 2 || swDefaults[0] != limn.Property || swDefaults[1] != limn.Keyword {
		t.Errorf("switch + object defaults = %v, want [Property Keyword]", swDefaults)
	}
}

func FuzzAllLanguages(f *testing.F) {
	reg := lang.All()
	names := reg.Names()
	for _, s := range languageSamples {
		f.Add(uint8(0), s)
	}
	f.Add(uint8(5), "const x = `a ${b + 1}`; /* /* nested */")
	f.Fuzz(func(t *testing.T, langIdx uint8, src string) {
		name := names[int(langIdx)%len(names)]
		toks := reg.Tokenize(src, name)
		assertValidPartition(t, name, src, toks)
	})
}

func benchLanguage(b *testing.B, name, sample string) {
	reg := lang.All()
	g := reg.Lookup(name)
	src := strings.Repeat(sample, 40)
	buf := make([]limn.Token, 0, len(src)/4)

	b.Run("TokenizeAppend_"+name, func(b *testing.B) {
		b.SetBytes(int64(len(src)))
		b.ReportAllocs()
		for b.Loop() {
			buf = limn.TokenizeAppend(buf[:0], src, g, reg)
		}
	})

	b.Run("EachToken_"+name, func(b *testing.B) {
		b.SetBytes(int64(len(src)))
		b.ReportAllocs()
		var n int
		fn := func(tok limn.Token) { n += tok.Len() }
		for b.Loop() {
			n = 0
			limn.EachToken(src, g, reg, fn)
		}
		_ = n
	})
}

func BenchmarkLanguages(b *testing.B) {
	for _, name := range []string{"go", "ts", "py", "rs", "sql", "json", "html", "md"} {
		benchLanguage(b, name, languageSamples[name])
	}
}
