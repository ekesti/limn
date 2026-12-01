package vm

import (
	"strings"
	"unicode/utf8"

	"github.com/ekesti/limn"
)

func isIdentCont(c byte) bool {
	return (c >= 'a' && c <= 'z') || (c >= 'A' && c <= 'Z') || (c >= '0' && c <= '9') || c == '_' || c >= 0x80
}

func isDigit(c byte) bool {
	return c >= '0' && c <= '9'
}

func isHexDigit(c byte) bool {
	return (c >= '0' && c <= '9') || (c >= 'a' && c <= 'f') || (c >= 'A' && c <= 'F')
}

type scanCursor struct {
	src string
	pos int
}

func (c *scanCursor) scanUntilByte(b byte) bool {
	if c.pos >= len(c.src) {
		return false
	}
	if idx := strings.IndexByte(c.src[c.pos:], b); idx >= 0 {
		c.pos += idx + 1
		return true
	}
	c.pos = len(c.src)
	return false
}

func (c *scanCursor) scanQuoted(quote byte, multiline, raw bool) {
	if c.pos >= len(c.src) || c.src[c.pos] != quote {
		return
	}
	c.pos++
	if raw && multiline {
		c.scanUntilByte(quote)
		return
	}
	for c.pos < len(c.src) {
		ch := c.src[c.pos]
		if ch == quote {
			c.pos++
			return
		}
		if ch == '\n' && !multiline {
			return
		}
		if ch == '\\' && !raw {
			c.pos++
			if c.pos < len(c.src) {
				if c.src[c.pos] == '\n' && !multiline {
					return
				}
				c.pos++
			}
			continue
		}
		c.pos++
	}
}

func (c *scanCursor) scanBalanced(open, close byte, handleQuotes bool) bool {
	depth := 1
	for c.pos < len(c.src) {
		ch := c.src[c.pos]
		switch ch {
		case open:
			depth++
			c.pos++
		case close:
			depth--
			c.pos++
			if depth == 0 {
				return true
			}
		case '"', '\'', '`':
			if handleQuotes {
				c.scanQuoted(ch, ch == '`', ch == '`')
			} else {
				c.pos++
			}
		default:
			c.pos++
		}
	}
	return false
}

func (c *scanCursor) scanNestedComment(open, close string) {
	depth := 1
	for c.pos < len(c.src) && depth > 0 {
		closeIdx := strings.Index(c.src[c.pos:], close)
		if closeIdx < 0 {
			c.pos = len(c.src)
			return
		}
		if openIdx := strings.Index(c.src[c.pos:c.pos+closeIdx], open); openIdx >= 0 {
			depth++
			c.pos += openIdx + len(open)
			continue
		}
		depth--
		c.pos += closeIdx + len(close)
	}
}

func emitCommentWithTodo(src string, start, end int, e *limn.Emitter) {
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
		for pos < n && isDigit(src[pos]) {
			pos++
		}
	}
	return pos
}

func scanNumber(src string, pos int) int {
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
		if i+1 < n && src[i] == '.' && isDigit(src[i+1]) {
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

func scanEscape(src string, pos int) int {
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
		if src[pos+1] < 0x80 {
			return pos + 2
		}
		_, size := utf8.DecodeRuneInString(src[pos+1:])
		return pos + 1 + size
	}
}

func hasCallParen(src string, pos int) bool {
	for pos < len(src) && (src[pos] == ' ' || src[pos] == '\t') {
		pos++
	}
	return pos < len(src) && src[pos] == '('
}
