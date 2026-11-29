package lang

import (
	"strings"

	"github.com/ekesti/limn"
	"github.com/ekesti/limn/cursor"
)

var (
	cGram, cppGram, csGram, glslGram onceGrammar
	rsGram, zigGram, phpGram         onceGrammar
)

func cPreprocessorHook(self func() *limn.Grammar) customHook {
	return customHook{
		leadBytes: "#",
		scan: func(src string, pos int, lineStart bool, e *limn.Emitter) int {
			if !lineStart {
				return 0
			}
			return scanCPreprocessor(src, pos, self(), e)
		},
	}
}

// C returns the C grammar.
func C() *limn.Grammar {
	return cGram.get(func() *limn.Grammar {
		return buildCodeGrammar(specC, cPreprocessorHook(C))
	})
}

// CPP returns the C++ grammar.
func CPP() *limn.Grammar {
	return cppGram.get(func() *limn.Grammar {
		return buildCodeGrammar(specCpp,
			cPreprocessorHook(CPP),
			customHook{leadBytes: "R", scan: tryCPPRawString},
		)
	})
}

// CS returns the C# grammar.
func CS() *limn.Grammar {
	return csGram.get(func() *limn.Grammar {
		return buildCodeGrammar(specCs, cPreprocessorHook(CS))
	})
}

// GLSL returns the GLSL shader grammar.
func GLSL() *limn.Grammar {
	return glslGram.get(func() *limn.Grammar {
		return buildCodeGrammar(specGlsl, cPreprocessorHook(GLSL))
	})
}

// RS returns the Rust grammar.
func RS() *limn.Grammar {
	return rsGram.get(func() *limn.Grammar {
		return buildCodeGrammar(specRs,
			customHook{leadBytes: "#", scan: tryRustCustom},
			customHook{leadBytes: "rbc", scan: tryRustString},
			customHook{leadBytes: "'", scan: scanRustLifetimeOrChar},
		)
	})
}

// Zig returns the Zig grammar.
func Zig() *limn.Grammar {
	return zigGram.get(func() *limn.Grammar {
		return buildCodeGrammar(specZig, customHook{leadBytes: "\\@", scan: tryZigCustom})
	})
}

// PHP returns the PHP grammar.
func PHP() *limn.Grammar {
	return phpGram.get(func() *limn.Grammar {
		return buildCodeGrammar(specPhp, customHook{leadBytes: "<?", scan: tryPHPTag})
	})
}

func scanCPreprocessor(src string, pos int, self *limn.Grammar, e *limn.Emitter) int {
	end := pos + 1
	if nl := strings.IndexByte(src[end:], '\n'); nl >= 0 {
		end += nl
	} else {
		end = len(src)
	}
	for end < len(src) && end > pos && src[end-1] == '\\' {
		nextNL := strings.IndexByte(src[end+1:], '\n')
		if nextNL < 0 {
			end = len(src)
			break
		}
		end = end + 1 + nextNL
	}

	cur := pos + 1
	for cur < end && (src[cur] == ' ' || src[cur] == '\t') {
		cur++
	}
	kwStart := cur
	for cur < end && cursor.IsIdentCont(src[cur]) {
		cur++
	}
	if cur > kwStart {
		e.Emit(pos, cur, limn.Keyword)
		if src[kwStart:cur] == "include" {
			rest := cur
			for rest < end && (src[rest] == ' ' || src[rest] == '\t') {
				rest++
			}
			if rest < end && src[rest] == '<' {
				if closeIdx := strings.IndexByte(src[rest:end], '>'); closeIdx >= 0 {
					e.Emit(rest, rest+closeIdx+1, limn.String)
					return end
				}
			}
		}
	} else {
		e.Emit(pos, pos+1, limn.Keyword)
	}
	if cur < end {
		e.Embed(src, cur, end, self, limn.Plain)
	}
	return end
}

func tryCPPRawString(src string, pos int, _ bool, e *limn.Emitter) int {
	if src[pos] != 'R' || pos+1 >= len(src) || src[pos+1] != '"' {
		return 0
	}
	paren := strings.IndexByte(src[pos+2:], '(')
	if paren < 0 || paren > 16 {
		return 0
	}
	delim := src[pos+2 : pos+2+paren]
	if strings.ContainsAny(delim, " \t\n\r\\)") {
		return 0
	}
	var closeBuf [18]byte
	closeBuf[0] = ')'
	copy(closeBuf[1:], delim)
	closeBuf[1+paren] = '"'
	closeSeq := string(closeBuf[:paren+2])
	bodyStart := pos + 2 + paren + 1
	if idx := strings.Index(src[bodyStart:], closeSeq); idx >= 0 {
		end := bodyStart + idx + len(closeSeq)
		e.Emit(pos, end, limn.String)
		return end
	}
	e.Emit(pos, len(src), limn.String)
	return len(src)
}

func tryRustString(src string, pos int, _ bool, e *limn.Emitter) int {
	n := len(src)
	p := pos
	switch src[p] {
	case 'b', 'c':
		p++
		if p < n && src[p] == 'r' {
			p++
		}
	case 'r':
		p++
	}
	if p >= n {
		return 0
	}
	// Normal b"..." or c"..."
	if src[pos] != 'r' && (p == pos+1) && src[p] == '"' {
		return scanStringDelim(src, pos, p+1, `"`, true, false, true, e)
	}
	// Raw r"...", br"...", cr"..."
	if src[p] == '"' {
		return scanStringDelim(src, pos, p+1, `"`, true, true, false, e)
	}
	// Raw hashed r#"..."#, br#"..."#, cr#"..."#
	if src[p] == '#' {
		hashes := 0
		for p < n && src[p] == '#' {
			hashes++
			p++
		}
		if p < n && src[p] == '"' {
			i := p + 1
			for i < n {
				if idx := strings.IndexByte(src[i:], '"'); idx >= 0 {
					qPos := i + idx + 1
					if qPos+hashes <= n {
						match := true
						for k := 0; k < hashes; k++ {
							if src[qPos+k] != '#' {
								match = false
								break
							}
						}
						if match {
							end := qPos + hashes
							e.Emit(pos, end, limn.String)
							return end
						}
					}
					i = qPos
					continue
				}
				break
			}
			e.Emit(pos, n, limn.String)
			return n
		}
	}
	return 0
}

func scanRustLifetimeOrChar(src string, pos int, _ bool, e *limn.Emitter) int {
	n := len(src)
	if pos+1 >= n {
		e.Emit(pos, n, limn.Punctuation)
		return n
	}
	next := src[pos+1]
	if next == '\\' {
		escEnd := cursor.ScanEscape(src, pos+1)
		if escEnd < n && src[escEnd] == '\'' {
			end := escEnd + 1
			e.Emit(pos, pos+1, limn.String)
			e.Emit(pos+1, escEnd, limn.Escape)
			e.Emit(escEnd, end, limn.String)
			return end
		}
		return scanStringDelim(src, pos, pos+1, `'`, false, false, true, e)
	}
	for k := 1; k <= 4 && pos+1+k < n; k++ {
		if src[pos+1+k] == '\n' {
			break
		}
		if src[pos+1+k] == '\'' {
			end := pos + 2 + k
			e.Emit(pos, end, limn.String)
			return end
		}
	}
	if cursor.IsIdentStart(next) {
		end := pos + 2
		for end < n && cursor.IsIdentCont(src[end]) {
			end++
		}
		if src[pos+1:end] == "static" {
			e.Emit(pos, end, limn.Keyword)
		} else {
			e.Emit(pos, end, limn.Type)
		}
		return end
	}
	e.Emit(pos, pos+1, limn.Punctuation)
	return pos + 1
}

func tryRustCustom(src string, pos int, _ bool, e *limn.Emitter) int {
	n := len(src)
	if src[pos] == '#' && pos+1 < n && (src[pos+1] == '[' || (src[pos+1] == '!' && pos+2 < n && src[pos+2] == '[')) {
		cur := cursor.Cursor{Src: src, Pos: pos + 1}
		if cur.Peek() == '!' {
			cur.Pos++
		}
		cur.Pos++
		cur.ScanBalanced('[', ']', true)
		e.Emit(pos, cur.Pos, limn.Variable)
		return cur.Pos
	}
	return 0
}

func tryZigCustom(src string, pos int, _ bool, e *limn.Emitter) int {
	n := len(src)
	if src[pos] == '\\' && pos+1 < n && src[pos+1] == '\\' {
		end := pos + 2
		if nl := strings.IndexByte(src[end:], '\n'); nl >= 0 {
			end += nl
		} else {
			end = n
		}
		e.Emit(pos, end, limn.String)
		return end
	}
	if src[pos] == '@' && pos+1 < n && cursor.IsIdentStart(src[pos+1]) {
		end := pos + 2
		for end < n && cursor.IsIdentCont(src[end]) {
			end++
		}
		e.Emit(pos, end, limn.Func)
		return end
	}
	return 0
}

func tryPHPTag(src string, pos int, _ bool, e *limn.Emitter) int {
	if strings.HasPrefix(src[pos:], "<?php") {
		e.Emit(pos, pos+5, limn.Keyword)
		return pos + 5
	}
	if strings.HasPrefix(src[pos:], "<?=") {
		e.Emit(pos, pos+3, limn.Keyword)
		return pos + 3
	}
	if strings.HasPrefix(src[pos:], "?>") {
		e.Emit(pos, pos+2, limn.Keyword)
		return pos + 2
	}
	return 0
}
