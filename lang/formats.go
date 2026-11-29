package lang

import (
	"strings"
	"sync"

	"github.com/ekesti/limn"
)

var (
	diffOnce, httpOnce, regexOnce, plainOnce sync.Once
	diffGram, httpGram, regexGram, plainGram *limn.Grammar
)

func scanDiff(src string, e *limn.Emitter) {
	n := len(src)
	pos := 0
	for pos < n && !e.Stopped() {
		nl := strings.IndexByte(src[pos:], '\n')
		end := n
		if nl >= 0 {
			end = pos + nl
		}
		line := src[pos:end]
		switch {
		case strings.HasPrefix(line, "diff "), strings.HasPrefix(line, "index "),
			strings.HasPrefix(line, "--- "), strings.HasPrefix(line, "+++ "):
			e.Emit(pos, end, limn.Section)
		case strings.HasPrefix(line, "@@ "):
			if at := strings.Index(line[3:], " @@"); at >= 0 {
				e.Emit(pos, pos+3+at+3, limn.Keyword)
				if pos+3+at+3 < end {
					e.Emit(pos+3+at+3, end, limn.Comment)
				}
			} else {
				e.Emit(pos, end, limn.Keyword)
			}
		case strings.HasPrefix(line, "+"):
			e.Emit(pos, end, limn.Inserted)
		case strings.HasPrefix(line, "-"):
			e.Emit(pos, end, limn.Deleted)
		}
		if nl < 0 {
			break
		}
		pos = end + 1
	}
}

func scanHTTP(src string, e *limn.Emitter) {
	n := len(src)
	pos := 0
	firstLine := true
	for pos < n && !e.Stopped() {
		nl := strings.IndexByte(src[pos:], '\n')
		end := n
		if nl >= 0 {
			end = pos + nl
		}
		line := src[pos:end]
		if strings.TrimRight(line, "\r") == "" && !firstLine {
			// Body follows blank line.
			if nl >= 0 && end+1 < n {
				bodyStart := end + 1
				trimmed := strings.TrimSpace(src[bodyStart:])
				switch {
				case strings.HasPrefix(trimmed, "{") || strings.HasPrefix(trimmed, "["):
					e.EmbedGrammar(src, bodyStart, n, JSON(), limn.Plain)
				case strings.HasPrefix(trimmed, "<!DOCTYPE") || strings.HasPrefix(trimmed, "<html"):
					e.EmbedGrammar(src, bodyStart, n, HTML(), limn.Plain)
				case strings.HasPrefix(trimmed, "<"):
					e.EmbedGrammar(src, bodyStart, n, XML(), limn.Plain)
				}
			}
			return
		}
		if firstLine {
			firstLine = false
			if sp := strings.IndexByte(line, ' '); sp > 0 {
				e.Emit(pos, pos+sp, limn.Keyword)
				rest := pos + sp + 1
				if sp2 := strings.IndexByte(src[rest:end], ' '); sp2 > 0 {
					e.Emit(rest, rest+sp2, limn.String)
					e.Emit(rest+sp2+1, end, limn.Constant)
				} else if rest < end {
					e.Emit(rest, end, limn.String)
				}
			}
		} else if colon := strings.IndexByte(line, ':'); colon > 0 {
			e.Emit(pos, pos+colon, limn.Property)
			e.Emit(pos+colon, pos+colon+1, limn.Operator)
			v := pos + colon + 1
			for v < end && (src[v] == ' ' || src[v] == '\t') {
				v++
			}
			if v < end {
				e.Emit(v, end, limn.String)
			}
		}
		if nl < 0 {
			break
		}
		pos = end + 1
	}
}

func scanRegex(src string, e *limn.Emitter) {
	n := len(src)
	i := 0
	for i < n && !e.Stopped() {
		ch := src[i]
		switch ch {
		case '\\':
			if i+1 < n {
				e.Emit(i, i+2, limn.Escape)
				i += 2
			} else {
				i++
			}
		case '[':
			s := i
			i++
			if i < n && src[i] == '^' {
				i++
			}
			if i < n && src[i] == ']' {
				i++
			}
			for i < n && src[i] != ']' {
				if src[i] == '\\' && i+1 < n {
					i += 2
					continue
				}
				i++
			}
			if i < n && src[i] == ']' {
				i++
			}
			e.Emit(s, i, limn.Type)
		case '(', ')', '|':
			e.Emit(i, i+1, limn.Punctuation)
			i++
		case '*', '+', '?', '^', '$':
			e.Emit(i, i+1, limn.Operator)
			i++
		case '{':
			s := i
			i++
			for i < n && (isDigit(src[i]) || src[i] == ',') {
				i++
			}
			if i < n && src[i] == '}' {
				e.Emit(s, i+1, limn.Operator)
				i++
			}
		default:
			i++
		}
	}
}

// Diff returns the unified diff / patch grammar.
func Diff() *limn.Grammar {
	diffOnce.Do(func() {
		diffGram = limn.NewGrammar("diff", scanDiff, "patch")
	})
	return diffGram
}

// HTTP returns the HTTP request/response grammar (with JSON/XML/HTML body embedding).
func HTTP() *limn.Grammar {
	httpOnce.Do(func() {
		httpGram = limn.NewGrammar("http", scanHTTP)
	})
	return httpGram
}

// Regex returns the regular expression grammar.
func Regex() *limn.Grammar {
	regexOnce.Do(func() {
		regexGram = limn.NewGrammar("regex", scanRegex, "regexp")
	})
	return regexGram
}

// Plain returns the plain-text fallback grammar.
func Plain() *limn.Grammar {
	plainOnce.Do(func() {
		plainGram = limn.NewGrammar("plain", func(string, *limn.Emitter) {}, "text", "txt")
	})
	return plainGram
}
