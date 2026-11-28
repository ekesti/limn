package limn

import "strings"

// Cursor is a zero-allocation byte scanner over a source string.
// Designed as a value type to stay on the stack in tight scanning loops.
type Cursor struct {
	Src string
	Pos int
}

// NewCursor creates a Cursor positioned at the start of src.
func NewCursor(src string) Cursor {
	return Cursor{Src: src}
}

// EOF reports whether Pos has reached or passed the end of Src.
func (c *Cursor) EOF() bool {
	return c.Pos >= len(c.Src)
}

// Peek returns the byte at Pos, or 0 at EOF.
func (c *Cursor) Peek() byte {
	if c.Pos >= len(c.Src) {
		return 0
	}
	return c.Src[c.Pos]
}

// PeekAt returns the byte at Pos+offset, or 0 if out of bounds.
func (c *Cursor) PeekAt(offset int) byte {
	idx := c.Pos + offset
	if idx < 0 || idx >= len(c.Src) {
		return 0
	}
	return c.Src[idx]
}

// Advance moves Pos forward by n bytes, clamped to len(Src).
func (c *Cursor) Advance(n int) {
	c.Pos += n
	if c.Pos > len(c.Src) {
		c.Pos = len(c.Src)
	}
}

// HasPrefix reports whether Src[Pos:] starts with prefix.
func (c *Cursor) HasPrefix(prefix string) bool {
	return len(c.Src)-c.Pos >= len(prefix) && c.Src[c.Pos:c.Pos+len(prefix)] == prefix
}

// HasPrefixFold reports whether Src[Pos:] starts with ASCII case-insensitive prefix.
func (c *Cursor) HasPrefixFold(prefix string) bool {
	if len(c.Src)-c.Pos < len(prefix) {
		return false
	}
	for i := 0; i < len(prefix); i++ {
		a := c.Src[c.Pos+i]
		b := prefix[i]
		if a == b {
			continue
		}
		if a >= 'A' && a <= 'Z' {
			a += 'a' - 'A'
		}
		if b >= 'A' && b <= 'Z' {
			b += 'a' - 'A'
		}
		if a != b {
			return false
		}
	}
	return true
}

// SkipSpaces skips horizontal whitespace (' ' and '\t').
func (c *Cursor) SkipSpaces() {
	for c.Pos < len(c.Src) && (c.Src[c.Pos] == ' ' || c.Src[c.Pos] == '\t') {
		c.Pos++
	}
}

// SkipWhitespace skips ASCII whitespace (' ', '\t', '\n', '\r').
func (c *Cursor) SkipWhitespace() {
	for c.Pos < len(c.Src) {
		switch c.Src[c.Pos] {
		case ' ', '\t', '\n', '\r':
			c.Pos++
		default:
			return
		}
	}
}

// SkipLine advances Pos to the next '\n' (without consuming '\n') or EOF using SIMD IndexByte.
func (c *Cursor) SkipLine() {
	if c.Pos >= len(c.Src) {
		return
	}
	if idx := strings.IndexByte(c.Src[c.Pos:], '\n'); idx >= 0 {
		c.Pos += idx
		return
	}
	c.Pos = len(c.Src)
}

// ScanUntil advances Pos past the next occurrence of delim, or to EOF if absent.
// Returns true if delim was found.
func (c *Cursor) ScanUntil(delim string) bool {
	if c.Pos >= len(c.Src) {
		return false
	}
	if idx := strings.Index(c.Src[c.Pos:], delim); idx >= 0 {
		c.Pos += idx + len(delim)
		return true
	}
	c.Pos = len(c.Src)
	return false
}

// ScanUntilByte advances Pos past the next occurrence of b, or to EOF if absent.
func (c *Cursor) ScanUntilByte(b byte) bool {
	if c.Pos >= len(c.Src) {
		return false
	}
	if idx := strings.IndexByte(c.Src[c.Pos:], b); idx >= 0 {
		c.Pos += idx + 1
		return true
	}
	c.Pos = len(c.Src)
	return false
}

// ScanQuoted scans a string starting at Pos (which must point to quote).
// Supports backslash escapes (unless raw is true) and single-line or multiline strings.
func (c *Cursor) ScanQuoted(quote byte, multiline, raw bool) {
	if c.Pos >= len(c.Src) || c.Src[c.Pos] != quote {
		return
	}
	c.Pos++
	if raw && multiline {
		c.ScanUntilByte(quote)
		return
	}
	for c.Pos < len(c.Src) {
		ch := c.Src[c.Pos]
		if ch == quote {
			c.Pos++
			return
		}
		if ch == '\n' && !multiline {
			return
		}
		if ch == '\\' && !raw {
			c.Pos++
			if c.Pos < len(c.Src) {
				if c.Src[c.Pos] == '\n' && !multiline {
					return
				}
				c.Pos++
			}
			continue
		}
		c.Pos++
	}
}

// ScanBalanced scans a delimited region starting at open (already at or before Pos)
// tracking nesting depth of open/close bytes, respecting quotes and line escapes if any.
// Pos should point right after the initial open byte when called, with initial depth=1.
func (c *Cursor) ScanBalanced(open, close byte, handleQuotes bool) bool {
	depth := 1
	for c.Pos < len(c.Src) && depth > 0 {
		ch := c.Src[c.Pos]
		switch ch {
		case open:
			depth++
			c.Pos++
		case close:
			depth--
			c.Pos++
			if depth == 0 {
				return true
			}
		case '"', '\'', '`':
			if handleQuotes {
				c.ScanQuoted(ch, ch == '`', ch == '`')
			} else {
				c.Pos++
			}
		default:
			c.Pos++
		}
	}
	return depth == 0
}

// ScanIdent consumes a standard identifier [A-Za-z_][A-Za-z0-9_]* (including non-ASCII bytes >= 0x80).
func (c *Cursor) ScanIdent() (start, end int) {
	start = c.Pos
	for c.Pos < len(c.Src) && isIdentCont(c.Src[c.Pos]) {
		c.Pos++
	}
	return start, c.Pos
}

// ScanNestedComment scans a nested block comment starting after the opening open delimiter.
func (c *Cursor) ScanNestedComment(open, close string) {
	depth := 1
	for c.Pos < len(c.Src) && depth > 0 {
		closeIdx := strings.Index(c.Src[c.Pos:], close)
		if closeIdx < 0 {
			c.Pos = len(c.Src)
			return
		}
		if openIdx := strings.Index(c.Src[c.Pos:c.Pos+closeIdx], open); openIdx >= 0 {
			depth++
			c.Pos += openIdx + len(open)
			continue
		}
		depth--
		c.Pos += closeIdx + len(close)
	}
}

// EmitCommentWithTodo emits a comment span [start, end) while highlighting
// standalone TODO, FIXME, BUG, XXX, and HACK markers as Error tokens.
func EmitCommentWithTodo(src string, start, end int, e *Emitter) {
	if start >= end {
		return
	}
	cur := start
	for i := start; i < end; i++ {
		ch := src[i]
		if ch < 'B' || ch > 'X' {
			continue
		}
		if i > start && isIdentCont(src[i-1]) {
			continue
		}
		var kwLen int
		switch ch {
		case 'T':
			if i+4 <= end && src[i:i+4] == "TODO" {
				kwLen = 4
			}
		case 'F':
			if i+5 <= end && src[i:i+5] == "FIXME" {
				kwLen = 5
			}
		case 'B':
			if i+3 <= end && src[i:i+3] == "BUG" {
				kwLen = 3
			}
		case 'X':
			if i+3 <= end && src[i:i+3] == "XXX" {
				kwLen = 3
			}
		case 'H':
			if i+4 <= end && src[i:i+4] == "HACK" {
				kwLen = 4
			}
		}
		if kwLen == 0 {
			continue
		}
		after := i + kwLen
		if after < end && isIdentCont(src[after]) {
			continue
		}
		if i > cur {
			e.Emit(cur, i, Comment)
		}
		e.Emit(i, after, Error)
		cur = after
		i = after - 1
	}
	if cur < end {
		e.Emit(cur, end, Comment)
	}
}

func isIdentStart(c byte) bool {
	return (c >= 'a' && c <= 'z') || (c >= 'A' && c <= 'Z') || c == '_' || c >= 0x80
}

func isIdentCont(c byte) bool {
	return (c >= 'a' && c <= 'z') || (c >= 'A' && c <= 'Z') || (c >= '0' && c <= '9') || c == '_' || c >= 0x80
}

func isDigit(c byte) bool {
	return c >= '0' && c <= '9'
}

func isHexDigit(c byte) bool {
	return (c >= '0' && c <= '9') || (c >= 'a' && c <= 'f') || (c >= 'A' && c <= 'F')
}

// ScanNumber scans a numeric literal (decimal, 0x/0b/0o, leading-dot float,
// exponent, numeric suffix) starting at pos, stopping before a ".." range operator.
func ScanNumber(src string, pos int) int {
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

	if i < n && src[i] == '.' {
		i++
		for i < n && (isDigit(src[i]) || src[i] == '_') {
			i++
		}
	} else {
		for i < n && (isDigit(src[i]) || src[i] == '_') {
			i++
		}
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

// ScanEscape scans a backslash escape sequence starting at '\\' in src[pos:].
func ScanEscape(src string, pos int) int {
	n := len(src)
	if pos+1 >= n {
		return n
	}
	switch src[pos+1] {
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

// HasCallParen reports whether the next non-horizontal-whitespace byte at pos is '('.
func HasCallParen(src string, pos int) bool {
	for pos < len(src) && (src[pos] == ' ' || src[pos] == '\t') {
		pos++
	}
	return pos < len(src) && src[pos] == '('
}

// ClassifyUpper classifies an uppercase-starting identifier as Type (mixed case like MyStruct)
// or Constant (all-caps like MAX_SIZE, len >= 2). Returns Plain otherwise.
func ClassifyUpper(w string) TokenKind {
	if len(w) == 0 || w[0] < 'A' || w[0] > 'Z' {
		return Plain
	}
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
