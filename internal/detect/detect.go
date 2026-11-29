package detect

import "strings"

const detectMaxBytes = 4096

func isIdentStart(c byte) bool {
	return (c >= 'a' && c <= 'z') || (c >= 'A' && c <= 'Z') || c == '_' || c >= 0x80
}

func isIdentCont(c byte) bool {
	return (c >= 'a' && c <= 'z') || (c >= 'A' && c <= 'Z') || (c >= '0' && c <= '9') || c == '_' || c >= 0x80
}

func hasPrefixFold(s, prefix string) bool {
	if len(s) < len(prefix) {
		return false
	}
	for i := 0; i < len(prefix); i++ {
		a := s[i]
		b := prefix[i]
		if a >= 'A' && a <= 'Z' {
			a += 'a' - 'A'
		}
		if b >= 'A' && b <= 'Z' {
			b += 'a' - 'A'
		}
		if a != b {
			return false
		}
	}
	return true
}

func startsWithHTTPMethod(s string) bool {
	for _, m := range []string{"GET ", "POST ", "PUT ", "DELETE ", "PATCH ", "HEAD ", "OPTIONS ", "HTTP/"} {
		if strings.HasPrefix(s, m) {
			return true
		}
	}
	return false
}

func isSimpleKey(s string) bool {
	if s == "" {
		return false
	}
	for i := 0; i < len(s); i++ {
		ch := s[i]
		if isIdentCont(ch) || ch == '-' || ch == '.' {
			continue
		}
		return false
	}
	return true
}

// Detect guesses the canonical language name for src using O(1) prefix inspection
// and a single-pass structural/keyword scorer. Returns "plain" if confidence is low.
func Detect(src string) string {
	if len(src) > detectMaxBytes {
		src = src[:detectMaxBytes]
	}
	trimmed := strings.TrimSpace(src)
	if trimmed == "" {
		return "plain"
	}

	// Strong O(1) header/shebang checks.
	if strings.HasPrefix(trimmed, "#!") {
		nl := strings.IndexByte(trimmed, '\n')
		shebang := trimmed
		if nl >= 0 {
			shebang = trimmed[:nl]
		}
		switch {
		case strings.Contains(shebang, "bash"), strings.Contains(shebang, "/sh"), strings.Contains(shebang, "zsh"):
			return "bash"
		case strings.Contains(shebang, "python"):
			return "py"
		case strings.Contains(shebang, "node"), strings.Contains(shebang, "deno"), strings.Contains(shebang, "bun"):
			return "js"
		case strings.Contains(shebang, "ruby"):
			return "rb"
		case strings.Contains(shebang, "lua"):
			return "lua"
		case strings.Contains(shebang, "php"):
			return "php"
		}
	}
	if strings.HasPrefix(trimmed, "<?php") {
		return "php"
	}
	if strings.HasPrefix(trimmed, "<?xml") {
		return "xml"
	}
	if hasPrefixFold(trimmed, "<!doctype html") {
		return "html"
	}
	if startsWithHTTPMethod(trimmed) {
		return "http"
	}
	if strings.HasPrefix(trimmed, "---\n") && strings.Contains(trimmed[4:], "\n---") {
		if strings.Contains(trimmed, "client:") || strings.Contains(trimmed, "set:html") || strings.Contains(trimmed, "<") {
			return "astro"
		}
	}

	var scores [36]int
	const (
		dGo = iota
		dJS
		dTS
		dJSX
		dTSX
		dPy
		dRs
		dC
		dCPP
		dCS
		dJava
		dKt
		dSwift
		dZig
		dDart
		dPHP
		dSQL
		dRb
		dLua
		dNix
		dJSON
		dYAML
		dTOML
		dINI
		dHTML
		dXML
		dCSS
		dSCSS
		dVue
		dSvelte
		dAstro
		dMD
		dBash
		dDocker
		dMake
		dDiff
	)
	names := [36]string{
		dGo: "go", dJS: "js", dTS: "ts", dJSX: "jsx", dTSX: "tsx",
		dPy: "py", dRs: "rs", dC: "c", dCPP: "cpp", dCS: "cs",
		dJava: "java", dKt: "kt", dSwift: "swift", dZig: "zig", dDart: "dart",
		dPHP: "php", dSQL: "sql", dRb: "rb", dLua: "lua", dNix: "nix",
		dJSON: "json", dYAML: "yaml", dTOML: "toml", dINI: "ini",
		dHTML: "html", dXML: "xml", dCSS: "css", dSCSS: "scss",
		dVue: "vue", dSvelte: "svelte", dAstro: "astro", dMD: "md",
		dBash: "bash", dDocker: "docker", dMake: "make", dDiff: "diff",
	}

	if (trimmed[0] == '{' && trimmed[len(trimmed)-1] == '}') ||
		(trimmed[0] == '[' && trimmed[len(trimmed)-1] == ']') {
		scores[dJSON] += 25
	}

	// Single-pass scan combining line prefixes, syntax markers, and identifier tallies.
	n := len(src)
	i := 0
	atLineStart := true
	hasJSXTag := false

	for i < n {
		if atLineStart {
			lineStartPos := i
			for i < n && (src[i] == ' ' || src[i] == '\t') {
				i++
			}
			if i >= n {
				break
			}
			atLineStart = false
			rest := src[i:]
			switch src[i] {
			case '#':
				switch {
				case strings.HasPrefix(rest, "# "), strings.HasPrefix(rest, "## "), strings.HasPrefix(rest, "### "):
					scores[dMD] += 35
				case strings.HasPrefix(rest, "#include "):
					scores[dC] += 80
					scores[dCPP] += 80
				}
			case '`':
				if strings.HasPrefix(rest, "```") {
					scores[dMD] += 50
				}
			case '@':
				switch {
				case strings.HasPrefix(rest, "@import "), strings.HasPrefix(rest, "@media "), strings.HasPrefix(rest, "@layer "):
					scores[dCSS] += 45
					scores[dSCSS] += 45
				case strings.HasPrefix(rest, "@mixin "), strings.HasPrefix(rest, "@include "), strings.HasPrefix(rest, "@use "):
					scores[dSCSS] += 90
				case strings.HasPrefix(rest, "@@ "):
					scores[dDiff] += 150
				}
			case '.':
				if strings.HasPrefix(rest, ".PHONY:") {
					scores[dMake] += 120
				}
			case '+', '-':
				if i == lineStartPos && len(rest) > 1 && rest[1] != src[i] {
					scores[dDiff] += 6
				}
			case '$':
				scores[dSCSS] += 35
			case '[':
				nl := strings.IndexByte(rest, '\n')
				line := rest
				if nl >= 0 {
					line = rest[:nl]
				}
				tl := strings.TrimSpace(line)
				if len(tl) > 2 && tl[len(tl)-1] == ']' && !strings.ContainsAny(tl, ",\"'") {
					scores[dTOML] += 25
					scores[dINI] += 25
				}
			case 'F', 'R', 'E', 'W':
				if strings.HasPrefix(rest, "FROM ") || strings.HasPrefix(rest, "RUN ") ||
					strings.HasPrefix(rest, "ENTRYPOINT ") || strings.HasPrefix(rest, "WORKDIR ") {
					scores[dDocker] += 120
				}
			case 'd':
				if strings.HasPrefix(rest, "diff --git ") {
					scores[dDiff] += 150
				}
			case 'i':
				switch {
				case strings.HasPrefix(rest, "ifneq "), strings.HasPrefix(rest, "ifeq "):
					scores[dMake] += 120
				case strings.HasPrefix(rest, "import java."), strings.HasPrefix(rest, "import javax."):
					scores[dJava] += 200
				case strings.HasPrefix(rest, "import 'package:"):
					scores[dDart] += 150
				}
			case 'p':
				if strings.HasPrefix(rest, "package ") {
					scores[dGo] += 70
					scores[dJava] += 40
					scores[dKt] += 40
				}
			case 'u':
				if strings.HasPrefix(rest, "using System") {
					scores[dCS] += 180
				}
			}

			// Single-line key/value heuristics (YAML, TOML, INI, JSON, Nix).
			nl := strings.IndexByte(rest, '\n')
			line := rest
			if nl >= 0 {
				line = rest[:nl]
			}
			if colon := strings.IndexByte(line, ':'); colon > 0 && isSimpleKey(line[:colon]) {
				if colon+1 == len(line) || line[colon+1] == ' ' {
					scores[dYAML] += 14
				}
			}
			if eq := strings.IndexByte(line, '='); eq > 0 && isSimpleKey(strings.TrimSpace(line[:eq])) {
				if strings.ContainsAny(line, `"'[`) {
					scores[dTOML] += 8
				} else {
					scores[dINI] += 8
				}
			}
			if strings.Contains(line, `":`) {
				scores[dJSON] += 8
			}
			if strings.IndexByte(line, ';') >= 0 && strings.IndexByte(line, '=') >= 0 && strings.IndexByte(line, '{') < 0 {
				scores[dNix] += 8
			}
		}

		ch := src[i]
		if ch == '\n' {
			atLineStart = true
			i++
			continue
		}

		if isIdentStart(ch) {
			start := i
			i++
			for i < n && isIdentCont(src[i]) {
				i++
			}
			w := src[start:i]
			switch w {
			case "func":
				scores[dGo] += 45
				scores[dSwift] += 45
			case "fmt":
				if i < n && src[i] == '.' {
					scores[dGo] += 80
				}
			case "chan", "defer", "fallthrough", "go":
				scores[dGo] += 40
			case "const", "let", "async", "await", "export", "import":
				scores[dJS] += 10
				scores[dTS] += 10
			case "function", "typeof", "undefined":
				scores[dJS] += 25
				scores[dTS] += 20
			case "console":
				if strings.HasPrefix(src[i:], ".log") {
					scores[dJS] += 40
					scores[dTS] += 30
				}
			case "document":
				if i < n && src[i] == '.' {
					scores[dJS] += 25
				}
			case "interface":
				scores[dTS] += 45
				scores[dTSX] += 35
			case "satisfies":
				scores[dTS] += 60
			case "className":
				if i < n && src[i] == '=' {
					scores[dJSX] += 60
					scores[dTSX] += 65
				}
			case "def", "None", "True", "False":
				scores[dPy] += 25
			case "__init__":
				scores[dPy] += 100
			case "elif":
				scores[dPy] += 30
				scores[dBash] += 30
			case "self":
				if i < n && src[i] == '.' {
					scores[dPy] += 35
				}
			case "mut", "pub", "crate", "match":
				scores[dRs] += 30
			case "println":
				if i < n && src[i] == '!' {
					scores[dRs] += 90
				}
			case "impl":
				scores[dRs] += 45
			case "std":
				if strings.HasPrefix(src[i:], "::") {
					scores[dCPP] += 90
				}
			case "iostream", "vector":
				scores[dCPP] += 80
			case "template":
				if i < n && src[i] == '<' {
					scores[dCPP] += 70
				}
			case "nullptr":
				scores[dCPP] += 60
			case "Console":
				if i < n && src[i] == '.' {
					scores[dCS] += 90
				}
			case "System":
				if strings.HasPrefix(src[i:], ".out.") {
					scores[dJava] += 100
				}
			case "main":
				if start >= 19 && src[start-19:start] == "public static void " {
					scores[dJava] += 150
				}
			case "companion":
				if strings.HasPrefix(src[i:], " object") {
					scores[dKt] += 120
				}
			case "fun":
				scores[dKt] += 40
			case "val", "when", "object":
				scores[dKt] += 25
			case "guard":
				if strings.HasPrefix(src[i:], " let ") {
					scores[dSwift] += 120
				}
			case "comptime":
				scores[dZig] += 120
			case "orelse":
				scores[dZig] += 80
			case "BuildContext":
				scores[dDart] += 120
			case "Widget":
				scores[dDart] += 90
			case "SELECT", "select":
				scores[dSQL] += 60
			case "FROM", "WHERE":
				scores[dSQL] += 40
			case "pkgs":
				scores[dNix] += 80
			case "mkDerivation":
				scores[dNix] += 150
			case "nixpkgs":
				scores[dNix] += 90
			case "local":
				scores[dLua] += 35
			case "elseif":
				scores[dLua] += 60
			case "attr_accessor":
				scores[dRb] += 120
			case "end":
				if i < n && src[i] == '\n' {
					scores[dRb] += 25
				}
			case "echo":
				scores[dBash] += 25
			case "then", "fi", "done":
				scores[dBash] += 30
			case "esac":
				scores[dBash] += 80
			case "struct", "enum":
				scores[dRs] += 10
				scores[dGo] += 10
				scores[dZig] += 15
				scores[dSwift] += 10
			case "nil":
				scores[dGo] += 15
				scores[dLua] += 15
				scores[dRb] += 15
				scores[dSwift] += 15
			case "xmlns":
				if i < n && src[i] == '=' {
					scores[dXML] += 70
				}
			}
			continue
		}

		switch ch {
		case ':':
			if i+1 < n && src[i+1] == '=' {
				scores[dGo] += 40
				i += 2
				continue
			}
			if strings.HasPrefix(src[i:], ": string") || strings.HasPrefix(src[i:], ": number") || strings.HasPrefix(src[i:], ": boolean") {
				scores[dTS] += 40
				scores[dTSX] += 30
			}
		case '/':
			if i+1 < n && src[i+1] == '>' {
				hasJSXTag = true
				i += 2
				continue
			}
		case '<':
			rest := src[i:]
			switch {
			case strings.HasPrefix(rest, "<template>"):
				scores[dVue] += 120
			case strings.HasPrefix(rest, "<script setup"):
				scores[dVue] += 150
			case strings.HasPrefix(rest, "<html"):
				scores[dHTML] += 80
			case strings.HasPrefix(rest, "<div"), strings.HasPrefix(rest, "<span"):
				scores[dHTML] += 35
			case strings.HasPrefix(rest, "<svg"):
				scores[dXML] += 70
			}
		case '{':
			rest := src[i:]
			if strings.HasPrefix(rest, "{#if ") || strings.HasPrefix(rest, "{#each ") {
				scores[dSvelte] += 140
			}
		case '@':
			rest := src[i:]
			if strings.HasPrefix(rest, "@import(") {
				scores[dZig] += 120
			} else if strings.HasPrefix(rest, "@State ") {
				scores[dSwift] += 80
			}
		case '&':
			if strings.HasPrefix(src[i:], "&mut ") {
				scores[dRs] += 70
			}
		case 'v':
			if strings.HasPrefix(src[i:], "v-for=") || strings.HasPrefix(src[i:], "v-if=") {
				scores[dVue] += 90
			}
		case 'o':
			if strings.HasPrefix(src[i:], "on:click") {
				scores[dSvelte] += 90
			}
		}
		i++
	}

	if (scores[dJS] > 0 || scores[dTS] > 0) && hasJSXTag {
		if scores[dTS] > scores[dJS] {
			scores[dTSX] += scores[dTS] + 30
		} else {
			scores[dJSX] += scores[dJS] + 30
		}
	}

	bestIdx := -1
	bestScore := 24
	for idx, s := range scores {
		if s > bestScore {
			bestScore = s
			bestIdx = idx
		}
	}
	if bestIdx < 0 {
		return "plain"
	}
	return names[bestIdx]
}
