package lang

import (
	"strings"

	"github.com/ekesti/limn"
	"github.com/ekesti/limn/cursor"
)

var diffGram, httpGram, logGram, regexGram, plainGram onceGrammar

var logUnits = [...]string{"ms", "us", "ns", "kb", "mb", "gb", "s", "m", "h"}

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
					e.Embed(src, bodyStart, n, e.Lookup("json"), limn.Plain)
				case strings.HasPrefix(trimmed, "<!DOCTYPE") || strings.HasPrefix(trimmed, "<html"):
					e.Embed(src, bodyStart, n, e.Lookup("html"), limn.Plain)
				case strings.HasPrefix(trimmed, "<"):
					e.Embed(src, bodyStart, n, e.Lookup("xml"), limn.Plain)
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

func skipUTF8Char(src string, pos int) int {
	end := pos + 1
	for end < len(src) && (src[end]&0xc0) == 0x80 {
		end++
	}
	return end
}

func scanDelimitedEnd(src string, start int, open, close byte) int {
	n := len(src)
	j := start + 1
	for j < n && src[j] != close && src[j] != '\n' && src[j] != open {
		j++
	}
	if j > start+1 && j < n && src[j] == close {
		return j + 1
	}
	return 0
}

func regexEscapeEnd(src string, i int) int {
	n := len(src)
	switch src[i+1] {
	case 'p', 'P':
		if i+2 < n && src[i+2] == '{' {
			if end := scanDelimitedEnd(src, i+2, '{', '}'); end > 0 {
				return end
			}
		}
	case 'k':
		if i+2 < n && src[i+2] == '<' {
			if end := scanDelimitedEnd(src, i+2, '<', '>'); end > 0 {
				return end
			}
		}
	case 'u':
		if i+2 < n && src[i+2] == '{' {
			j := i + 3
			for j < n && cursor.IsHexDigit(src[j]) {
				j++
			}
			if j > i+3 && j < n && src[j] == '}' {
				return j + 1
			}
		}
		if i+5 < n && cursor.IsHexDigit(src[i+2]) && cursor.IsHexDigit(src[i+3]) &&
			cursor.IsHexDigit(src[i+4]) && cursor.IsHexDigit(src[i+5]) {
			return i + 6
		}
	case 'x':
		if i+3 < n && cursor.IsHexDigit(src[i+2]) && cursor.IsHexDigit(src[i+3]) {
			return i + 4
		}
	case 'c':
		if i+2 < n && isASCIIAlpha(src[i+2]) {
			return i + 3
		}
	}
	return skipUTF8Char(src, i+1)
}

func scanRegexGroupIntro(src string, i int, e *limn.Emitter) int {
	n := len(src)
	if i >= n || src[i] != '?' {
		return i
	}
	if i+2 < n && src[i+1] == '<' && (src[i+2] == '=' || src[i+2] == '!') {
		e.Emit(i, i+3, limn.Operator)
		return i + 3
	}
	nameStart := -1
	if i+1 < n && src[i+1] == '<' {
		nameStart = i + 2
	} else if i+2 < n && src[i+1] == 'P' && src[i+2] == '<' {
		nameStart = i + 3
	}
	if nameStart >= 0 && nameStart < n && cursor.IsIdentStart(src[nameStart]) {
		nameEnd := nameStart + 1
		for nameEnd < n && cursor.IsIdentCont(src[nameEnd]) {
			nameEnd++
		}
		if nameEnd < n && src[nameEnd] == '>' {
			e.Emit(i, nameStart, limn.Operator)
			e.Emit(nameStart, nameEnd, limn.Variable)
			e.Emit(nameEnd, nameEnd+1, limn.Operator)
			return nameEnd + 1
		}
	}
	if i+1 < n && (src[i+1] == ':' || src[i+1] == '=' || src[i+1] == '!' || src[i+1] == '>') {
		e.Emit(i, i+2, limn.Operator)
		return i + 2
	}
	j := i + 1
	for j < n && (isASCIIAlpha(src[j]) || src[j] == '-') {
		j++
	}
	if j > i+1 && j < n && (src[j] == ':' || src[j] == ')') {
		e.Emit(i, i+1, limn.Operator)
		e.Emit(i+1, j, limn.Keyword)
		if src[j] == ':' {
			e.Emit(j, j+1, limn.Operator)
			return j + 1
		}
		return j
	}
	return i
}

func scanRegex(src string, e *limn.Emitter) {
	n := len(src)
	i := 0
	for i < n && !e.Stopped() {
		switch src[i] {
		case '\\':
			if i+1 < n {
				end := regexEscapeEnd(src, i)
				e.Emit(i, end, limn.Escape)
				i = end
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
					i = skipUTF8Char(src, i+1)
					continue
				}
				i++
			}
			if i < n && src[i] == ']' {
				i++
			}
			e.Emit(s, i, limn.Type)
		case '(':
			e.Emit(i, i+1, limn.Punctuation)
			i = scanRegexGroupIntro(src, i+1, e)
		case ')', '|':
			e.Emit(i, i+1, limn.Punctuation)
			i++
		case '*', '+', '?', '^', '$':
			e.Emit(i, i+1, limn.Operator)
			i++
		case '{':
			s := i
			i++
			hasDigit := false
			for i < n && (cursor.IsDigit(src[i]) || src[i] == ',') {
				if cursor.IsDigit(src[i]) {
					hasDigit = true
				}
				i++
			}
			if hasDigit && i < n && src[i] == '}' {
				e.Emit(s, i+1, limn.Operator)
				i++
			}
		default:
			i++
		}
	}
}

func trySlashRegex(src string, pos int, allowDoubleSlash bool, flags string, e *limn.Emitter) int {
	n := len(src)
	i := pos + 1
	if i >= n || src[i] == '\n' {
		return 0
	}
	if !allowDoubleSlash && (src[i] == '/' || src[i] == '*') {
		return 0
	}
	inClass := false
	for i < n {
		ch := src[i]
		if ch == '\n' {
			return 0
		}
		if ch == '\\' {
			if i+1 >= n {
				return 0
			}
			i = skipUTF8Char(src, i+1)
			continue
		}
		if ch == '[' {
			inClass = true
			i++
			continue
		}
		if ch == ']' {
			inClass = false
			i++
			continue
		}
		if ch == '/' && !inClass {
			closeSlash := i
			end := closeSlash + 1
			for end < n && strings.IndexByte(flags, src[end]) >= 0 {
				end++
			}
			e.Emit(pos, pos+1, limn.Punctuation)
			if closeSlash > pos+1 {
				g := e.Lookup("regex")
				if g == nil {
					g = Regex()
				}
				e.Embed(src, pos+1, closeSlash, g, limn.String)
			}
			e.Emit(closeSlash, closeSlash+1, limn.Punctuation)
			if end > closeSlash+1 {
				e.Emit(closeSlash+1, end, limn.Keyword)
			}
			return end
		}
		i++
	}
	return 0
}

// Diff returns the unified diff / patch grammar.
func Diff() *limn.Grammar {
	return diffGram.get(func() *limn.Grammar {
		return limn.NewGrammar("diff", scanDiff, "patch")
	})
}

// HTTP returns the HTTP request/response grammar (with JSON/XML/HTML body embedding).
func HTTP() *limn.Grammar {
	return httpGram.get(func() *limn.Grammar {
		return limn.NewGrammar("http", scanHTTP)
	})
}

// Regex returns the regular expression grammar.
func Regex() *limn.Grammar {
	return regexGram.get(func() *limn.Grammar {
		return limn.NewGrammar("regex", scanRegex, "regexp")
	})
}

// Plain returns the plain-text fallback grammar.
func Plain() *limn.Grammar {
	return plainGram.get(func() *limn.Grammar {
		return limn.NewGrammar("plain", func(string, *limn.Emitter) {}, "text", "txt")
	})
}

func isTwoDigits(src string, pos int) bool {
	return pos+2 <= len(src) && cursor.IsDigit(src[pos]) && cursor.IsDigit(src[pos+1])
}

func matchLogTime(src string, pos int) int {
	if pos+8 > len(src) || !isTwoDigits(src, pos) || src[pos+2] != ':' || !isTwoDigits(src, pos+3) || src[pos+5] != ':' || !isTwoDigits(src, pos+6) {
		return 0
	}
	end := pos + 8
	if end < len(src) && (cursor.IsDigit(src[end]) || src[end] == ':') {
		return 0
	}
	if end+1 < len(src) && src[end] == '.' && cursor.IsDigit(src[end+1]) {
		end += 2
		for end < len(src) && cursor.IsDigit(src[end]) {
			end++
		}
	}
	return end
}

func matchLogTimestamp(src string, pos int) int {
	if pos > 0 && cursor.IsDigit(src[pos-1]) {
		return 0
	}
	n := len(src)
	if pos+10 <= n &&
		isTwoDigits(src, pos) && isTwoDigits(src, pos+2) && src[pos+4] == '-' &&
		isTwoDigits(src, pos+5) && src[pos+7] == '-' && isTwoDigits(src, pos+8) &&
		(pos+10 == n || (src[pos+10] != '-' && !cursor.IsDigit(src[pos+10]))) {
		end := pos + 10
		if end+9 <= n && (src[end] == 'T' || src[end] == ' ') {
			if tEnd := matchLogTime(src, end+1); tEnd > 0 {
				end = tEnd
				if end < n && src[end] == 'Z' {
					end++
				} else if end+6 <= n && (src[end] == '+' || src[end] == '-') && isTwoDigits(src, end+1) && src[end+3] == ':' && isTwoDigits(src, end+4) {
					end += 6
				}
			}
		}
		return end
	}
	return matchLogTime(src, pos)
}

func isLogIdentCont(c byte) bool {
	return cursor.IsIdentCont(c) || c == '.' || c == '-'
}

func isLogURLStop(c byte) bool {
	return c == ' ' || c == '\t' || c == '\n' || c == '\r' || c == '"' || c == '\'' || c == '<' || c == '>' || c == ')' || c == ']' || c == '}' || c == ','
}

func scanLog(src string, words *limn.WordTable, e *limn.Emitter) {
	n := len(src)
	i := 0
	for i < n && !e.Stopped() {
		ch := src[i]
		switch {
		case ch == 'h' && (strings.HasPrefix(src[i:], "http://") || strings.HasPrefix(src[i:], "https://")):
			end := i
			for end < n && !isLogURLStop(src[end]) {
				end++
			}
			e.Emit(i, end, limn.String)
			i = end
		case ch == '"' || ch == '\'':
			i = scanStringDelim(src, i, i+1, src[i:i+1], false, false, true, e)
		case cursor.IsDigit(ch):
			if tsEnd := matchLogTimestamp(src, i); tsEnd > 0 {
				e.Emit(i, tsEnd, limn.Comment)
				i = tsEnd
				continue
			}
			if i+1 < n && (src[i+1] == 'x' || src[i+1] == 'X') {
				end := cursor.ScanNumber(src, i)
				e.Emit(i, end, limn.Number)
				i = end
				continue
			}
			end := i + 1
			for end < n && (cursor.IsDigit(src[end]) || src[end] == '.' || src[end] == ':') {
				end++
			}
			for end > i && (src[end-1] == '.' || src[end-1] == ':') {
				end--
			}
			if end < n && src[end] == '%' {
				end++
			} else {
				for _, u := range logUnits {
					if strings.HasPrefix(src[end:], u) && (end+len(u) >= n || !cursor.IsIdentCont(src[end+len(u)])) {
						end += len(u)
						break
					}
				}
			}
			e.Emit(i, end, limn.Number)
			i = end
		case cursor.IsIdentStart(ch):
			end := i + 1
			for end < n && isLogIdentCont(src[end]) {
				end++
			}
			if end >= n || src[end] != '=' {
				for end > i+1 && (src[end-1] == '.' || src[end-1] == '-') {
					end--
				}
			}
			if end < n && src[end] == '=' {
				e.Emit(i, end, limn.Property)
			} else if kind := words.Lookup(src[i:end]); kind != limn.Plain {
				e.Emit(i, end, kind)
			}
			i = end
		case ch == '[' || ch == ']' || ch == '(' || ch == ')' || ch == '{' || ch == '}' || ch == ',' || ch == ';' || ch == ':':
			e.Emit(i, i+1, limn.Punctuation)
			i++
		case ch == '=' || ch == '-' || ch == '>':
			e.Emit(i, i+1, limn.Operator)
			i++
		default:
			i++
		}
	}
}

// Log returns the structured/plain log grammar.
func Log() *limn.Grammar {
	return logGram.get(func() *limn.Grammar {
		words := limn.NewWordTable(true,
			limn.WordGroup{Kind: limn.Error, Words: logErrors},
			limn.WordGroup{Kind: limn.Constant, Words: logConsts},
			limn.WordGroup{Kind: limn.Inserted, Words: logInserts},
			limn.WordGroup{Kind: limn.Comment, Words: logComments},
		)
		return limn.NewGrammar("log", func(src string, e *limn.Emitter) {
			scanLog(src, &words, e)
		}, "logs")
	})
}
