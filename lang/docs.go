package lang

import (
	"strings"
	"unicode/utf8"

	"github.com/ekesti/limn"
	"github.com/ekesti/limn/cursor"
)

var texGram, typstGram, mermaidGram onceGrammar

var mermaidArrows = [...]string{
	"-.->", "<-->", "-->>", "o--o", "x--x",
	"-->", "==>", "---", "->>", "--x", "-x", "--o", "-o", ":::", "->",
}

var typstUnits = [...]string{"pt", "mm", "cm", "in", "em", "fr", "deg", "rad"}

func isASCIIAlpha(c byte) bool {
	return (c >= 'a' && c <= 'z') || (c >= 'A' && c <= 'Z')
}

func isHyphenIdentCont(c byte) bool {
	return cursor.IsIdentCont(c) || c == '-'
}

func nextRuneEnd(src string, pos int) int {
	if pos >= len(src) {
		return len(src)
	}
	if src[pos] < 0x80 {
		return pos + 1
	}
	_, size := utf8.DecodeRuneInString(src[pos:])
	return pos + size
}

func emitCommentEOL(src string, pos int, e *limn.Emitter) int {
	end := len(src)
	if nl := strings.IndexByte(src[pos:], '\n'); nl >= 0 {
		end = pos + nl
	}
	cursor.EmitCommentWithTodo(src, pos, end, e)
	return end
}

func scanQuotedEscaped(src string, pos int, quote byte, multiline bool, e *limn.Emitter) int {
	n := len(src)
	i := pos + 1
	seg := pos
	for i < n {
		ch := src[i]
		if ch == quote {
			i++
			e.Emit(seg, i, limn.String)
			return i
		}
		if !multiline && ch == '\n' {
			if i > seg {
				e.Emit(seg, i, limn.String)
			}
			return i
		}
		if ch == '\\' {
			if i > seg {
				e.Emit(seg, i, limn.String)
			}
			escEnd := cursor.ScanEscape(src, i)
			e.Emit(i, escEnd, limn.Escape)
			i = escEnd
			seg = i
			continue
		}
		i++
	}
	if n > seg {
		e.Emit(seg, n, limn.String)
	}
	return n
}

func scanTexDigits(src string, pos int) int {
	n := len(src)
	i := pos
	for i < n && cursor.IsDigit(src[i]) {
		i++
	}
	if i+1 < n && src[i] == '.' && cursor.IsDigit(src[i+1]) {
		i++
		for i < n && cursor.IsDigit(src[i]) {
			i++
		}
	}
	return i
}

func scanTexMath(src string, pos int, inline bool, e *limn.Emitter) int {
	n := len(src)
	i := pos
	for i < n && !e.Stopped() {
		ch := src[i]
		if inline && (ch == '\n' || ch == '$') {
			return i
		}
		if !inline && ch == '$' && i+1 < n && src[i+1] == '$' {
			return i
		}
		switch {
		case ch == '%':
			i = emitCommentEOL(src, i, e)
		case ch == '\\':
			if i+1 < n && isASCIIAlpha(src[i+1]) {
				end := i + 2
				for end < n && isASCIIAlpha(src[end]) {
					end++
				}
				e.Emit(i, end, limn.Func)
				i = end
			} else if i+1 < n {
				end := nextRuneEnd(src, i+1)
				e.Emit(i, end, limn.Escape)
				i = end
			} else {
				i++
			}
		case cursor.IsDigit(ch):
			end := scanTexDigits(src, i)
			e.Emit(i, end, limn.Number)
			i = end
		case ch == '{' || ch == '}' || ch == '[' || ch == ']' || ch == '(' || ch == ')':
			e.Emit(i, i+1, limn.Punctuation)
			i++
		case ch == '^' || ch == '_' || ch == '+' || ch == '-' || ch == '=' || ch == '<' || ch == '>' || ch == '*' || ch == '/' || ch == '&' || ch == '|' || ch == '!':
			e.Emit(i, i+1, limn.Operator)
			i++
		default:
			i++
		}
	}
	return i
}

func scanTex(src string, words *limn.WordTable, e *limn.Emitter) {
	n := len(src)
	i := 0
	for i < n && !e.Stopped() {
		ch := src[i]
		switch {
		case ch == '%':
			i = emitCommentEOL(src, i, e)
		case ch == '\\':
			if i+1 < n && isASCIIAlpha(src[i+1]) {
				end := i + 2
				for end < n && isASCIIAlpha(src[end]) {
					end++
				}
				kind := words.Lookup(src[i+1 : end])
				if kind == limn.Plain {
					kind = limn.Func
				}
				e.Emit(i, end, kind)
				i = end
			} else if i+1 < n {
				end := nextRuneEnd(src, i+1)
				e.Emit(i, end, limn.Escape)
				i = end
			} else {
				i++
			}
		case ch == '$':
			if i+1 < n && src[i+1] == '$' {
				e.Emit(i, i+2, limn.Keyword)
				i = scanTexMath(src, i+2, false, e)
				if i+1 < n && src[i] == '$' && src[i+1] == '$' {
					e.Emit(i, i+2, limn.Keyword)
					i += 2
				}
			} else {
				e.Emit(i, i+1, limn.Keyword)
				i = scanTexMath(src, i+1, true, e)
				if i < n && src[i] == '$' {
					e.Emit(i, i+1, limn.Keyword)
					i++
				}
			}
		case ch == '{' || ch == '}' || ch == '[' || ch == ']' || ch == '(' || ch == ')':
			e.Emit(i, i+1, limn.Punctuation)
			i++
		case ch == '&':
			e.Emit(i, i+1, limn.Operator)
			i++
		case cursor.IsDigit(ch) && (i == 0 || !cursor.IsIdentCont(src[i-1])):
			end := scanTexDigits(src, i)
			e.Emit(i, end, limn.Number)
			i = end
		default:
			i++
		}
	}
}

func scanTypstMath(src string, pos int, e *limn.Emitter) int {
	n := len(src)
	i := pos
	for i < n && !e.Stopped() && src[i] != '$' {
		ch := src[i]
		switch {
		case ch == '/' && i+1 < n && src[i+1] == '/':
			i = emitCommentEOL(src, i, e)
		case ch == '"':
			i = scanQuotedEscaped(src, i, '"', true, e)
		case cursor.IsDigit(ch):
			end := cursor.ScanNumber(src, i)
			e.Emit(i, end, limn.Number)
			i = end
		case cursor.IsIdentStart(ch):
			end := i + 1
			for end < n && isHyphenIdentCont(src[end]) {
				end++
			}
			kind := limn.Variable
			if cursor.HasCallParen(src, end) {
				kind = limn.Func
			}
			e.Emit(i, end, kind)
			i = end
		case ch == '^' || ch == '_' || ch == '+' || ch == '-' || ch == '=' || ch == '<' || ch == '>' || ch == '*' || ch == '/' || ch == '&' || ch == '|' || ch == '!':
			e.Emit(i, i+1, limn.Operator)
			i++
		case ch == '(' || ch == ')' || ch == '[' || ch == ']' || ch == '{' || ch == '}' || ch == ',' || ch == ';':
			e.Emit(i, i+1, limn.Punctuation)
			i++
		default:
			i++
		}
	}
	return i
}

const (
	typstMarkup uint8 = 0
	typstCode   uint8 = 1
)

func scanTypst(src string, words *limn.WordTable, e *limn.Emitter) {
	n := len(src)
	i := 0
	lineStart := true
	var stack [32]uint8
	sp := 0
	stmtCode := false
	afterHash := false
	for i < n && !e.Stopped() {
		ch := src[i]
		if ch == '\n' {
			lineStart = true
			if sp == 0 {
				stmtCode = false
			}
			afterHash = false
			i++
			continue
		}
		if ch == ' ' || ch == '\t' || ch == '\r' {
			afterHash = false
			i++
			continue
		}
		if lineStart && ch == '=' {
			j := i + 1
			for j < n && src[j] == '=' {
				j++
			}
			if j < n && (src[j] == ' ' || src[j] == '\t') {
				end := n
				if nl := strings.IndexByte(src[j:], '\n'); nl >= 0 {
					end = j + nl
				}
				e.Emit(i, end, limn.Section)
				i = end
				lineStart = false
				afterHash = false
				continue
			}
		}
		inCode := stack[sp] == typstCode || (sp == 0 && stmtCode)
		switch {
		case ch == '/' && i+1 < n && src[i+1] == '/':
			i = emitCommentEOL(src, i, e)
			lineStart = false
			afterHash = false
		case ch == '/' && i+1 < n && src[i+1] == '*':
			cur := cursor.Cursor{Src: src, Pos: i + 2}
			cur.ScanNestedComment("/*", "*/")
			cursor.EmitCommentWithTodo(src, i, cur.Pos, e)
			i = cur.Pos
			lineStart = i > 0 && src[i-1] == '\n'
			afterHash = false
		case ch == '`' && i+2 < n && src[i+1] == '`' && src[i+2] == '`':
			cur := cursor.Cursor{Src: src, Pos: i + 3}
			cur.ScanUntil("```")
			e.Emit(i, cur.Pos, limn.String)
			i = cur.Pos
			lineStart = i > 0 && src[i-1] == '\n'
			afterHash = false
		case ch == '`':
			cur := cursor.Cursor{Src: src, Pos: i + 1}
			cur.ScanUntilByte('`')
			e.Emit(i, cur.Pos, limn.String)
			i = cur.Pos
			lineStart = i > 0 && src[i-1] == '\n'
			afterHash = false
		case ch == '"':
			i = scanQuotedEscaped(src, i, '"', true, e)
			lineStart = i > 0 && src[i-1] == '\n'
			afterHash = false
		case ch == '$':
			e.Emit(i, i+1, limn.Keyword)
			i = scanTypstMath(src, i+1, e)
			if i < n && src[i] == '$' {
				e.Emit(i, i+1, limn.Keyword)
				i++
			}
			lineStart = i > 0 && src[i-1] == '\n'
			afterHash = false
		case ch == '@' && i+1 < n && cursor.IsIdentStart(src[i+1]):
			end := i + 2
			for end < n && isHyphenIdentCont(src[end]) {
				end++
			}
			e.Emit(i, end, limn.Variable)
			i = end
			lineStart = false
			afterHash = false
		case ch == '#':
			if i+1 < n && cursor.IsIdentStart(src[i+1]) {
				end := i + 2
				for end < n && isHyphenIdentCont(src[end]) {
					end++
				}
				kind := words.Lookup(src[i+1 : end])
				switch kind {
				case limn.Plain:
					kind = limn.Func
					afterHash = true
				case limn.Keyword:
					stmtCode = true
					afterHash = false
				default:
					afterHash = false
				}
				e.Emit(i, end, kind)
				i = end
			} else {
				e.Emit(i, i+1, limn.Keyword)
				i++
				afterHash = true
			}
			lineStart = false
		case ch == '(' || ch == '{':
			if inCode || afterHash {
				e.Emit(i, i+1, limn.Punctuation)
				if sp+1 < len(stack) {
					sp++
					stack[sp] = typstCode
				}
			} else if sp+1 < len(stack) {
				sp++
				stack[sp] = typstMarkup
			}
			afterHash = false
			i++
			lineStart = false
		case ch == '[':
			if inCode || afterHash {
				e.Emit(i, i+1, limn.Punctuation)
			}
			if sp+1 < len(stack) {
				sp++
				stack[sp] = typstMarkup
			}
			afterHash = false
			i++
			lineStart = false
		case ch == ')' || ch == '}' || ch == ']':
			wasCode := false
			if sp > 0 {
				wasCode = stack[sp] == typstCode
				sp--
			}
			if wasCode || stack[sp] == typstCode || (sp == 0 && stmtCode) {
				e.Emit(i, i+1, limn.Punctuation)
			}
			afterHash = false
			i++
			lineStart = false
		case ch == ';':
			if inCode {
				e.Emit(i, i+1, limn.Punctuation)
			}
			if sp == 0 {
				stmtCode = false
			}
			afterHash = false
			i++
			lineStart = false
		case cursor.IsIdentStart(ch) && (i == 0 || !isHyphenIdentCont(src[i-1])):
			end := i + 1
			for end < n && isHyphenIdentCont(src[end]) {
				end++
			}
			if inCode {
				kind := words.Lookup(src[i:end])
				if kind == limn.Plain && cursor.HasCallParen(src, end) {
					kind = limn.Func
				}
				if kind != limn.Plain {
					e.Emit(i, end, kind)
				}
			}
			afterHash = false
			i = end
			lineStart = false
		case cursor.IsDigit(ch) && (i == 0 || !isHyphenIdentCont(src[i-1])):
			end := cursor.ScanNumber(src, i)
			if end < n && src[end] == '%' {
				end++
			} else {
				for _, u := range typstUnits {
					if strings.HasPrefix(src[end:], u) && (end+len(u) >= n || !isHyphenIdentCont(src[end+len(u)])) {
						end += len(u)
						break
					}
				}
			}
			if inCode {
				e.Emit(i, end, limn.Number)
			}
			afterHash = false
			i = end
			lineStart = false
		case ch == '.' || ch == ',' || ch == ':':
			if inCode {
				e.Emit(i, i+1, limn.Punctuation)
			}
			afterHash = false
			i++
			lineStart = false
		case ch == '+' || ch == '-' || ch == '*' || ch == '/' || ch == '=' || ch == '<' || ch == '>' || ch == '!' || ch == '&' || ch == '|':
			if inCode {
				e.Emit(i, i+1, limn.Operator)
			}
			afterHash = false
			i++
			lineStart = false
		default:
			afterHash = false
			i++
			lineStart = false
		}
	}
}

func matchMermaidArrow(s string) string {
	for _, arrow := range mermaidArrows {
		if strings.HasPrefix(s, arrow) {
			return arrow
		}
	}
	return ""
}

func scanMermaid(src string, headerWords, keywords *limn.WordTable, e *limn.Emitter) {
	n := len(src)
	i := 0
	lineStart := true
	labelDepth := 0
	for i < n && !e.Stopped() {
		ch := src[i]
		if ch == '\n' {
			lineStart = true
			labelDepth = 0
			i++
			continue
		}
		if ch == ' ' || ch == '\t' || ch == '\r' {
			i++
			continue
		}
		if ch == '-' || ch == '<' || ch == '=' || ch == 'o' || ch == 'x' || ch == ':' {
			if arrow := matchMermaidArrow(src[i:]); arrow != "" {
				e.Emit(i, i+len(arrow), limn.Operator)
				i += len(arrow)
				lineStart = false
				continue
			}
		}
		switch {
		case ch == '%' && i+1 < n && src[i+1] == '%':
			i = emitCommentEOL(src, i, e)
		case ch == '"' || ch == '\'':
			i = scanQuotedEscaped(src, i, ch, false, e)
		case ch == '|':
			lineEnd := n
			if nl := strings.IndexByte(src[i+1:], '\n'); nl >= 0 {
				lineEnd = i + 1 + nl
			}
			if closeIdx := strings.IndexByte(src[i+1:lineEnd], '|'); closeIdx >= 0 {
				end := i + 1 + closeIdx + 1
				e.Emit(i, end, limn.String)
				i = end
			} else if i+1 < lineEnd {
				e.Emit(i, lineEnd, limn.String)
				i = lineEnd
			} else {
				i++
			}
		case cursor.IsIdentStart(ch):
			end := i + 1
			for end < n && isHyphenIdentCont(src[end]) {
				end++
			}
			w := src[i:end]
			if lineStart && labelDepth == 0 {
				if kind := headerWords.Lookup(w); kind != limn.Plain {
					e.Emit(i, end, kind)
					i = end
					lineStart = false
					continue
				}
			}
			if labelDepth == 0 {
				if kind := keywords.Lookup(w); kind != limn.Plain {
					e.Emit(i, end, kind)
				}
			}
			i = end
		case cursor.IsDigit(ch):
			end := cursor.ScanNumber(src, i)
			e.Emit(i, end, limn.Number)
			i = end
		case ch == '{' || ch == '(' || ch == '[':
			e.Emit(i, i+1, limn.Punctuation)
			labelDepth++
			i++
		case ch == '}' || ch == ')' || ch == ']':
			e.Emit(i, i+1, limn.Punctuation)
			if labelDepth > 0 {
				labelDepth--
			}
			i++
		case ch == '.' || ch == ',' || ch == ';' || ch == ':':
			e.Emit(i, i+1, limn.Punctuation)
			i++
		case ch == '=' || ch == '+' || ch == '-' || ch == '*' || ch == '/' || ch == '<' || ch == '>':
			e.Emit(i, i+1, limn.Operator)
			i++
		default:
			i++
		}
		lineStart = false
	}
}

// Tex returns the TeX / LaTeX grammar.
func Tex() *limn.Grammar {
	return texGram.get(func() *limn.Grammar {
		words := limn.NewWordTable(false,
			limn.WordGroup{
				Kind:  limn.Section,
				Words: "part chapter section subsection subsubsection paragraph subparagraph title",
			},
			limn.WordGroup{
				Kind:  limn.Keyword,
				Words: "documentclass documentstyle usepackage begin end newcommand renewcommand providecommand def let input include if else fi item label ref eqref pageref cite footnote caption author date maketitle",
			},
		)
		return limn.NewGrammar("tex", func(src string, e *limn.Emitter) {
			scanTex(src, &words, e)
		}, "latex")
	})
}

// Typst returns the Typst markup grammar.
func Typst() *limn.Grammar {
	return typstGram.get(func() *limn.Grammar {
		words := limn.NewWordTable(false,
			limn.WordGroup{
				Kind:  limn.Keyword,
				Words: "let set show import include if else for in while break continue return and or not as context",
			},
			limn.WordGroup{
				Kind:  limn.Constant,
				Words: "true false none auto",
			},
		)
		return limn.NewGrammar("typst", func(src string, e *limn.Emitter) {
			scanTypst(src, &words, e)
		}, "typ")
	})
}

// Mermaid returns the Mermaid diagram grammar.
func Mermaid() *limn.Grammar {
	return mermaidGram.get(func() *limn.Grammar {
		headerWords := limn.NewWordTable(false, limn.WordGroup{
			Kind:  limn.Section,
			Words: "graph flowchart sequenceDiagram classDiagram stateDiagram stateDiagram-v2 erDiagram gantt pie gitGraph journey mindmap timeline quadrantChart xychart-beta block-beta sankey-beta C4Context C4Container C4Component",
		})
		keywords := limn.NewWordTable(false, limn.WordGroup{
			Kind:  limn.Keyword,
			Words: "subgraph end direction participant actor activate deactivate note loop alt else opt par and critical break rect state class style classDef linkStyle click title section dateFormat axisFormat accTitle accDescr TB TD BT RL LR over left right of as",
		})
		return limn.NewGrammar("mermaid", func(src string, e *limn.Emitter) {
			scanMermaid(src, &headerWords, &keywords, e)
		}, "mmd")
	})
}
