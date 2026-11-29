package lang

import (
	"strings"
	"sync"

	"github.com/ekesti/limn"
)

var (
	jsonOnce, yamlOnce, tomlOnce, iniOnce, gqlOnce sync.Once
	jsonGram, yamlGram, tomlGram, iniGram, gqlGram *limn.Grammar
)

// JSON returns the JSON / JSONC / JSON5 grammar.
func JSON() *limn.Grammar {
	jsonOnce.Do(func() {
		jsonGram = limn.NewGrammar("json", scanJSON, "jsonc", "json5", "jsonl", "ndjson")
	})
	return jsonGram
}

func scanJSON(src string, e *limn.Emitter) {
	n := len(src)
	i := 0
	for i < n && !e.Stopped() {
		ch := src[i]
		switch {
		case ch == ' ' || ch == '\t' || ch == '\n' || ch == '\r':
			i++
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
			cur := limn.Cursor{Src: src, Pos: i + 2}
			cur.ScanUntil("*/")
			e.Emit(i, cur.Pos, limn.Comment)
			i = cur.Pos
		case ch == '"' || ch == '\'':
			i = scanJSONString(src, i, ch, e)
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
		case ch == '{' || ch == '}' || ch == '[' || ch == ']' || ch == ':' || ch == ',':
			e.Emit(i, i+1, limn.Punctuation)
			i++
		case isIdentStartByte(ch):
			start := i
			i++
			for i < n && (isIdentByte(src[i]) || src[i] == '-') {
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
			}
		default:
			i++
		}
	}
}

func scanJSONString(src string, start int, quote byte, e *limn.Emitter) int {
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
	if k < n && src[k] == ':' {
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

func isHexOrNumByte(c byte) bool {
	return (c >= '0' && c <= '9') || (c >= 'a' && c <= 'f') || (c >= 'A' && c <= 'F') ||
		c == '.' || c == 'x' || c == 'X' || c == '+' || c == '-' || c == '_'
}

// YAML returns the YAML grammar.
func YAML() *limn.Grammar {
	yamlOnce.Do(func() {
		yamlGram = limn.NewGrammar("yaml", scanYAML, "yml")
	})
	return yamlGram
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

func scanYAMLLine(src string, start, end int, e *limn.Emitter) {
	i := start
	for i < end && (src[i] == ' ' || src[i] == '\t') {
		i++
	}
	if i >= end {
		return
	}
	if src[i] == '#' {
		limn.EmitCommentWithTodo(src, i, end, e)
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
			limn.EmitCommentWithTodo(src, i, end, e)
			return
		case ch == '"' || ch == '\'':
			cur := limn.Cursor{Src: src[:end], Pos: i}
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

// TOML returns the TOML grammar.
func TOML() *limn.Grammar {
	tomlOnce.Do(func() {
		tomlGram = limn.NewGrammar("toml", scanTOML)
	})
	return tomlGram
}

func scanTOML(src string, e *limn.Emitter) {
	n := len(src)
	i := 0
	lineStart := true
	expectVal := false

	for i < n && !e.Stopped() {
		ch := src[i]
		switch {
		case ch == '\n':
			lineStart = true
			expectVal = false
			i++
		case ch == ' ' || ch == '\t' || ch == '\r':
			i++
		case ch == '#':
			end := i + 1
			if nl := strings.IndexByte(src[end:], '\n'); nl >= 0 {
				end += nl
			} else {
				end = n
			}
			limn.EmitCommentWithTodo(src, i, end, e)
			i = end
		case lineStart && !expectVal && ch == '[':
			end := i + 1
			for end < n && src[end] != '\n' && src[end] != '#' {
				end++
			}
			for end > i && (src[end-1] == ' ' || src[end-1] == '\t') {
				end--
			}
			e.Emit(i, end, limn.Section)
			i = end
			lineStart = false
		case ch == '"' || ch == '\'':
			raw := ch == '\''
			triple := i+2 < n && src[i+1] == ch && src[i+2] == ch
			start := i
			if triple {
				i += 3
				closeSeq := src[start : start+3]
				if idx := strings.Index(src[i:], closeSeq); idx >= 0 {
					i += idx + 3
				} else {
					i = n
				}
			} else {
				cur := limn.Cursor{Src: src, Pos: i}
				cur.ScanQuoted(ch, false, raw)
				i = cur.Pos
			}
			if expectVal {
				e.Emit(start, i, limn.String)
			} else {
				e.Emit(start, i, limn.Property)
			}
			lineStart = false
		case ch == '=':
			e.Emit(i, i+1, limn.Operator)
			i++
			expectVal = true
			lineStart = false
		case ch == '{' || ch == '}' || ch == '[' || ch == ']' || ch == ',' || ch == '.':
			e.Emit(i, i+1, limn.Punctuation)
			i++
			lineStart = false
		case expectVal && isDigit(ch):
			s := i
			for i < n && (isDigit(src[i]) || src[i] == '.' || src[i] == '_' || src[i] == '-' || src[i] == ':' || src[i] == 'T' || src[i] == 'Z' || src[i] == '+' || src[i] == 'x' || src[i] == 'o' || src[i] == 'b' || (src[i] >= 'a' && src[i] <= 'f') || (src[i] >= 'A' && src[i] <= 'F')) {
				i++
			}
			e.Emit(s, i, limn.Number)
			lineStart = false
		case expectVal && (ch == '+' || ch == '-') && i+1 < n && isDigit(src[i+1]):
			s := i
			i++
			for i < n && (isDigit(src[i]) || src[i] == '.' || src[i] == '_' || src[i] == 'e' || src[i] == 'E') {
				i++
			}
			e.Emit(s, i, limn.Number)
			lineStart = false
		case isIdentStartByte(ch) || (!expectVal && isDigit(ch)):
			s := i
			i++
			for i < n && (isIdentByte(src[i]) || src[i] == '-') {
				i++
			}
			w := src[s:i]
			if !expectVal {
				e.Emit(s, i, limn.Property)
			} else if w == "true" || w == "false" {
				e.Emit(s, i, limn.Constant)
			} else if w == "inf" || w == "nan" {
				e.Emit(s, i, limn.Number)
			}
			lineStart = false
		default:
			i++
			lineStart = false
		}
	}
}

// INI returns the INI / conf / dotenv grammar.
func INI() *limn.Grammar {
	iniOnce.Do(func() {
		iniGram = limn.NewGrammar("ini", scanINI, "conf", "cfg", "properties", "dotenv", "env")
	})
	return iniGram
}

func scanINI(src string, e *limn.Emitter) {
	n := len(src)
	pos := 0
	for pos < n && !e.Stopped() {
		nl := strings.IndexByte(src[pos:], '\n')
		end := n
		if nl >= 0 {
			end = pos + nl
		}
		i := pos
		for i < end && (src[i] == ' ' || src[i] == '\t') {
			i++
		}
		if i < end {
			switch src[i] {
			case '#', ';':
				limn.EmitCommentWithTodo(src, i, end, e)
			case '[':
				e.Emit(i, end, limn.Section)
			default:
				if eq := strings.IndexAny(src[i:end], "=:"); eq > 0 {
					sep := i + eq
					keyEnd := sep
					for keyEnd > i && (src[keyEnd-1] == ' ' || src[keyEnd-1] == '\t') {
						keyEnd--
					}
					e.Emit(i, keyEnd, limn.Property)
					e.Emit(sep, sep+1, limn.Operator)
					val := sep + 1
					for val < end && (src[val] == ' ' || src[val] == '\t') {
						val++
					}
					if val < end {
						if src[val] == '"' || src[val] == '\'' {
							e.Emit(val, end, limn.String)
						} else {
							w := strings.TrimSpace(src[val:end])
							switch w {
							case "true", "false", "yes", "no", "on", "off":
								e.Emit(val, val+len(w), limn.Constant)
							default:
								if looksLikeNumber(w) {
									e.Emit(val, val+len(w), limn.Number)
								} else {
									e.Emit(val, end, limn.String)
								}
							}
						}
					}
				}
			}
		}
		if nl < 0 {
			break
		}
		pos = end + 1
	}
}

// GraphQL returns the GraphQL grammar.
func GraphQL() *limn.Grammar {
	gqlOnce.Do(func() {
		gqlGram = buildCodeGrammar("graphql", codeConfig{
			lineComments:      []string{"#"},
			todo:              true,
			quotes:            `"`,
			tripleQuotes:      true,
			escapes:           true,
			keywords:          "directive enum extend fragment implements input interface mutation on query repeatable schema subscription type union",
			types:             "Boolean Float ID Int String",
			constants:         "true false null",
			typeIntroKeywords: "type interface input enum union implements",
			extraRules: []limn.StateRule{
				limn.PrefixIdent('$', "", limn.Variable),
				limn.PrefixIdent('@', "", limn.Variable),
			},
		}, "gql")
	})
	return gqlGram
}
