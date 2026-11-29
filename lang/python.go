package lang

import (
	"strings"

	"github.com/ekesti/limn"
	"github.com/ekesti/limn/cursor"
)

var pyGram onceGrammar

type pyModeKind uint8

const (
	pmRoot pyModeKind = iota
	pmAfterDot
	pmExpr
	pmNestedBrace
	pmTypeExpect
	pmFStr
)

type pyMode struct {
	kind    pyModeKind
	quote   byte
	triple  bool
	escapes bool
}

var (
	pyPlainPunct = func() [256]bool {
		var t [256]bool
		const punct = "{}()[],;:"
		for i := 0; i < len(punct); i++ {
			t[punct[i]] = true
		}
		return t
	}()

	pyPlainOper = func() [256]bool {
		var t [256]bool
		const oper = "+*/%&|^~!=<>?"
		for i := 0; i < len(oper); i++ {
			t[oper[i]] = true
		}
		return t
	}()
)

func emitPyIdent(src string, start, end int, words *limn.WordTable, e *limn.Emitter) bool {
	w := src[start:end]
	kind := words.Lookup(w)
	if kind == limn.Plain && cursor.HasCallParen(src, end) {
		kind = limn.Func
	}
	if kind != limn.Plain {
		e.Emit(start, end, kind)
	}
	return kind == limn.Keyword && w == "class"
}

func isPyPrefixByte(ch byte) bool {
	switch ch {
	case 'f', 'F', 'r', 'R', 'b', 'B', 'u', 'U':
		return true
	}
	return false
}

func tryPyPrefixedStr(src string, pos int, e *limn.Emitter) (int, pyMode, bool) {
	n := len(src)
	p := pos
	isF, isR := false, false
	for p < n && p < pos+2 && isPyPrefixByte(src[p]) {
		switch src[p] {
		case 'f', 'F':
			isF = true
		case 'r', 'R':
			isR = true
		}
		p++
	}
	if p >= n || (src[p] != '"' && src[p] != '\'') {
		return 0, pyMode{}, false
	}
	q := src[p]
	triple := p+2 < n && src[p+1] == q && src[p+2] == q
	bodyStart := p + 1
	closeDelim := src[p : p+1]
	if triple {
		bodyStart = p + 3
		closeDelim = src[p : p+3]
	}
	if !isF {
		end := scanStringDelim(src, pos, bodyStart, closeDelim, triple, isR, !isR, e)
		return end, pyMode{}, false
	}
	e.Emit(pos, bodyStart, limn.String)
	return bodyStart, pyMode{kind: pmFStr, quote: q, triple: triple, escapes: !isR}, true
}

func scanPython(src string, words *limn.WordTable, e *limn.Emitter) {
	n := len(src)
	if n == 0 {
		return
	}

	var stack [32]pyMode
	sp := 0
	mode := pyMode{kind: pmRoot}
	i := 0
	checkStop := e.CanStopEarly()

	for i < n && (!checkStop || !e.Stopped()) {
		switch mode.kind {
		case pmAfterDot:
			for i < n && (src[i] == ' ' || src[i] == '\t' || src[i] == '\n' || src[i] == '\r') {
				i++
			}
			if i < n && isIdentStartByte(src[i]) {
				start := i
				i++
				for i < n && isIdentByte(src[i]) {
					i++
				}
				if cursor.HasCallParen(src, i) {
					e.Emit(start, i, limn.Func)
				}
			}
			if sp > 0 {
				sp--
				mode = stack[sp]
			} else {
				mode = pyMode{kind: pmRoot}
			}

		case pmTypeExpect:
			for i < n && (src[i] == ' ' || src[i] == '\t' || src[i] == '\n' || src[i] == '\r') {
				i++
			}
			if i < n && isIdentStartByte(src[i]) {
				start := i
				i++
				for i < n && isIdentByte(src[i]) {
					i++
				}
				switch words.Lookup(src[start:i]) {
				case limn.Keyword:
					e.Emit(start, i, limn.Keyword)
				case limn.Constant:
					e.Emit(start, i, limn.Constant)
				default:
					e.Emit(start, i, limn.Type)
				}
			}
			if sp > 0 {
				sp--
				mode = stack[sp]
			} else {
				mode = pyMode{kind: pmRoot}
			}

		case pmFStr:
			ch := src[i]
			if mode.triple && i+2 < n && ch == mode.quote && src[i+1] == mode.quote && src[i+2] == mode.quote {
				e.Emit(i, i+3, limn.String)
				i += 3
				if sp > 0 {
					sp--
					mode = stack[sp]
				}
				continue
			}
			if !mode.triple && ch == mode.quote {
				e.Emit(i, i+1, limn.String)
				i++
				if sp > 0 {
					sp--
					mode = stack[sp]
				}
				continue
			}
			if !mode.triple && ch == '\n' {
				i++
				if sp > 0 {
					sp--
					mode = stack[sp]
				}
				continue
			}
			if (ch == '{' || ch == '}') && i+1 < n && src[i+1] == ch {
				e.Emit(i, i+2, limn.Escape)
				i += 2
				continue
			}
			if ch == '{' {
				e.Emit(i, i+1, limn.Keyword)
				i++
				if sp+1 < len(stack) {
					sp++
					mode = pyMode{kind: pmExpr}
					stack[sp] = mode
				}
				continue
			}
			if mode.escapes && ch == '\\' {
				escEnd := cursor.ScanEscape(src, i)
				e.Emit(i, escEnd, limn.Escape)
				i = escEnd
				continue
			}
			start := i
			for {
				i++
				if i >= n {
					break
				}
				b := src[i]
				if b == mode.quote || (!mode.triple && b == '\n') || b == '{' || b == '}' {
					break
				}
				if mode.escapes && b == '\\' {
					break
				}
			}
			e.Emit(start, i, limn.String)

		default: // pmRoot, pmExpr, pmNestedBrace
			ch := src[i]
			switch {
			case ch == '{' && mode.kind != pmRoot:
				e.Emit(i, i+1, limn.Punctuation)
				i++
				if sp+1 < len(stack) {
					sp++
					mode = pyMode{kind: pmNestedBrace}
					stack[sp] = mode
				}
			case ch == '}' && mode.kind != pmRoot:
				kind := limn.Punctuation
				if mode.kind == pmExpr {
					kind = limn.Keyword
				}
				e.Emit(i, i+1, kind)
				i++
				if sp > 0 {
					sp--
					mode = stack[sp]
				}
			case ch == ' ' || ch == '\t' || ch == '\n' || ch == '\r':
				i++
				for i < n && (src[i] == ' ' || src[i] == '\t' || src[i] == '\n' || src[i] == '\r') {
					i++
				}
			case ch == '#':
				end := n
				if nl := strings.IndexByte(src[i+1:], '\n'); nl >= 0 {
					end = i + 1 + nl
				}
				cursor.EmitCommentWithTodo(src, i, end, e)
				i = end
			case isPyPrefixByte(ch):
				if next, pushedMode, push := tryPyPrefixedStr(src, i, e); next > i {
					i = next
					if push && sp+1 < len(stack) {
						sp++
						mode = pushedMode
						stack[sp] = mode
					}
				} else {
					start := i
					i++
					for i < n && isIdentByte(src[i]) {
						i++
					}
					emitPyIdent(src, start, i, words, e)
				}
			case ch == '"' || ch == '\'':
				if i+2 < n && src[i+1] == ch && src[i+2] == ch {
					i = scanStringDelim(src, i, i+3, src[i:i+3], true, false, true, e)
				} else {
					i = scanStringDelim(src, i, i+1, src[i:i+1], false, false, true, e)
				}
			case ch == '@':
				if next := tryPrefixIdent(src, i, nil, limn.Variable, e); next > i {
					i = next
				} else {
					i++
				}
			case ch == '-' && i+1 < n && src[i+1] == '>':
				e.Emit(i, i+2, limn.Operator)
				i += 2
				if sp+1 < len(stack) {
					sp++
					mode = pyMode{kind: pmTypeExpect}
					stack[sp] = mode
				}
			case ch == '.':
				if i+1 < n && isDigit(src[i+1]) {
					end := cursor.ScanNumber(src, i)
					e.Emit(i, end, limn.Number)
					i = end
				} else if i+2 < n && src[i+1] == '.' && src[i+2] == '.' {
					e.Emit(i, i+3, limn.Punctuation)
					i += 3
				} else if i+1 < n && src[i+1] == '.' {
					e.Emit(i, i+2, limn.Punctuation)
					i += 2
				} else {
					e.Emit(i, i+1, limn.Punctuation)
					i++
					if sp+1 < len(stack) {
						sp++
						mode = pyMode{kind: pmAfterDot}
						stack[sp] = mode
					}
				}
			case isDigit(ch):
				end := cursor.ScanNumber(src, i)
				e.Emit(i, end, limn.Number)
				i = end
			case isIdentStartByte(ch):
				start := i
				i++
				for i < n && isIdentByte(src[i]) {
					i++
				}
				if emitPyIdent(src, start, i, words, e) && sp+1 < len(stack) {
					sp++
					mode = pyMode{kind: pmTypeExpect}
					stack[sp] = mode
				}
			case pyPlainPunct[ch]:
				start := i
				i++
				if mode.kind == pmRoot {
					for i < n && pyPlainPunct[src[i]] {
						i++
					}
				} else {
					for i < n {
						b := src[i]
						if !pyPlainPunct[b] || b == '{' || b == '}' {
							break
						}
						i++
					}
				}
				e.Emit(start, i, limn.Punctuation)
			case pyPlainOper[ch] || ch == '-':
				start := i
				i++
				for i < n && pyPlainOper[src[i]] {
					i++
				}
				e.Emit(start, i, limn.Operator)
			default:
				i++
			}
		}
	}
}

// Python returns the Python grammar.
func Python() *limn.Grammar {
	return pyGram.get(func() *limn.Grammar {
		words := buildWordTable(
			"and as assert async await break case class continue def del elif else except finally for from global if import in is lambda match nonlocal not or pass raise return try while with yield",
			"bool bytearray bytes complex dict float frozenset int list memoryview object range set slice str tuple type",
			"True False None Ellipsis NotImplemented",
			false,
		)
		return limn.NewGrammar("py", func(src string, e *limn.Emitter) {
			scanPython(src, &words, e)
		}, "python", "python3")
	})
}
