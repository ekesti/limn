package limn

import "strings"

// BlockComment defines a multi-line comment delimiter pair.
type BlockComment struct {
	Open  string
	Close string
}

// InterpKind selects string interpolation syntax for a CodeSpec language.
type InterpKind uint8

const (
	InterpNone InterpKind = iota
	InterpDollarBrace
	InterpHashBrace
	InterpBackslashParen
	InterpBrace
)

// CodeSpec declaratively describes a programming language's lexical rules and
// compiles into a fast [256]uint8 jump-table scanner.
type CodeSpec struct {
	LineComments        []string
	BlockComments       []BlockComment
	NestedBlockComments bool
	TodoInComments      bool

	Quotes          string
	MultiLineQuotes string
	RawQuotes       string
	TripleQuotes    bool
	StringEscapes   bool
	Interp          InterpKind
	InterpQuotes    string

	RustStrings     bool
	MacroBang       bool
	PyPrefixes      bool
	CPreprocessor   bool
	SlashRegex      bool
	DollarVar       bool
	AtDecorator     bool
	ExtraIdentBytes string

	Keywords   string
	Types      string
	Constants  string
	ExtraWords []WordGroup
	FoldCase   bool

	// CustomChars optionally restricts Custom calls to positions starting with one
	// of these bytes. If empty and Custom is non-nil, Custom runs at every position.
	CustomChars string

	// Custom handles language-specific syntax at pos.
	// Returning newPos > pos consumes src[pos:newPos]; returning <= pos falls back to CodeSpec.
	Custom func(src string, pos int, canPrecedeRegex bool, e *Emitter) int
}

const (
	actSpace uint8 = iota + 1
	actIdent
	actDigit
	actQuote
	actComment
	actPunct
	actOper

	actSpecialFlag uint8 = 0x80
)

type compiledCodeSpec struct {
	spec         CodeSpec
	grammar      *Grammar
	words        WordTable
	actions      [256]uint8
	identStart   [256]bool
	identCont    [256]bool
	isQuote      [256]bool
	isMultiQuote [256]bool
	isRawQuote   [256]bool
	isInterpQ    [256]bool
	commentByte  [256]bool
	customByte   [256]bool
	lineFirst    [256]bool
	blockFirst   [256]bool
}

// NewCodeGrammar compiles spec into an immutable, goroutine-safe *Grammar.
func NewCodeGrammar(name string, spec CodeSpec, aliases ...string) *Grammar {
	c := compileCodeSpec(spec)
	g := NewGrammar(name, c.scan, aliases...)
	c.grammar = g
	return g
}

func compileCodeSpec(spec CodeSpec) *compiledCodeSpec {
	c := &compiledCodeSpec{
		spec: spec,
	}

	groups := make([]WordGroup, 0, 3+len(spec.ExtraWords))
	if spec.Keywords != "" {
		groups = append(groups, WordGroup{Kind: Keyword, Words: spec.Keywords})
	}
	if spec.Types != "" {
		groups = append(groups, WordGroup{Kind: Type, Words: spec.Types})
	}
	if spec.Constants != "" {
		groups = append(groups, WordGroup{Kind: Constant, Words: spec.Constants})
	}
	groups = append(groups, spec.ExtraWords...)
	c.words = NewWordTable(spec.FoldCase, groups...)

	for b := 0; b < 256; b++ {
		ch := byte(b)
		if isIdentStart(ch) {
			c.identStart[b] = true
			c.identCont[b] = true
			c.actions[b] = actIdent
		} else if isDigit(ch) {
			c.identCont[b] = true
			c.actions[b] = actDigit
		}
	}

	for i := 0; i < len(spec.ExtraIdentBytes); i++ {
		ch := spec.ExtraIdentBytes[i]
		c.identCont[ch] = true
		if ch == '$' {
			c.identStart[ch] = true
			c.actions[ch] = actIdent
		}
	}

	for _, ch := range []byte{' ', '\t', '\n', '\r'} {
		c.actions[ch] = actSpace
	}
	for _, ch := range []byte{'{', '}', '(', ')', '[', ']', '.', ',', ';', ':'} {
		c.actions[ch] = actPunct
	}
	for _, ch := range []byte{'+', '-', '*', '/', '%', '&', '|', '^', '~', '!', '=', '<', '>', '?'} {
		c.actions[ch] = actOper
	}

	for i := 0; i < len(spec.Quotes); i++ {
		q := spec.Quotes[i]
		c.isQuote[q] = true
		c.actions[q] = actQuote
	}
	for i := 0; i < len(spec.MultiLineQuotes); i++ {
		c.isMultiQuote[spec.MultiLineQuotes[i]] = true
	}
	for i := 0; i < len(spec.RawQuotes); i++ {
		c.isRawQuote[spec.RawQuotes[i]] = true
	}
	if spec.Interp != InterpNone {
		iq := spec.InterpQuotes
		if iq == "" {
			iq = spec.Quotes
		}
		for i := 0; i < len(iq); i++ {
			q := iq[i]
			if !c.isRawQuote[q] {
				c.isInterpQ[q] = true
			}
		}
	}

	for _, lc := range spec.LineComments {
		if lc != "" {
			c.lineFirst[lc[0]] = true
			c.commentByte[lc[0]] = true
			c.actions[lc[0]] |= actSpecialFlag
		}
	}
	for _, bc := range spec.BlockComments {
		if bc.Open != "" {
			c.blockFirst[bc.Open[0]] = true
			c.commentByte[bc.Open[0]] = true
			c.actions[bc.Open[0]] |= actSpecialFlag
		}
	}
	if spec.CPreprocessor {
		c.actions['#'] |= actSpecialFlag
	}
	if spec.RustStrings {
		c.actions['r'] |= actSpecialFlag
		c.actions['b'] |= actSpecialFlag
		c.actions['c'] |= actSpecialFlag
	}
	if spec.PyPrefixes {
		for _, ch := range []byte{'f', 'F', 'r', 'R', 'b', 'B', 'u', 'U'} {
			c.actions[ch] |= actSpecialFlag
		}
	}
	if spec.Custom != nil {
		if spec.CustomChars != "" {
			for i := 0; i < len(spec.CustomChars); i++ {
				ch := spec.CustomChars[i]
				c.customByte[ch] = true
				c.actions[ch] |= actSpecialFlag
			}
		} else {
			for b := 0; b < 256; b++ {
				c.customByte[b] = true
				c.actions[b] |= actSpecialFlag
			}
		}
	}

	return c
}

func (c *compiledCodeSpec) scan(src string, e *Emitter) {
	n := len(src)
	i := 0
	canPrecedeRegex := true
	afterDot := false
	lineStart := true
	checkStop := e.s.fnSeq != nil

	for i < n && (!checkStop || !e.Stopped()) {
		prev := i
		ch := src[i]
		act := c.actions[ch]

		if act >= actSpecialFlag {
			if c.customByte[ch] {
				if next := c.spec.Custom(src, i, canPrecedeRegex, e); next > i {
					i = next
					lineStart = false
					afterDot = false
					canPrecedeRegex = false
					continue
				}
			}

			// C/C++/C# preprocessor line at start of line (only leading horizontal whitespace allowed).
			if lineStart && c.spec.CPreprocessor && ch == '#' {
				i = c.scanPreprocessor(src, i, e)
				lineStart = false
				afterDot = false
				canPrecedeRegex = true
				continue
			}

			// Comments take priority over operators and identifiers (e.g. //, /*, #, --).
			if c.commentByte[ch] {
				if next, ok := c.tryComment(src, i, e); ok {
					i = next
					lineStart = false
					continue
				}
			}

			// Rust raw/byte strings: r"...", r#"..."#, b"...", br#"..."#, c"...", cr#"..."#.
			if c.spec.RustStrings && (ch == 'r' || ch == 'b' || ch == 'c') && i+1 < n {
				if next, ok := c.tryRustString(src, i, e); ok {
					i = next
					lineStart = false
					afterDot = false
					canPrecedeRegex = false
					continue
				}
			}

			// Python prefixed strings: f"...", r'...', rb"""...""", etc.
			if c.spec.PyPrefixes && isPyStringPrefix(ch) {
				if next, ok := c.tryPyString(src, i, e); ok {
					i = next
					lineStart = false
					afterDot = false
					canPrecedeRegex = false
					continue
				}
			}

			act &= 0x7f
		}

		switch act {
		case actSpace:
			for i < n {
				b := src[i]
				if b == '\n' {
					lineStart = true
					i++
					continue
				}
				if b == ' ' || b == '\t' || b == '\r' {
					i++
					continue
				}
				break
			}
			continue

		case actQuote:
			if c.spec.RustStrings && ch == '\'' {
				i = c.scanRustLifetimeOrChar(src, i, e)
			} else {
				i = c.scanString(src, i, e)
			}
			lineStart = false
			afterDot = false
			canPrecedeRegex = false

		case actDigit:
			end := scanCodeNumber(src, i)
			e.Emit(i, end, Number)
			i = end
			lineStart = false
			afterDot = false
			canPrecedeRegex = false

		case actIdent:
			start := i
			i++
			for i < n && c.identCont[src[i]] {
				i++
			}
			if c.spec.MacroBang && i < n && src[i] == '!' && (i+1 >= n || src[i+1] != '=') {
				i++
				e.Emit(start, i, Func)
				lineStart = false
				afterDot = false
				canPrecedeRegex = false
				continue
			}
			w := src[start:i]
			kind := c.classifyWord(src, i, w, afterDot)
			if kind != Plain {
				e.Emit(start, i, kind)
			}
			lineStart = false
			afterDot = false
			if c.spec.SlashRegex {
				canPrecedeRegex = canKeywordPrecedeRegex(w, kind)
			}

		case actPunct:
			if ch == '.' && i+1 < n && isDigit(src[i+1]) && !afterDot {
				end := scanCodeNumber(src, i)
				e.Emit(i, end, Number)
				i = end
				afterDot = false
				canPrecedeRegex = false
				lineStart = false
				continue
			}
			start := i
			i++
			for i < n && c.actions[src[i]] == actPunct && src[i] != '.' {
				i++
			}
			e.Emit(start, i, Punctuation)
			lastPunct := src[i-1]
			afterDot = (i-start == 1 && lastPunct == '.')
			canPrecedeRegex = lastPunct != ')' && lastPunct != ']'
			lineStart = false

		case actOper:
			if ch == '/' && c.spec.SlashRegex && canPrecedeRegex {
				if next, ok := c.trySlashRegex(src, i, e); ok {
					i = next
					lineStart = false
					afterDot = false
					canPrecedeRegex = false
					continue
				}
			}
			start := i
			i++
			for i < n && c.actions[src[i]] == actOper {
				i++
			}
			e.Emit(start, i, Operator)
			op := src[start:i]
			canPrecedeRegex = op != "++" && op != "--"
			afterDot = false
			lineStart = false

		default:
			if c.spec.DollarVar && ch == '$' && i+1 < n && isIdentStart(src[i+1]) {
				start := i
				i += 2
				for i < n && c.identCont[src[i]] {
					i++
				}
				e.Emit(start, i, Variable)
				canPrecedeRegex = false
				afterDot = false
				lineStart = false
				continue
			}
			if c.spec.AtDecorator && ch == '@' && i+1 < n && isIdentStart(src[i+1]) {
				start := i
				i += 2
				for i < n && c.identCont[src[i]] {
					i++
				}
				e.Emit(start, i, Variable)
				canPrecedeRegex = false
				afterDot = false
				lineStart = false
				continue
			}
			i++
			lineStart = false
			afterDot = false
		}

		// Guarantee strict forward progress on every iteration.
		if i <= prev {
			i = prev + 1
		}
	}
}

func (c *compiledCodeSpec) tryComment(src string, pos int, e *Emitter) (int, bool) {
	ch := src[pos]
	if c.lineFirst[ch] {
		for _, open := range c.spec.LineComments {
			if strings.HasPrefix(src[pos:], open) {
				end := pos + len(open)
				if nl := strings.IndexByte(src[end:], '\n'); nl >= 0 {
					end += nl
				} else {
					end = len(src)
				}
				if c.spec.TodoInComments {
					EmitCommentWithTodo(src, pos, end, e)
				} else {
					e.Emit(pos, end, Comment)
				}
				return end, true
			}
		}
	}
	if c.blockFirst[ch] {
		for _, bc := range c.spec.BlockComments {
			if strings.HasPrefix(src[pos:], bc.Open) {
				cur := Cursor{Src: src, Pos: pos + len(bc.Open)}
				if c.spec.NestedBlockComments {
					cur.ScanNestedComment(bc.Open, bc.Close)
				} else {
					cur.ScanUntil(bc.Close)
				}
				if c.spec.TodoInComments {
					EmitCommentWithTodo(src, pos, cur.Pos, e)
				} else {
					e.Emit(pos, cur.Pos, Comment)
				}
				return cur.Pos, true
			}
		}
	}
	return pos, false
}

func (c *compiledCodeSpec) scanPreprocessor(src string, pos int, e *Emitter) int {
	end := pos + 1
	if nl := strings.IndexByte(src[end:], '\n'); nl >= 0 {
		end += nl
	} else {
		end = len(src)
	}
	// Handle backslash line continuations.
	for end < len(src) && end > pos && src[end-1] == '\\' {
		nextNL := strings.IndexByte(src[end+1:], '\n')
		if nextNL < 0 {
			end = len(src)
			break
		}
		end = end + 1 + nextNL
	}

	cur := pos + 1
	for cur < end && (src[cur] == ' ' || src[cur] == '\t') {
		cur++
	}
	kwStart := cur
	for cur < end && isIdentCont(src[cur]) {
		cur++
	}
	if cur > kwStart {
		e.Emit(pos, cur, Keyword)
		if src[kwStart:cur] == "include" {
			rest := cur
			for rest < end && (src[rest] == ' ' || src[rest] == '\t') {
				rest++
			}
			if rest < end && src[rest] == '<' {
				if closeIdx := strings.IndexByte(src[rest:end], '>'); closeIdx >= 0 {
					e.Emit(rest, rest+closeIdx+1, String)
					return end
				}
			}
		}
	} else {
		e.Emit(pos, pos+1, Keyword)
	}
	if cur < end {
		// Highlight comments or strings in the directive remainder if any.
		e.EmbedGrammar(src, cur, end, c.grammar, Plain)
	}
	return end
}

func (c *compiledCodeSpec) classifyWord(src string, end int, w string, afterDot bool) TokenKind {
	if afterDot {
		if hasCallParen(src, end) {
			return Func
		}
		return Property
	}
	if kind := c.words.Lookup(w); kind != Plain {
		return kind
	}
	if hasCallParen(src, end) {
		return Func
	}
	if w[0] >= 'A' && w[0] <= 'Z' {
		return classifyUpper(w)
	}
	return Plain
}

func classifyUpper(w string) TokenKind {
	for i := 1; i < len(w); i++ {
		if w[i] >= 'a' && w[i] <= 'z' {
			return Type
		}
	}
	if len(w) >= 2 && isAllCapsIdent(w) {
		return Constant
	}
	return Plain
}

func isAllCapsIdent(w string) bool {
	hasUpper := false
	for i := 0; i < len(w); i++ {
		b := w[i]
		if b >= 'A' && b <= 'Z' {
			hasUpper = true
			continue
		}
		if (b >= '0' && b <= '9') || b == '_' {
			continue
		}
		return false
	}
	return hasUpper
}

func hasCallParen(src string, pos int) bool {
	for pos < len(src) && (src[pos] == ' ' || src[pos] == '\t') {
		pos++
	}
	return pos < len(src) && src[pos] == '('
}

func canKeywordPrecedeRegex(w string, kind TokenKind) bool {
	if kind == Keyword {
		switch w {
		case "this", "super", "debugger":
			return false
		}
		return true
	}
	return false
}

func (c *compiledCodeSpec) scanString(src string, pos int, e *Emitter) int {
	q := src[pos]
	n := len(src)

	if c.spec.TripleQuotes && pos+2 < n && src[pos+1] == q && src[pos+2] == q {
		return c.scanDelimitedString(src, pos, pos+3, src[pos:pos+3], true, c.isRawQuote[q], c.isInterpQ[q], InterpNone, e)
	}
	return c.scanDelimitedString(src, pos, pos+1, src[pos:pos+1], c.isMultiQuote[q], c.isRawQuote[q], c.isInterpQ[q], InterpNone, e)
}

func (c *compiledCodeSpec) scanDelimitedString(
	src string,
	start int,
	bodyPos int,
	closeDelim string,
	multiline bool,
	raw bool,
	allowInterp bool,
	interpOverride InterpKind,
	e *Emitter,
) int {
	n := len(src)
	i := bodyPos
	segStart := start
	interp := c.spec.Interp
	if interpOverride != InterpNone {
		interp = interpOverride
	}
	if !allowInterp {
		interp = InterpNone
	}

	if raw && !allowInterp {
		if idx := strings.Index(src[i:], closeDelim); idx >= 0 {
			end := i + idx + len(closeDelim)
			if !multiline {
				if nl := strings.IndexByte(src[i:i+idx], '\n'); nl >= 0 {
					end = i + nl
				}
			}
			e.Emit(start, end, String)
			return end
		}
		end := n
		if !multiline {
			if nl := strings.IndexByte(src[i:], '\n'); nl >= 0 {
				end = i + nl
			}
		}
		e.Emit(start, end, String)
		return end
	}

	for i < n {
		ch := src[i]
		if ch == '\n' && !multiline {
			e.Emit(segStart, i, String)
			return i
		}
		if len(closeDelim) == 1 {
			if ch == closeDelim[0] {
				i++
				e.Emit(segStart, i, String)
				return i
			}
		} else if strings.HasPrefix(src[i:], closeDelim) {
			i += len(closeDelim)
			e.Emit(segStart, i, String)
			return i
		}

		if ch == '\\' && !raw {
			if interp == InterpBackslashParen && i+1 < n && src[i+1] == '(' {
				if i > segStart {
					e.Emit(segStart, i, String)
				}
				e.Emit(i, i+2, Punctuation)
				cur := Cursor{Src: src, Pos: i + 2}
				closed := cur.ScanBalanced('(', ')', true)
				exprEnd := cur.Pos
				if closed {
					exprEnd--
				}
				e.EmbedGrammar(src, i+2, exprEnd, c.grammar, Plain)
				if closed {
					e.Emit(exprEnd, cur.Pos, Punctuation)
				}
				i = cur.Pos
				segStart = i
				continue
			}

			escEnd := scanEscape(src, i)
			if c.spec.StringEscapes {
				if i > segStart {
					e.Emit(segStart, i, String)
				}
				e.Emit(i, escEnd, Escape)
				segStart = escEnd
			}
			i = escEnd
			continue
		}

		if interp != InterpNone {
			if (interp == InterpDollarBrace && ch == '$' && i+1 < n && src[i+1] == '{') ||
				(interp == InterpHashBrace && ch == '#' && i+1 < n && src[i+1] == '{') {
				if i > segStart {
					e.Emit(segStart, i, String)
				}
				e.Emit(i, i+2, Punctuation)
				cur := Cursor{Src: src, Pos: i + 2}
				closed := cur.ScanBalanced('{', '}', true)
				exprEnd := cur.Pos
				if closed {
					exprEnd--
				}
				e.EmbedGrammar(src, i+2, exprEnd, c.grammar, Plain)
				if closed {
					e.Emit(exprEnd, cur.Pos, Punctuation)
				}
				i = cur.Pos
				segStart = i
				continue
			}
			if interp == InterpBrace && ch == '{' {
				if i+1 < n && src[i+1] == '{' {
					if i > segStart {
						e.Emit(segStart, i, String)
					}
					e.Emit(i, i+2, Escape)
					i += 2
					segStart = i
					continue
				}
				if i > segStart {
					e.Emit(segStart, i, String)
				}
				e.Emit(i, i+1, Punctuation)
				cur := Cursor{Src: src, Pos: i + 1}
				closed := cur.ScanBalanced('{', '}', true)
				exprEnd := cur.Pos
				if closed {
					exprEnd--
				}
				e.EmbedGrammar(src, i+1, exprEnd, c.grammar, Plain)
				if closed {
					e.Emit(exprEnd, cur.Pos, Punctuation)
				}
				i = cur.Pos
				segStart = i
				continue
			}
			if interp == InterpBrace && ch == '}' && i+1 < n && src[i+1] == '}' {
				if i > segStart {
					e.Emit(segStart, i, String)
				}
				e.Emit(i, i+2, Escape)
				i += 2
				segStart = i
				continue
			}
		}

		i++
	}

	e.Emit(segStart, n, String)
	return n
}

func scanEscape(src string, pos int) int {
	n := len(src)
	if pos+1 >= n {
		return n
	}
	next := src[pos+1]
	switch next {
	case 'x':
		end := pos + 2
		for end < n && end < pos+4 && isHexDigit(src[end]) {
			end++
		}
		return end
	case 'u':
		end := pos + 2
		if end < n && src[end] == '{' {
			end++
			for end < n && src[end] != '}' && src[end] != '\n' {
				end++
			}
			if end < n && src[end] == '}' {
				end++
			}
			return end
		}
		for end < n && end < pos+6 && isHexDigit(src[end]) {
			end++
		}
		return end
	case 'U':
		end := pos + 2
		for end < n && end < pos+10 && isHexDigit(src[end]) {
			end++
		}
		return end
	case '0', '1', '2', '3', '4', '5', '6', '7':
		end := pos + 2
		for end < n && end < pos+4 && src[end] >= '0' && src[end] <= '7' {
			end++
		}
		return end
	default:
		return pos + 2
	}
}

func (c *compiledCodeSpec) tryRustString(src string, pos int, e *Emitter) (int, bool) {
	n := len(src)
	p := pos
	switch src[p] {
	case 'b', 'c':
		p++
		if p < n && src[p] == 'r' {
			p++
		}
	case 'r':
		p++
	}
	if p >= n {
		return pos, false
	}
	// Normal b"..." or c"..."
	if src[pos] != 'r' && (p == pos+1) && src[p] == '"' {
		end := c.scanDelimitedString(src, pos, p+1, `"`, true, false, false, InterpNone, e)
		return end, true
	}
	// Raw r"...", r#"..."#, br#"..."#, cr#"..."#
	if src[p] == '"' {
		end := c.scanDelimitedString(src, pos, p+1, `"`, true, true, false, InterpNone, e)
		return end, true
	}
	if src[p] == '#' {
		hashes := 0
		for p < n && src[p] == '#' {
			hashes++
			p++
		}
		if p < n && src[p] == '"' {
			i := p + 1
			for i < n {
				if idx := strings.IndexByte(src[i:], '"'); idx >= 0 {
					qPos := i + idx + 1
					if qPos+hashes <= n {
						match := true
						for k := 0; k < hashes; k++ {
							if src[qPos+k] != '#' {
								match = false
								break
							}
						}
						if match {
							end := qPos + hashes
							e.Emit(pos, end, String)
							return end, true
						}
					}
					i = qPos
					continue
				}
				break
			}
			e.Emit(pos, n, String)
			return n, true
		}
	}
	return pos, false
}

func (c *compiledCodeSpec) scanRustLifetimeOrChar(src string, pos int, e *Emitter) int {
	n := len(src)
	if pos+1 >= n {
		e.Emit(pos, n, Punctuation)
		return n
	}
	next := src[pos+1]
	// Char literal with escape: '\n', '\x41', '\u{...}', '\''
	if next == '\\' {
		escEnd := scanEscape(src, pos+1)
		if escEnd < n && src[escEnd] == '\'' {
			end := escEnd + 1
			if c.spec.StringEscapes {
				e.Emit(pos, pos+1, String)
				e.Emit(pos+1, escEnd, Escape)
				e.Emit(escEnd, end, String)
			} else {
				e.Emit(pos, end, String)
			}
			return end
		}
		return c.scanDelimitedString(src, pos, pos+1, `'`, false, false, false, InterpNone, e)
	}
	// Single-rune char literal like 'a' or '中' (up to 4 UTF-8 bytes before closing ').
	for k := 1; k <= 4 && pos+1+k < n; k++ {
		if src[pos+1+k] == '\n' {
			break
		}
		if src[pos+1+k] == '\'' {
			end := pos + 2 + k
			e.Emit(pos, end, String)
			return end
		}
	}
	// Rust lifetime or loop label: 'a, 'static, '_
	if isIdentStart(next) {
		end := pos + 2
		for end < n && isIdentCont(src[end]) {
			end++
		}
		if src[pos+1:end] == "static" {
			e.Emit(pos, end, Keyword)
		} else {
			e.Emit(pos, end, Type)
		}
		return end
	}
	e.Emit(pos, pos+1, Punctuation)
	return pos + 1
}

func isPyStringPrefix(ch byte) bool {
	switch ch {
	case 'f', 'F', 'r', 'R', 'b', 'B', 'u', 'U':
		return true
	}
	return false
}

func (c *compiledCodeSpec) tryPyString(src string, pos int, e *Emitter) (int, bool) {
	n := len(src)
	p := pos
	isF := false
	isR := false

	for p < n && p < pos+2 && isPyStringPrefix(src[p]) {
		switch src[p] {
		case 'f', 'F':
			isF = true
		case 'r', 'R':
			isR = true
		}
		p++
	}
	if p >= n || (src[p] != '\'' && src[p] != '"') {
		return pos, false
	}
	q := src[p]
	triple := p+2 < n && src[p+1] == q && src[p+2] == q
	bodyStart := p + 1
	closeDelim := src[p : p+1]
	if triple {
		bodyStart = p + 3
		closeDelim = src[p : p+3]
	}
	interp := InterpNone
	if isF {
		interp = InterpBrace
	}
	end := c.scanDelimitedString(src, pos, bodyStart, closeDelim, triple, isR, isF, interp, e)
	return end, true
}

func (c *compiledCodeSpec) trySlashRegex(src string, pos int, e *Emitter) (int, bool) {
	n := len(src)
	i := pos + 1
	if i >= n || src[i] == '/' || src[i] == '*' || src[i] == '\n' {
		return pos, false
	}
	inClass := false
	for i < n {
		ch := src[i]
		if ch == '\n' {
			return pos, false
		}
		if ch == '\\' {
			i += 2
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
			i++
			for i < n && isRegexFlag(src[i]) {
				i++
			}
			// Delegate interior to "regex" grammar if registered, else emit String with Escape.
			e.Embed(src, pos, i, "regex", String)
			return i, true
		}
		i++
	}
	return pos, false
}

func isRegexFlag(ch byte) bool {
	switch ch {
	case 'd', 'g', 'i', 'm', 's', 'u', 'v', 'y':
		return true
	}
	return false
}

func scanCodeNumber(src string, pos int) int {
	n := len(src)
	i := pos
	if i+1 < n && src[i] == '0' {
		switch src[i+1] {
		case 'x', 'X':
			i += 2
			for i < n && (isHexDigit(src[i]) || src[i] == '_') {
				i++
			}
			return scanNumSuffix(src, i)
		case 'b', 'B':
			i += 2
			for i < n && (src[i] == '0' || src[i] == '1' || src[i] == '_') {
				i++
			}
			return scanNumSuffix(src, i)
		case 'o', 'O':
			i += 2
			for i < n && ((src[i] >= '0' && src[i] <= '7') || src[i] == '_') {
				i++
			}
			return scanNumSuffix(src, i)
		}
	}

	if src[i] == '.' {
		i++
		for i < n && (isDigit(src[i]) || src[i] == '_') {
			i++
		}
	} else {
		for i < n && (isDigit(src[i]) || src[i] == '_') {
			i++
		}
		// Decimal fraction: stop cleanly before `..` range operator (e.g. `0..10`).
		if i+1 < n && src[i] == '.' && src[i+1] != '.' && isDigit(src[i+1]) {
			i++
			for i < n && (isDigit(src[i]) || src[i] == '_') {
				i++
			}
		}
	}

	if i < n && (src[i] == 'e' || src[i] == 'E') {
		j := i + 1
		if j < n && (src[j] == '+' || src[j] == '-') {
			j++
		}
		if j < n && isDigit(src[j]) {
			i = j
			for i < n && (isDigit(src[i]) || src[i] == '_') {
				i++
			}
		}
	}

	return scanNumSuffix(src, i)
}

func scanNumSuffix(src string, pos int) int {
	n := len(src)
	if pos < n && (src[pos] == 'n' || src[pos] == 'i' || src[pos] == 'u' || src[pos] == 'f' || src[pos] == 'l' || src[pos] == 'L') {
		pos++
		for pos < n && isDigit(src[pos]) {
			pos++
		}
	}
	return pos
}
