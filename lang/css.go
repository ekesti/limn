package lang

import (
	"strings"
	"sync"

	"github.com/ekesti/limn"
	"github.com/ekesti/limn/cursor"
)

var (
	cssOnce, scssOnce sync.Once
	cssGram, scssGram *limn.Grammar
)

func isHexColor(s string) bool {
	switch len(s) {
	case 3, 4, 6, 8:
		for i := 0; i < len(s); i++ {
			c := s[i]
			if (c < '0' || c > '9') && (c < 'a' || c > 'f') && (c < 'A' || c > 'F') {
				return false
			}
		}
		return true
	}
	return false
}

func lookaheadCSSColon(src string, pos int) bool {
	for pos < len(src) && (src[pos] == ' ' || src[pos] == '\t') {
		pos++
	}
	return pos < len(src) && src[pos] == ':' && (pos+1 >= len(src) || src[pos+1] != ':')
}

func scanStylesheet(src string, scss bool, e *limn.Emitter) {
	n := len(src)
	i := 0
	braceDepth := 0

	for i < n && !e.Stopped() {
		ch := src[i]
		switch {
		case ch == ' ' || ch == '\t' || ch == '\n' || ch == '\r':
			i++
		case ch == '/' && i+1 < n && src[i+1] == '*':
			cur := cursor.Cursor{Src: src, Pos: i + 2}
			cur.ScanUntil("*/")
			e.Emit(i, cur.Pos, limn.Comment)
			i = cur.Pos
		case scss && ch == '/' && i+1 < n && src[i+1] == '/':
			end := i + 2
			if nl := strings.IndexByte(src[end:], '\n'); nl >= 0 {
				end += nl
			} else {
				end = n
			}
			e.Emit(i, end, limn.Comment)
			i = end
		case ch == '"' || ch == '\'':
			cur := cursor.Cursor{Src: src, Pos: i}
			cur.ScanQuoted(ch, false, false)
			e.Emit(i, cur.Pos, limn.String)
			i = cur.Pos
		case ch == '@':
			s := i
			i++
			for i < n && (isIdentByte(src[i]) || src[i] == '-') {
				i++
			}
			e.Emit(s, i, limn.Keyword)
		case scss && ch == '$':
			s := i
			i++
			for i < n && (isIdentByte(src[i]) || src[i] == '-') {
				i++
			}
			e.Emit(s, i, limn.Variable)
		case ch == '#':
			s := i
			i++
			for i < n && (isIdentByte(src[i]) || src[i] == '-') {
				i++
			}
			if braceDepth > 0 && isHexColor(src[s+1:i]) {
				e.Emit(s, i, limn.Number)
			} else {
				e.Emit(s, i, limn.Type)
			}
		case ch == '{':
			braceDepth++
			e.Emit(i, i+1, limn.Punctuation)
			i++
		case ch == '}':
			if braceDepth > 0 {
				braceDepth--
			}
			e.Emit(i, i+1, limn.Punctuation)
			i++
		case ch == '(' || ch == ')' || ch == '[' || ch == ']' || ch == ',' || ch == ';' || ch == ':':
			e.Emit(i, i+1, limn.Punctuation)
			i++
		case isDigit(ch) || (ch == '.' && i+1 < n && isDigit(src[i+1])):
			s := i
			if src[i] == '.' {
				i++
			}
			for i < n && (isDigit(src[i]) || src[i] == '.') {
				i++
			}
			for i < n && ((src[i] >= 'a' && src[i] <= 'z') || src[i] == '%') {
				i++
			}
			e.Emit(s, i, limn.Number)
		case ch == '!' && strings.HasPrefix(src[i:], "!important"):
			e.Emit(i, i+10, limn.Keyword)
			i += 10
		case ch == '.' && i+1 < n && (isIdentStartByte(src[i+1]) || src[i+1] == '-'):
			s := i
			i++
			for i < n && (isIdentByte(src[i]) || src[i] == '-') {
				i++
			}
			e.Emit(s, i, limn.Type)
		case isIdentStartByte(ch) || ch == '-':
			s := i
			i++
			for i < n && (isIdentByte(src[i]) || src[i] == '-') {
				i++
			}
			if i < n && src[i] == '(' {
				e.Emit(s, i, limn.Func)
			} else if braceDepth > 0 && lookaheadCSSColon(src, i) {
				e.Emit(s, i, limn.Property)
			} else {
				w := src[s:i]
				if w == "inherit" || w == "initial" || w == "unset" || w == "none" || w == "auto" {
					e.Emit(s, i, limn.Constant)
				}
			}
		default:
			i++
		}
	}
}

// CSS returns the CSS grammar.
func CSS() *limn.Grammar {
	cssOnce.Do(func() {
		cssGram = limn.NewGrammar("css", func(src string, e *limn.Emitter) {
			scanStylesheet(src, false, e)
		})
	})
	return cssGram
}

// SCSS returns the SCSS / Sass / Less grammar.
func SCSS() *limn.Grammar {
	scssOnce.Do(func() {
		scssGram = limn.NewGrammar("scss", func(src string, e *limn.Emitter) {
			scanStylesheet(src, true, e)
		}, "sass", "less")
	})
	return scssGram
}
