package lang

import (
	"strings"
	"sync"

	"github.com/ekesti/limn"
)

var (
	bashOnce, dockerOnce, makeOnce, diffOnce sync.Once
	httpOnce, regexOnce, plainOnce           sync.Once
	bashGram, dockerGram, makeGram, diffGram *limn.Grammar
	httpGram, regexGram, plainGram           *limn.Grammar
)

// Bash returns the Bash / Shell grammar.
func Bash() *limn.Grammar {
	bashOnce.Do(func() {
		words := limn.NewWordTable(false,
			limn.WordGroup{Kind: limn.Keyword, Words: "case coproc do done elif else esac exit export fi for function if in local readonly return select set then time until while"},
			limn.WordGroup{Kind: limn.Func, Words: "alias awk basename cat cd chmod chown cp curl cut dirname echo env eval exec find grep head jq kill ls mkdir mv printf ps pwd rm sed sleep sort source tail tar tee test touch tr xargs"},
			limn.WordGroup{Kind: limn.Constant, Words: "true false"},
		)
		bashGram = limn.NewGrammar("bash", func(src string, e *limn.Emitter) {
			scanBash(src, &words, e)
		}, "sh", "shell", "zsh", "fish", "console")
	})
	return bashGram
}

func scanBash(src string, words *limn.WordTable, e *limn.Emitter) {
	n := len(src)
	i := 0
	for i < n && !e.Stopped() {
		ch := src[i]
		switch {
		case ch == ' ' || ch == '\t' || ch == '\n' || ch == '\r':
			i++
		case ch == '#' && (i == 0 || src[i-1] == ' ' || src[i-1] == '\t' || src[i-1] == '\n' || src[i-1] == ';'):
			end := i + 1
			if nl := strings.IndexByte(src[end:], '\n'); nl >= 0 {
				end += nl
			} else {
				end = n
			}
			limn.EmitCommentWithTodo(src, i, end, e)
			i = end
		case ch == '\'':
			cur := limn.Cursor{Src: src, Pos: i}
			cur.ScanQuoted('\'', true, true)
			e.Emit(i, cur.Pos, limn.String)
			i = cur.Pos
		case ch == '"':
			i = scanBashDoubleString(src, i, words, e)
		case ch == '$' && i+1 < n && src[i+1] == '\'':
			cur := limn.Cursor{Src: src, Pos: i + 1}
			cur.ScanQuoted('\'', true, false)
			e.Emit(i, cur.Pos, limn.String)
			i = cur.Pos
		case ch == '$':
			i = scanBashDollar(src, i, words, e)
		case ch == '-' && i+1 < n && (isIdentStartByte(src[i+1]) || src[i+1] == '-'):
			if i == 0 || src[i-1] == ' ' || src[i-1] == '\t' {
				s := i
				i++
				for i < n && (isIdentByte(src[i]) || src[i] == '-') {
					i++
				}
				e.Emit(s, i, limn.Property)
				continue
			}
			e.Emit(i, i+1, limn.Operator)
			i++
		case ch == '|' || ch == '&' || ch == '>' || ch == '<' || ch == '=' || ch == '!':
			s := i
			i++
			for i < n && (src[i] == '|' || src[i] == '&' || src[i] == '>' || src[i] == '<' || src[i] == '=') {
				i++
			}
			e.Emit(s, i, limn.Operator)
		case ch == '(' || ch == ')' || ch == '{' || ch == '}' || ch == '[' || ch == ']' || ch == ';':
			e.Emit(i, i+1, limn.Punctuation)
			i++
		case isDigit(ch) && (i == 0 || src[i-1] == ' ' || src[i-1] == '\t' || src[i-1] == '='):
			s := i
			for i < n && isDigit(src[i]) {
				i++
			}
			if i == n || !isIdentByte(src[i]) {
				e.Emit(s, i, limn.Number)
			}
		case isIdentStartByte(ch):
			s := i
			i++
			for i < n && (isIdentByte(src[i]) || src[i] == '-') {
				i++
			}
			if i < n && src[i] == '=' {
				e.Emit(s, i, limn.Variable)
			} else if kind := words.Lookup(src[s:i]); kind != limn.Plain {
				e.Emit(s, i, kind)
			}
		default:
			i++
		}
	}
}

func scanBashDoubleString(src string, start int, words *limn.WordTable, e *limn.Emitter) int {
	n := len(src)
	i := start + 1
	seg := start
	for i < n {
		ch := src[i]
		if ch == '"' {
			i++
			e.Emit(seg, i, limn.String)
			return i
		}
		if ch == '\\' && i+1 < n {
			if i > seg {
				e.Emit(seg, i, limn.String)
			}
			e.Emit(i, i+2, limn.Escape)
			i += 2
			seg = i
			continue
		}
		if ch == '$' && i+1 < n {
			if i > seg {
				e.Emit(seg, i, limn.String)
			}
			i = scanBashDollar(src, i, words, e)
			seg = i
			continue
		}
		i++
	}
	e.Emit(seg, n, limn.String)
	return n
}

func scanBashDollar(src string, pos int, words *limn.WordTable, e *limn.Emitter) int {
	n := len(src)
	if pos+1 >= n {
		return pos + 1
	}
	switch src[pos+1] {
	case '{':
		cur := limn.Cursor{Src: src, Pos: pos + 2}
		closed := cur.ScanBalanced('{', '}', false)
		e.Emit(pos, cur.Pos, limn.Variable)
		_ = closed
		return cur.Pos
	case '(':
		e.Emit(pos, pos+2, limn.Punctuation)
		cur := limn.Cursor{Src: src, Pos: pos + 2}
		closed := cur.ScanBalanced('(', ')', true)
		exprEnd := cur.Pos
		if closed {
			exprEnd--
		}
		e.EmbedFunc(src, pos+2, exprEnd, func(sub string, se *limn.Emitter) {
			scanBash(sub, words, se)
		}, limn.Plain)
		if closed {
			e.Emit(exprEnd, cur.Pos, limn.Punctuation)
		}
		return cur.Pos
	default:
		end := pos + 1
		if src[end] == '?' || src[end] == '#' || src[end] == '@' || src[end] == '*' || src[end] == '$' || src[end] == '!' || isDigit(src[end]) {
			end++
		} else {
			for end < n && isIdentByte(src[end]) {
				end++
			}
		}
		if end > pos+1 {
			e.Emit(pos, end, limn.Variable)
			return end
		}
		return pos + 1
	}
}

// Docker returns the Dockerfile grammar.
func Docker() *limn.Grammar {
	dockerOnce.Do(func() {
		instrs := limn.NewWordTable(true, limn.WordGroup{
			Kind:  limn.Keyword,
			Words: "add arg cmd copy entrypoint env expose from healthcheck label maintainer onbuild run shell stopsignal user volume workdir as",
		})
		dockerGram = limn.NewGrammar("docker", func(src string, e *limn.Emitter) {
			scanDocker(src, &instrs, e)
		}, "dockerfile")
	})
	return dockerGram
}

func scanDocker(src string, instrs *limn.WordTable, e *limn.Emitter) {
	n := len(src)
	pos := 0
	for pos < n && !e.Stopped() {
		nl := strings.IndexByte(src[pos:], '\n')
		end := n
		if nl >= 0 {
			end = pos + nl
		}
		// Handle backslash line continuations for RUN / ENV / etc.
		for end < n && end > pos && src[end-1] == '\\' {
			nextNL := strings.IndexByte(src[end+1:], '\n')
			if nextNL < 0 {
				end = n
				break
			}
			end = end + 1 + nextNL
		}

		i := pos
		for i < end && (src[i] == ' ' || src[i] == '\t') {
			i++
		}
		if i < end {
			if src[i] == '#' {
				limn.EmitCommentWithTodo(src, i, end, e)
			} else {
				ws := i
				for i < end && isIdentByte(src[i]) {
					i++
				}
				if instrs.Lookup(src[ws:i]) == limn.Keyword {
					e.Emit(ws, i, limn.Keyword)
					kw := src[ws:i]
					for i < end && (src[i] == ' ' || src[i] == '\t') {
						i++
					}
					if strings.EqualFold(kw, "run") && i < end && src[i] != '[' {
						e.EmbedGrammar(src, i, end, Bash(), limn.Plain)
					} else if i < end {
						e.EmbedGrammar(src, i, end, Bash(), limn.Plain)
					}
				}
			}
		}

		if end >= n {
			break
		}
		pos = end + 1
	}
}

// Make returns the Makefile grammar.
func Make() *limn.Grammar {
	makeOnce.Do(func() {
		dirs := limn.NewWordTable(false, limn.WordGroup{
			Kind:  limn.Keyword,
			Words: "define endef else endif export ifdef ifeq ifndef ifneq include override sinclude unexport vpath",
		})
		makeGram = limn.NewGrammar("make", func(src string, e *limn.Emitter) {
			scanMake(src, &dirs, e)
		}, "makefile", "mk")
	})
	return makeGram
}

func scanMake(src string, dirs *limn.WordTable, e *limn.Emitter) {
	n := len(src)
	pos := 0
	for pos < n && !e.Stopped() {
		nl := strings.IndexByte(src[pos:], '\n')
		end := n
		if nl >= 0 {
			end = pos + nl
		}
		if pos < end {
			if src[pos] == '\t' {
				e.EmbedGrammar(src, pos+1, end, Bash(), limn.Plain)
			} else {
				i := pos
				for i < end && src[i] == ' ' {
					i++
				}
				if i < end && src[i] == '#' {
					limn.EmitCommentWithTodo(src, i, end, e)
				} else if i < end {
					// Check directive or target `name:`.
					ws := i
					for ws < end && (isIdentByte(src[ws]) || src[ws] == '.' || src[ws] == '-') {
						ws++
					}
					w := src[i:ws]
					if dirs.Lookup(w) == limn.Keyword || w == ".PHONY" {
						e.Emit(i, ws, limn.Keyword)
					} else if colon := strings.IndexByte(src[i:end], ':'); colon > 0 && (i+colon+1 >= end || src[i+colon+1] != '=') {
						e.Emit(i, i+colon, limn.Section)
						e.Emit(i+colon, i+colon+1, limn.Punctuation)
						ws = i + colon + 1
					} else {
						ws = i
					}
					for k := ws; k < end; k++ {
						if src[k] == '#' {
							limn.EmitCommentWithTodo(src, k, end, e)
							break
						}
						if src[k] == '$' && k+1 < end && (src[k+1] == '(' || src[k+1] == '{') {
							open := src[k+1]
							close := byte(')')
							if open == '{' {
								close = '}'
							}
							cur := limn.Cursor{Src: src[:end], Pos: k + 2}
							cur.ScanBalanced(open, close, false)
							e.Emit(k, cur.Pos, limn.Variable)
							k = cur.Pos - 1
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

// Diff returns the unified diff / patch grammar.
func Diff() *limn.Grammar {
	diffOnce.Do(func() {
		diffGram = limn.NewGrammar("diff", scanDiff, "patch")
	})
	return diffGram
}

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

// HTTP returns the HTTP request/response grammar (with JSON/XML/HTML body embedding).
func HTTP() *limn.Grammar {
	httpOnce.Do(func() {
		httpGram = limn.NewGrammar("http", scanHTTP)
	})
	return httpGram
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

// Regex returns the regular expression grammar.
func Regex() *limn.Grammar {
	regexOnce.Do(func() {
		regexGram = limn.NewGrammar("regex", scanRegex, "regexp")
	})
	return regexGram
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

// Plain returns the plain-text fallback grammar.
func Plain() *limn.Grammar {
	plainOnce.Do(func() {
		plainGram = limn.NewGrammar("plain", func(string, *limn.Emitter) {}, "text", "txt")
	})
	return plainGram
}
