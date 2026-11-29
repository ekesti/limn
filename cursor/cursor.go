package cursor

import (
	"strings"
	"unicode/utf8"

	"github.com/ekesti/limn"
)

// IsIdentStart reports whether c can start a standard ASCII or UTF-8 identifier.
func IsIdentStart(c byte) bool {
	return (c >= 'a' && c <= 'z') || (c >= 'A' && c <= 'Z') || c == '_' || c >= 0x80
}

// IsIdentCont reports whether c can continue a standard ASCII or UTF-8 identifier.
func IsIdentCont(c byte) bool {
	return (c >= 'a' && c <= 'z') || (c >= 'A' && c <= 'Z') || (c >= '0' && c <= '9') || c == '_' || c >= 0x80
}

// IsDigit reports whether c is an ASCII decimal digit.
func IsDigit(c byte) bool {
	return c >= '0' && c <= '9'
}

// IsHexDigit reports whether c is an ASCII hexadecimal digit.
func IsHexDigit(c byte) bool {
	return (c >= '0' && c <= '9') || (c >= 'a' && c <= 'f') || (c >= 'A' && c <= 'F')
}

// Cursor is a zero-allocation byte scanner over a source string.
// Designed as a value type to stay on the stack in tight scanning loops.
type Cursor struct {
	Src string
	Pos int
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

// HasPrefix reports whether Src[Pos:] starts with prefix.
func (c *Cursor) HasPrefix(prefix string) bool {
	return len(c.Src)-c.Pos >= len(prefix) && c.Src[c.Pos:c.Pos+len(prefix)] == prefix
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
	for c.Pos < len(c.Src) {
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
	return false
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
func EmitCommentWithTodo(src string, start, end int, e *limn.Emitter) {
	if start >= end {
		return
	}
	cur := start
	for i := start; i < end; i++ {
		ch := src[i]
		if ch < 'B' || ch > 'X' {
			continue
		}
		if i > start && IsIdentCont(src[i-1]) {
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
		if after < end && IsIdentCont(src[after]) {
			continue
		}
		if i > cur {
			e.Emit(cur, i, limn.Comment)
		}
		e.Emit(i, after, limn.Error)
		cur = after
		i = after - 1
	}
	if cur < end {
		e.Emit(cur, end, limn.Comment)
	}
}

func scanNumSuffix(src string, pos int) int {
	n := len(src)
	if pos < n && (src[pos] == 'n' || src[pos] == 'i' || src[pos] == 'u' || src[pos] == 'f' || src[pos] == 'l' || src[pos] == 'L') {
		pos++
		for pos < n && IsDigit(src[pos]) {
			pos++
		}
	}
	return pos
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
			for i < n && (IsHexDigit(src[i]) || src[i] == '_') {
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
		for i < n && (IsDigit(src[i]) || src[i] == '_') {
			i++
		}
	} else {
		for i < n && (IsDigit(src[i]) || src[i] == '_') {
			i++
		}
		if i+1 < n && src[i] == '.' && IsDigit(src[i+1]) {
			i++
			for i < n && (IsDigit(src[i]) || src[i] == '_') {
				i++
			}
		}
	}

	if i < n && (src[i] == 'e' || src[i] == 'E') {
		j := i + 1
		if j < n && (src[j] == '+' || src[j] == '-') {
			j++
		}
		if j < n && IsDigit(src[j]) {
			i = j
			for i < n && (IsDigit(src[i]) || src[i] == '_') {
				i++
			}
		}
	}

	return scanNumSuffix(src, i)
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
		for end < n && end < pos+4 && IsHexDigit(src[end]) {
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
		for end < n && end < pos+6 && IsHexDigit(src[end]) {
			end++
		}
		return end
	case 'U':
		end := pos + 2
		for end < n && end < pos+10 && IsHexDigit(src[end]) {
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
		if src[pos+1] < 0x80 {
			return pos + 2
		}
		_, size := utf8.DecodeRuneInString(src[pos+1:])
		return pos + 1 + size
	}
}

// HasCallParen reports whether the next non-horizontal-whitespace byte at pos is '('.
func HasCallParen(src string, pos int) bool {
	for pos < len(src) && (src[pos] == ' ' || src[pos] == '\t') {
		pos++
	}
	return pos < len(src) && src[pos] == '('
}
