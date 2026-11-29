package lang

import (
	"strings"

	"github.com/ekesti/limn"
	"github.com/ekesti/limn/cursor"
)

var yamlGram onceGrammar

func isHexDigit(c byte) bool {
	return cursor.IsDigit(c) || (c >= 'a' && c <= 'f') || (c >= 'A' && c <= 'F')
}

func scanDigitRun(w string, i int, hex bool) (int, bool) {
	valid := cursor.IsDigit
	if hex {
		valid = isHexDigit
	}
	if i >= len(w) || !valid(w[i]) {
		return i, false
	}
	i++
	for i < len(w) {
		c := w[i]
		if valid(c) {
			i++
		} else if c == '_' {
			if i+1 >= len(w) || !valid(w[i+1]) {
				return i, false
			}
			i++
		} else {
			break
		}
	}
	return i, true
}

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
	if i+1 < len(w) && w[i] == '0' && (w[i+1] == 'x' || w[i+1] == 'X') {
		end, ok := scanDigitRun(w, i+2, true)
		return ok && end == len(w)
	}
	next, ok := scanDigitRun(w, i, false)
	if !ok {
		return false
	}
	i = next
	if i < len(w) && w[i] == '.' {
		next, ok = scanDigitRun(w, i+1, false)
		if !ok {
			return false
		}
		i = next
	}
	if i < len(w) && (w[i] == 'e' || w[i] == 'E') {
		i++
		if i < len(w) && (w[i] == '+' || w[i] == '-') {
			i++
		}
		next, ok = scanDigitRun(w, i, false)
		if !ok {
			return false
		}
		i = next
	}
	return i == len(w)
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

func emitYAMLScalar(src string, s, valEnd int, e *limn.Emitter) {
	w := src[s:valEnd]
	switch w {
	case "true", "false", "yes", "no", "on", "off", "null", "~", "True", "False", "Null", "TRUE", "FALSE", "NULL":
		e.Emit(s, valEnd, limn.Constant)
	default:
		if looksLikeNumber(w) {
			e.Emit(s, valEnd, limn.Number)
		} else {
			e.Emit(s, valEnd, limn.String)
		}
	}
}

func scanYAMLValue(src string, start, end int, e *limn.Emitter) {
	i := start
	flow := 0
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
			if k < end && src[k] == ':' && (k+1 == end || src[k+1] == ' ' || (flow > 0 && (src[k+1] == '\t' || src[k+1] == ',' || src[k+1] == ']' || src[k+1] == '}'))) {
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
			for i < end && src[i] != ' ' && src[i] != '\t' && (flow == 0 || (src[i] != ',' && src[i] != ']' && src[i] != '}')) {
				i++
			}
			e.Emit(s, i, limn.Type)
		case ch == '[' || ch == '{':
			e.Emit(i, i+1, limn.Punctuation)
			flow++
			i++
		case ch == ']' || ch == '}':
			e.Emit(i, i+1, limn.Punctuation)
			if flow > 0 {
				flow--
			}
			i++
		case ch == ',' || ch == ':':
			e.Emit(i, i+1, limn.Punctuation)
			i++
		case flow == 0 && (ch == '|' || ch == '>'):
			if i == start || src[i-1] == ' ' || src[i-1] == '\t' {
				e.Emit(i, i+1, limn.Operator)
			}
			i++
		default:
			s := i
			isKey := false
			if flow == 0 {
				for i < end {
					if src[i] == '#' && (src[i-1] == ' ' || src[i-1] == '\t') {
						break
					}
					i++
				}
			} else {
				for i < end {
					b := src[i]
					if b == ',' || b == ']' || b == '}' {
						break
					}
					if b == '#' && (src[i-1] == ' ' || src[i-1] == '\t') {
						break
					}
					if b == ':' && (i+1 == end || src[i+1] == ' ' || src[i+1] == '\t' || src[i+1] == ',' || src[i+1] == ']' || src[i+1] == '}') {
						isKey = true
						break
					}
					i++
				}
			}
			valEnd := i
			for valEnd > s && (src[valEnd-1] == ' ' || src[valEnd-1] == '\t') {
				valEnd--
			}
			if valEnd > s {
				if isKey {
					e.Emit(s, valEnd, limn.Property)
				} else {
					emitYAMLScalar(src, s, valEnd, e)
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
	return yamlGram.get(func() *limn.Grammar {
		return limn.NewGrammar("yaml", scanYAML, "yml")
	})
}
