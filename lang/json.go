package lang

import (
	"strings"

	"github.com/ekesti/limn"
	"github.com/ekesti/limn/cursor"
)

var jsonGram onceGrammar

func isHexOrNumByte(c byte) bool {
	return (c >= '0' && c <= '9') || (c >= 'a' && c <= 'f') || (c >= 'A' && c <= 'F') ||
		c == '.' || c == 'x' || c == 'X' || c == '+' || c == '-' || c == '_'
}

func scanJSONString(src string, start int, quote byte, expectKey bool, e *limn.Emitter) int {
	n := len(src)
	i := start + 1
	// First locate end to check if followed by ':'.
	end := i
	hasEscape := false
	for end < n {
		c := src[end]
		if c == '\\' {
			hasEscape = true
			end += 2
			continue
		}
		if c == quote {
			end++
			break
		}
		if c == '\n' {
			break
		}
		end++
	}
	if end > n {
		end = n
	}

	k := end
	for k < n && (src[k] == ' ' || src[k] == '\t') {
		k++
	}
	kind := limn.String
	if expectKey || (k < n && src[k] == ':') {
		kind = limn.Property
	}

	if !hasEscape {
		e.Emit(start, end, kind)
		return end
	}

	seg := start
	for j := start + 1; j < end-1 || (j < end && src[end-1] != quote); {
		if src[j] == '\\' {
			if j > seg {
				e.Emit(seg, j, kind)
			}
			escEnd := j + 2
			if j+1 < end && src[j+1] == 'u' {
				escEnd = min(j+6, end)
			} else if escEnd > end {
				escEnd = end
			}
			e.Emit(j, escEnd, limn.Escape)
			j = escEnd
			seg = j
			continue
		}
		j++
	}
	if seg < end {
		e.Emit(seg, end, kind)
	}
	return end
}

func scanJSON(src string, e *limn.Emitter) {
	n := len(src)
	i := 0
	var objStack [64]bool
	depth := 0
	expectKey := false
	for i < n && !e.Stopped() {
		ch := src[i]
		switch {
		case ch == ' ' || ch == '\t' || ch == '\n' || ch == '\r':
			i++
			for i < n {
				b := src[i]
				if b != ' ' && b != '\t' && b != '\n' && b != '\r' {
					break
				}
				i++
			}
		case ch == '/' && i+1 < n && src[i+1] == '/':
			end := i + 2
			if nl := strings.IndexByte(src[end:], '\n'); nl >= 0 {
				end += nl
			} else {
				end = n
			}
			e.Emit(i, end, limn.Comment)
			i = end
		case ch == '/' && i+1 < n && src[i+1] == '*':
			cur := cursor.Cursor{Src: src, Pos: i + 2}
			cur.ScanUntil("*/")
			e.Emit(i, cur.Pos, limn.Comment)
			i = cur.Pos
		case ch == '"' || ch == '\'':
			i = scanJSONString(src, i, ch, expectKey, e)
			expectKey = false
		case ch == '-' || (ch >= '0' && ch <= '9'):
			start := i
			if ch == '-' {
				i++
			}
			for i < n && isHexOrNumByte(src[i]) {
				i++
			}
			if i > start+1 || (ch >= '0' && ch <= '9') {
				e.Emit(start, i, limn.Number)
			} else {
				e.Emit(start, i, limn.Operator)
			}
			expectKey = false
		case ch == '{' || ch == '}' || ch == '[' || ch == ']' || ch == ':' || ch == ',':
			e.Emit(i, i+1, limn.Punctuation)
			switch ch {
			case '{':
				if depth < len(objStack) {
					objStack[depth] = true
				}
				depth++
				expectKey = true
			case '[':
				if depth < len(objStack) {
					objStack[depth] = false
				}
				depth++
				expectKey = false
			case '}', ']':
				if depth > 0 {
					depth--
				}
				expectKey = false
			case ':':
				expectKey = false
			case ',':
				expectKey = depth > 0 && depth <= len(objStack) && objStack[depth-1]
			}
			i++
		case cursor.IsIdentStart(ch):
			start := i
			i++
			for i < n && (cursor.IsIdentCont(src[i]) || src[i] == '-') {
				i++
			}
			w := src[start:i]
			k := i
			for k < n && (src[k] == ' ' || src[k] == '\t') {
				k++
			}
			if k < n && src[k] == ':' {
				e.Emit(start, i, limn.Property)
			} else if w == "true" || w == "false" || w == "null" || w == "Infinity" || w == "NaN" {
				e.Emit(start, i, limn.Constant)
			} else if expectKey {
				e.Emit(start, i, limn.Property)
			}
			expectKey = false
		default:
			i++
		}
	}
}

// JSON returns the JSON / JSONC / JSON5 grammar.
func JSON() *limn.Grammar {
	return jsonGram.get(func() *limn.Grammar {
		return limn.NewGrammar("json", scanJSON, "jsonc", "json5", "jsonl", "ndjson")
	})
}
