package lang

import (
	"strings"

	"github.com/ekesti/limn"
	"github.com/ekesti/limn/cursor"
)

var bashGram, bashArgsGram, bashMakeGram, dockerGram, makeGram onceGrammar

const (
	bashCmd    = 0
	bashAssign = 1
	bashArg    = 2
)

func isBashMetaOrSpace(b byte) bool {
	switch b {
	case ' ', '\t', '\n', '\r', ';', '|', '&', '<', '>', '(', ')', '{', '}', '"', '\'', '#', '=':
		return true
	}
	return false
}

func isBashCmdIntroKeyword(w string) bool {
	switch w {
	case "if", "elif", "else", "then", "while", "until", "do", "time", "coproc":
		return true
	}
	return false
}

func isBashExpectInKeyword(w string) bool {
	return w == "for" || w == "case" || w == "select"
}

func scanBashDollar(src string, pos int, makeMode bool, e *limn.Emitter) int {
	n := len(src)
	if pos+1 >= n {
		return pos + 1
	}
	next := src[pos+1]
	if makeMode {
		switch next {
		case '$':
			if pos+2 < n {
				c := src[pos+2]
				if c == '(' || c == '{' || cursor.IsIdentStart(c) || cursor.IsDigit(c) || c == '?' || c == '#' || c == '@' || c == '*' || c == '$' || c == '!' {
					return scanBashDollar(src, pos+1, false, e)
				}
				if c == '-' {
					e.Emit(pos+1, pos+3, limn.Variable)
					return pos + 3
				}
			}
			return pos + 2
		case '(', '{':
			closeCh := byte(')')
			if next == '{' {
				closeCh = '}'
			}
			cur := cursor.Cursor{Src: src, Pos: pos + 2}
			cur.ScanBalanced(next, closeCh, false)
			e.Emit(pos, cur.Pos, limn.Variable)
			return cur.Pos
		case '<', '^', '+', '|':
			e.Emit(pos, pos+2, limn.Variable)
			return pos + 2
		}
	}
	switch next {
	case '{':
		cur := cursor.Cursor{Src: src, Pos: pos + 2}
		cur.ScanBalanced('{', '}', false)
		e.Emit(pos, cur.Pos, limn.Variable)
		return cur.Pos
	case '(':
		e.Emit(pos, pos+2, limn.Punctuation)
		cur := cursor.Cursor{Src: src, Pos: pos + 2}
		closed := cur.ScanBalanced('(', ')', true)
		exprEnd := cur.Pos
		if closed {
			exprEnd--
		}
		e.Embed(src, pos+2, exprEnd, Bash(), limn.Plain)
		if closed {
			e.Emit(exprEnd, cur.Pos, limn.Punctuation)
		}
		return cur.Pos
	default:
		end := pos + 1
		if src[end] == '?' || src[end] == '#' || src[end] == '@' || src[end] == '*' || src[end] == '$' || src[end] == '!' || cursor.IsDigit(src[end]) {
			end++
		} else {
			for end < n && cursor.IsIdentCont(src[end]) {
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

func scanBashDoubleString(src string, start int, makeMode bool, e *limn.Emitter) int {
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
			i = scanBashDollar(src, i, makeMode, e)
			seg = i
			continue
		}
		i++
	}
	e.Emit(seg, n, limn.String)
	return n
}

func scanBash(src string, words *limn.WordTable, startCmd, makeMode bool, e *limn.Emitter) {
	n := len(src)
	state := bashArg
	if startCmd {
		state = bashCmd
	}
	expectIn := false
	inTest := false
	i := 0
	for i < n && !e.Stopped() {
		ch := src[i]
		switch {
		case ch == ' ' || ch == '\t' || ch == '\r':
			if state == bashAssign {
				state = bashCmd
			}
			i++
		case ch == '\n':
			state = bashCmd
			expectIn = false
			inTest = false
			i++
		case ch == '\\' && i+1 < n && (src[i+1] == '\n' || (src[i+1] == '\r' && i+2 < n && src[i+2] == '\n')):
			if state == bashAssign {
				state = bashCmd
			}
			if src[i+1] == '\r' {
				i += 3
			} else {
				i += 2
			}
		case ch == '#' && (i == 0 || src[i-1] == ' ' || src[i-1] == '\t' || src[i-1] == '\n' || src[i-1] == ';'):
			end := i + 1
			if nl := strings.IndexByte(src[end:], '\n'); nl >= 0 {
				end += nl
			} else {
				end = n
			}
			cursor.EmitCommentWithTodo(src, i, end, e)
			i = end
		case ch == '\'':
			cur := cursor.Cursor{Src: src, Pos: i}
			cur.ScanQuoted('\'', true, true)
			e.Emit(i, cur.Pos, limn.String)
			if state == bashCmd {
				state = bashArg
			}
			i = cur.Pos
		case ch == '"':
			i = scanBashDoubleString(src, i, makeMode, e)
			if state == bashCmd {
				state = bashArg
			}
		case ch == '$' && i+1 < n && src[i+1] == '\'':
			cur := cursor.Cursor{Src: src, Pos: i + 1}
			cur.ScanQuoted('\'', true, false)
			e.Emit(i, cur.Pos, limn.String)
			if state == bashCmd {
				state = bashArg
			}
			i = cur.Pos
		case ch == '$':
			i = scanBashDollar(src, i, makeMode, e)
			if state == bashCmd {
				state = bashArg
			}
		case ch == '-' && i+1 < n && (cursor.IsIdentStart(src[i+1]) || src[i+1] == '-'):
			if i == 0 || src[i-1] == ' ' || src[i-1] == '\t' {
				s := i
				i++
				for i < n && (cursor.IsIdentCont(src[i]) || src[i] == '-') {
					i++
				}
				e.Emit(s, i, limn.Property)
				if state == bashCmd {
					state = bashArg
				}
				continue
			}
			e.Emit(i, i+1, limn.Operator)
			i++
		case ch == '|' || ch == '&' || ch == '>' || ch == '<' || ch == '=' || ch == '!':
			s := i
			i++
			if ch == '=' {
				for i < n && src[i] == '=' {
					i++
				}
			} else {
				for i < n && (src[i] == '|' || src[i] == '&' || src[i] == '>' || src[i] == '<' || src[i] == '=') {
					i++
				}
			}
			e.Emit(s, i, limn.Operator)
			if (ch == '|' || ch == '&') && !inTest {
				state = bashCmd
				expectIn = false
			} else if ch == '!' && i == s+1 && state == bashCmd {
				// Pipeline negation `! cmd` preserves command position.
			} else if ch == '>' || ch == '<' {
				state = bashArg
			}
		case ch == '(' || ch == ')' || ch == '{' || ch == '}' || ch == '[' || ch == ']' || ch == ';':
			e.Emit(i, i+1, limn.Punctuation)
			i++
			switch ch {
			case ';':
				state = bashCmd
				expectIn = false
				inTest = false
			case '{':
				state = bashCmd
				expectIn = false
			case '[':
				if state == bashCmd {
					inTest = true
				}
				state = bashArg
			case ']':
				inTest = false
				state = bashArg
			case '(':
				if state != bashCmd {
					state = bashArg
				}
			case ')', '}':
				state = bashArg
			}
		case cursor.IsDigit(ch) && (i == 0 || src[i-1] == ' ' || src[i-1] == '\t' || src[i-1] == '='):
			s := i
			for i < n && cursor.IsDigit(src[i]) {
				i++
			}
			if i == n || !cursor.IsIdentCont(src[i]) {
				e.Emit(s, i, limn.Number)
				if state == bashCmd {
					state = bashArg
				}
			}
		case state == bashCmd && (ch == '.' || ch == '/'):
			s := i
			i++
			for i < n && !isBashMetaOrSpace(src[i]) {
				i++
			}
			e.Emit(s, i, limn.Func)
			state = bashArg
		case cursor.IsIdentStart(ch):
			s := i
			hasHyphen := false
			i++
			for i < n && (cursor.IsIdentCont(src[i]) || src[i] == '-') {
				if src[i] == '-' {
					hasHyphen = true
				}
				i++
			}
			if !hasHyphen && i < n && src[i] == '=' {
				e.Emit(s, i, limn.Variable)
				if state == bashCmd {
					state = bashAssign
				}
			} else if state == bashCmd {
				if i < n && (src[i] == '/' || src[i] == '.') {
					for i < n && !isBashMetaOrSpace(src[i]) {
						i++
					}
					e.Emit(s, i, limn.Func)
					state = bashArg
				} else {
					w := src[s:i]
					switch words.Lookup(w) {
					case limn.Keyword:
						e.Emit(s, i, limn.Keyword)
						if isBashCmdIntroKeyword(w) {
							state = bashCmd
						} else if isBashExpectInKeyword(w) {
							state = bashArg
							expectIn = true
						} else {
							state = bashArg
						}
					case limn.Constant:
						e.Emit(s, i, limn.Constant)
						state = bashArg
					case limn.Func:
						e.Emit(s, i, limn.Func)
					default:
						e.Emit(s, i, limn.Func)
						state = bashArg
					}
				}
			} else {
				w := src[s:i]
				if expectIn && w == "in" {
					e.Emit(s, i, limn.Keyword)
					expectIn = false
				} else if (w == "true" || w == "false") && (s == 0 || src[s-1] == ' ' || src[s-1] == '\t' || src[s-1] == '=') && (i == n || isBashMetaOrSpace(src[i])) {
					e.Emit(s, i, limn.Constant)
				}
			}
		default:
			if state == bashCmd && ch != '@' && ch != '\\' {
				state = bashArg
			}
			i++
		}
	}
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
				cursor.EmitCommentWithTodo(src, i, end, e)
			} else {
				ws := i
				for i < end && cursor.IsIdentCont(src[i]) {
					i++
				}
				if instrs.Lookup(src[ws:i]) == limn.Keyword {
					instr := src[ws:i]
					e.Emit(ws, i, limn.Keyword)
					for i < end && (src[i] == ' ' || src[i] == '\t') {
						i++
					}
					if i < end {
						sub := bashArgs()
						if strings.EqualFold(instr, "run") || strings.EqualFold(instr, "cmd") || strings.EqualFold(instr, "entrypoint") {
							sub = Bash()
						}
						e.Embed(src, i, end, sub, limn.Plain)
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
				e.Embed(src, pos+1, end, bashMake(), limn.Plain)
			} else {
				i := pos
				for i < end && src[i] == ' ' {
					i++
				}
				if i < end && src[i] == '#' {
					cursor.EmitCommentWithTodo(src, i, end, e)
				} else if i < end {
					// Check directive or target `name:`.
					ws := i
					for ws < end && (cursor.IsIdentCont(src[ws]) || src[ws] == '.' || src[ws] == '-') {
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
							cursor.EmitCommentWithTodo(src, k, end, e)
							break
						}
						if src[k] == '$' && k+1 < end && (src[k+1] == '(' || src[k+1] == '{') {
							open := src[k+1]
							close := byte(')')
							if open == '{' {
								close = '}'
							}
							cur := cursor.Cursor{Src: src[:end], Pos: k + 2}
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

func bashWordTable() limn.WordTable {
	return limn.NewWordTable(false,
		limn.WordGroup{Kind: limn.Keyword, Words: "break case continue coproc declare do done elif else esac exit export fi for function if in local readonly return select set then time typeset unset until while"},
		limn.WordGroup{Kind: limn.Func, Words: "builtin command doas env exec nohup sudo"},
		limn.WordGroup{Kind: limn.Constant, Words: "true false"},
	)
}

func bashArgs() *limn.Grammar {
	return bashArgsGram.get(func() *limn.Grammar {
		words := bashWordTable()
		return limn.NewGrammar("bash", func(src string, e *limn.Emitter) {
			scanBash(src, &words, false, false, e)
		})
	})
}

func bashMake() *limn.Grammar {
	return bashMakeGram.get(func() *limn.Grammar {
		words := bashWordTable()
		return limn.NewGrammar("bash", func(src string, e *limn.Emitter) {
			scanBash(src, &words, true, true, e)
		})
	})
}

// Bash returns the Bash / Shell grammar.
func Bash() *limn.Grammar {
	return bashGram.get(func() *limn.Grammar {
		words := bashWordTable()
		return limn.NewGrammar("bash", func(src string, e *limn.Emitter) {
			scanBash(src, &words, true, false, e)
		}, "sh", "shell", "zsh", "fish", "console")
	})
}

// Docker returns the Dockerfile grammar.
func Docker() *limn.Grammar {
	return dockerGram.get(func() *limn.Grammar {
		instrs := limn.NewWordTable(true, limn.WordGroup{
			Kind:  limn.Keyword,
			Words: "add arg cmd copy entrypoint env expose from healthcheck label maintainer onbuild run shell stopsignal user volume workdir as",
		})
		return limn.NewGrammar("docker", func(src string, e *limn.Emitter) {
			scanDocker(src, &instrs, e)
		}, "dockerfile")
	})
}

// Make returns the Makefile grammar.
func Make() *limn.Grammar {
	return makeGram.get(func() *limn.Grammar {
		dirs := limn.NewWordTable(false, limn.WordGroup{
			Kind:  limn.Keyword,
			Words: "define endef else endif export ifdef ifeq ifndef ifneq include override sinclude unexport vpath",
		})
		return limn.NewGrammar("make", func(src string, e *limn.Emitter) {
			scanMake(src, &dirs, e)
		}, "makefile", "mk")
	})
}
