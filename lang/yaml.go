package lang

import (
	"strings"
	"sync"

	"github.com/ekesti/limn"
	"github.com/ekesti/limn/cursor"
)

var (
	yamlOnce sync.Once
	yamlGram *limn.Grammar
)

func looksLikeNumber(w string) bool {
	if w == "" {
		return false
	}
	i := 0
	if w[0] == '-' || w[0] == '+' {
		i++
		if i >= len(w) {
			return false
		}
	}
	if !isDigit(w[i]) {
		return false
	}
	for ; i < len(w); i++ {
		c := w[i]
		if isDigit(c) || c == '.' || c == '_' || c == 'x' || c == 'X' || c == 'e' || c == 'E' || c == '+' || c == '-' || (c >= 'a' && c <= 'f') || (c >= 'A' && c <= 'F') {
			continue
		}
		return false
	}
	return true
}

func findYAMLKeyColon(src string, start, end int) int {
	for i := start; i < end; i++ {
		if src[i] == '#' && i > start && src[i-1] == ' ' {
			return -1
		}
		if src[i] == ':' && (i+1 == end || src[i+1] == ' ' || src[i+1] == '\t') {
			return i
		}
	}
	return -1
}

func scanYAMLValue(src string, start, end int, e *limn.Emitter) {
	i := start
	for i < end && !e.Stopped() {
		ch := src[i]
		switch {
		case ch == ' ' || ch == '\t':
			i++
		case ch == '#' && (i == start || src[i-1] == ' ' || src[i-1] == '\t'):
			cursor.EmitCommentWithTodo(src, i, end, e)
			return
		case ch == '"' || ch == '\'':
			cur := cursor.Cursor{Src: src[:end], Pos: i}
			cur.ScanQuoted(ch, false, ch == '\'')
			k := cur.Pos
			for k < end && (src[k] == ' ' || src[k] == '\t') {
				k++
			}
			if k < end && src[k] == ':' && (k+1 == end || src[k+1] == ' ') {
				e.Emit(i, cur.Pos, limn.Property)
			} else {
				e.Emit(i, cur.Pos, limn.String)
			}
			i = cur.Pos
		case ch == '&' || ch == '*':
			s := i
			i++
			for i < end && src[i] != ' ' && src[i] != '\t' && src[i] != ',' && src[i] != ']' && src[i] != '}' {
				i++
			}
			e.Emit(s, i, limn.Variable)
		case ch == '!' && i+1 < end:
			s := i
			i++
			for i < end && src[i] != ' ' && src[i] != '\t' {
				i++
			}
			e.Emit(s, i, limn.Type)
		case ch == '[' || ch == ']' || ch == '{' || ch == '}' || ch == ',' || ch == ':':
			e.Emit(i, i+1, limn.Punctuation)
			i++
		case ch == '|' || ch == '>':
			if i == start || src[i-1] == ' ' {
				e.Emit(i, i+1, limn.Operator)
				i++
				continue
			}
			i++
		default:
			s := i
			for i < end && src[i] != ' ' && src[i] != '\t' && src[i] != ',' && src[i] != ']' && src[i] != '}' {
				if src[i] == '#' && src[i-1] == ' ' {
					break
				}
				i++
			}
			w := src[s:i]
			switch w {
			case "true", "false", "yes", "no", "on", "off", "null", "~", "True", "False", "Null", "TRUE", "FALSE", "NULL":
				e.Emit(s, i, limn.Constant)
			default:
				if looksLikeNumber(w) {
					e.Emit(s, i, limn.Number)
				} else {
					e.Emit(s, i, limn.String)
				}
			}
		}
	}
}

func scanYAMLLine(src string, start, end int, e *limn.Emitter) {
	i := start
	for i < end && (src[i] == ' ' || src[i] == '\t') {
		i++
	}
	if i >= end {
		return
	}
	if src[i] == '#' {
		cursor.EmitCommentWithTodo(src, i, end, e)
		return
	}
	if i == start && (strings.HasPrefix(src[i:end], "---") || strings.HasPrefix(src[i:end], "...")) {
		rest := i + 3
		if rest == end || src[rest] == ' ' {
			e.Emit(i, rest, limn.Section)
			if rest < end {
				scanYAMLValue(src, rest, end, e)
			}
			return
		}
	}
	if src[i] == '-' && (i+1 == end || src[i+1] == ' ') {
		e.Emit(i, i+1, limn.Operator)
		i++
		for i < end && (src[i] == ' ' || src[i] == '\t') {
			i++
		}
		if i >= end {
			return
		}
	}

	// Check for mapping key `key: ...` or `"key": ...`
	if src[i] != '"' && src[i] != '\'' && src[i] != '[' && src[i] != '{' {
		if colon := findYAMLKeyColon(src, i, end); colon >= 0 {
			keyEnd := colon
			for keyEnd > i && (src[keyEnd-1] == ' ' || src[keyEnd-1] == '\t') {
				keyEnd--
			}
			if keyEnd > i {
				e.Emit(i, keyEnd, limn.Property)
			}
			e.Emit(colon, colon+1, limn.Punctuation)
			scanYAMLValue(src, colon+1, end, e)
			return
		}
	}

	scanYAMLValue(src, i, end, e)
}

func scanYAML(src string, e *limn.Emitter) {
	n := len(src)
	pos := 0
	for pos < n && !e.Stopped() {
		nl := strings.IndexByte(src[pos:], '\n')
		lineEnd := n
		if nl >= 0 {
			lineEnd = pos + nl
		}
		scanYAMLLine(src, pos, lineEnd, e)
		if nl < 0 {
			break
		}
		pos = lineEnd + 1
	}
}

// YAML returns the YAML grammar.
func YAML() *limn.Grammar {
	yamlOnce.Do(func() {
		yamlGram = limn.NewGrammar("yaml", scanYAML, "yml")
	})
	return yamlGram
}
