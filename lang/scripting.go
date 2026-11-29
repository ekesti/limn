package lang

import (
	"strings"

	"github.com/ekesti/limn"
	"github.com/ekesti/limn/cursor"
)

var rbGram, luaGram, nixGram onceGrammar

func isRubyRegexFlagByte(c byte) bool {
	switch c {
	case 'i', 'm', 'x', 'o', 'u', 'e', 's', 'n':
		return true
	}
	return false
}

func canRubyPrecedeRegex(src string, pos int) bool {
	p := pos
	for p > 0 && (src[p-1] == ' ' || src[p-1] == '\t') {
		p--
	}
	if p == 0 {
		return true
	}
	prev := src[p-1]
	switch prev {
	case '\n', '\r', '(', '[', '{', ',', ';', ':', '=', '~', '!', '&', '|', '?', '+', '-', '*', '%', '<', '>', '^':
		return true
	}
	if !cursor.IsIdentCont(prev) {
		return false
	}
	start := p - 1
	for start > 0 && cursor.IsIdentCont(src[start-1]) {
		start--
	}
	switch src[start:p] {
	case "return", "when", "if", "unless", "while", "until", "and", "or", "not", "in",
		"then", "else", "elsif", "case", "do", "begin", "rescue", "ensure", "yield", "raise":
		return true
	}
	return false
}

func tryRubyCustom(src string, pos int, lineStart bool, e *limn.Emitter) int {
	n := len(src)
	if src[pos] == '/' {
		if canRubyPrecedeRegex(src, pos) {
			return trySlashRegex(src, pos, true, isRubyRegexFlagByte, e)
		}
		return 0
	}
	if lineStart && strings.HasPrefix(src[pos:], "=begin") {
		end := pos + 6
		if idx := strings.Index(src[end:], "\n=end"); idx >= 0 {
			end += idx + 5
			if nl := strings.IndexByte(src[end:], '\n'); nl >= 0 {
				end += nl
			} else {
				end = n
			}
		} else {
			end = n
		}
		e.Emit(pos, end, limn.Comment)
		return end
	}
	if src[pos] == ':' && pos+1 < n && cursor.IsIdentStart(src[pos+1]) {
		if pos > 0 && cursor.IsIdentCont(src[pos-1]) {
			return 0
		}
		end := pos + 2
		for end < n && (cursor.IsIdentCont(src[end]) || src[end] == '?' || src[end] == '!') {
			end++
		}
		e.Emit(pos, end, limn.Constant)
		return end
	}
	return 0
}

func scanLuaLongBracket(src string, bodyStart, eq int) int {
	n := len(src)
	i := bodyStart
	for i < n {
		rel := strings.IndexByte(src[i:], ']')
		if rel < 0 {
			return n
		}
		p := i + rel + 1
		if p+eq < n && src[p+eq] == ']' {
			match := true
			for k := 0; k < eq; k++ {
				if src[p+k] != '=' {
					match = false
					break
				}
			}
			if match {
				return p + eq + 1
			}
		}
		i = p
	}
	return n
}

func tryLuaCustom(src string, pos int, _ bool, e *limn.Emitter) int {
	if strings.HasPrefix(src[pos:], "--[") {
		eq := 0
		p := pos + 3
		for p < len(src) && src[p] == '=' {
			eq++
			p++
		}
		if p < len(src) && src[p] == '[' {
			end := scanLuaLongBracket(src, p+1, eq)
			cursor.EmitCommentWithTodo(src, pos, end, e)
			return end
		}
	}
	if src[pos] == '[' {
		eq := 0
		p := pos + 1
		for p < len(src) && src[p] == '=' {
			eq++
			p++
		}
		if p < len(src) && src[p] == '[' {
			end := scanLuaLongBracket(src, p+1, eq)
			e.Emit(pos, end, limn.String)
			return end
		}
	}
	return 0
}

func isNixPathByte(c byte) bool {
	return cursor.IsIdentCont(c) || c == '/' || c == '.' || c == '-' || c == '+'
}

func tryNixCustom(src string, pos int, _ bool, e *limn.Emitter) int {
	n := len(src)
	if src[pos] == '\'' && pos+1 < n && src[pos+1] == '\'' {
		i := pos + 2
		segStart := pos
		for i < n {
			if src[i] == '\'' && i+1 < n && src[i+1] == '\'' {
				if i+2 < n && (src[i+2] == '\'' || src[i+2] == '$') {
					if i > segStart {
						e.Emit(segStart, i, limn.String)
					}
					e.Emit(i, i+3, limn.Escape)
					i += 3
					segStart = i
					continue
				}
				if i+2 < n && src[i+2] == '\\' {
					if i > segStart {
						e.Emit(segStart, i, limn.String)
					}
					escEnd := i + 4
					if escEnd > n {
						escEnd = n
					}
					e.Emit(i, escEnd, limn.Escape)
					i = escEnd
					segStart = i
					continue
				}
				i += 2
				e.Emit(segStart, i, limn.String)
				return i
			}
			if src[i] == '$' && i+1 < n && src[i+1] == '{' {
				if i > segStart {
					e.Emit(segStart, i, limn.String)
				}
				e.Emit(i, i+2, limn.Keyword)
				cur := cursor.Cursor{Src: src, Pos: i + 2}
				closed := cur.ScanBalanced('{', '}', true)
				exprEnd := cur.Pos
				if closed {
					exprEnd--
				}
				e.Embed(src, i+2, exprEnd, Nix(), limn.Plain)
				if closed {
					e.Emit(exprEnd, cur.Pos, limn.Keyword)
				}
				i = cur.Pos
				segStart = i
				continue
			}
			i++
		}
		e.Emit(segStart, n, limn.String)
		return n
	}

	if src[pos] == '<' && pos+1 < n && cursor.IsIdentStart(src[pos+1]) {
		end := pos + 1
		for end < n && (cursor.IsIdentCont(src[end]) || src[end] == '-' || src[end] == '.' || src[end] == '/') {
			end++
		}
		if end < n && src[end] == '>' {
			e.Emit(pos, end+1, limn.String)
			return end + 1
		}
	}

	if ((src[pos] == '.' && pos+1 < n && (src[pos+1] == '/' || (src[pos+1] == '.' && pos+2 < n && src[pos+2] == '/'))) ||
		(src[pos] == '/' && (pos == 0 || src[pos-1] == ' ' || src[pos-1] == '\t' || src[pos-1] == '\n' || src[pos-1] == '=' || src[pos-1] == '[' || src[pos-1] == '('))) &&
		pos+1 < n && src[pos+1] != '*' && src[pos+1] != '/' {
		end := pos + 1
		for end < n && isNixPathByte(src[end]) {
			end++
		}
		if end > pos+1 && strings.IndexByte(src[pos:end], '/') >= 0 {
			e.Emit(pos, end, limn.String)
			return end
		}
	}

	return 0
}

// RB returns the Ruby grammar.
func RB() *limn.Grammar {
	return rbGram.get(func() *limn.Grammar {
		return buildCodeGrammar(specRb, customHook{leadBytes: "=:/", scan: tryRubyCustom})
	})
}

// Lua returns the Lua grammar.
func Lua() *limn.Grammar {
	return luaGram.get(func() *limn.Grammar {
		return buildCodeGrammar(specLua, customHook{leadBytes: "-[", scan: tryLuaCustom})
	})
}

// Nix returns the Nix expression grammar.
func Nix() *limn.Grammar {
	return nixGram.get(func() *limn.Grammar {
		return buildCodeGrammar(specNix, customHook{leadBytes: "'<./", scan: tryNixCustom})
	})
}
