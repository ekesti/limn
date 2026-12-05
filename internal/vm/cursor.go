package vm

import (
	"strings"
	"unicode/utf8"
)

func isDigit(c byte) bool {
	return c >= '0' && c <= '9'
}

func isHexDigit(c byte) bool {
	return (c >= '0' && c <= '9') || (c >= 'a' && c <= 'f') || (c >= 'A' && c <= 'F')
}

func scanNestedComment(src string, pos int, open, close string) int {
	depth := 1
	for pos < len(src) && depth > 0 {
		closeIdx := strings.Index(src[pos:], close)
		if closeIdx < 0 {
			return len(src)
		}
		if openIdx := strings.Index(src[pos:pos+closeIdx], open); openIdx >= 0 {
			depth++
			pos += openIdx + len(open)
			continue
		}
		depth--
		pos += closeIdx + len(close)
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
			return i
		case 'b', 'B':
			i += 2
			for i < n && (src[i] == '0' || src[i] == '1' || src[i] == '_') {
				i++
			}
			return i
		case 'o', 'O':
			i += 2
			for i < n && ((src[i] >= '0' && src[i] <= '7') || src[i] == '_') {
				i++
			}
			return i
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
		if i+1 < n && src[i] == '.' {
			if isDigit(src[i+1]) {
				i++
				for i < n && (isDigit(src[i]) || src[i] == '_') {
					i++
				}
			} else if src[i+1] == 'e' || src[i+1] == 'E' {
				j := i + 2
				if j < n && (src[j] == '+' || src[j] == '-') {
					j++
				}
				if j < n && isDigit(src[j]) {
					i++
				}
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

	return i
}

func scanEscape(src string, pos int, flags uint8) int {
	n := len(src)
	if pos+1 >= n {
		return n
	}
	b := src[pos+1]
	if flags != 0 {
		switch b {
		case 'x':
			if flags&escHex2 != 0 {
				end := pos + 2
				for end < n && end < pos+4 && isHexDigit(src[end]) {
					end++
				}
				return end
			}
		case 'u':
			end0 := pos + 2
			if flags&escUBrace != 0 && end0 < n && src[end0] == '{' {
				j := end0 + 1
				hasHex := false
				for j < n {
					c := src[j]
					if isHexDigit(c) {
						hasHex = true
						j++
					} else if c == '_' || c == ' ' {
						j++
					} else {
						break
					}
				}
				if hasHex && j < n && src[j] == '}' {
					return j + 1
				}
				return end0
			}
			if flags&escU4 != 0 {
				end := end0
				for end < n && end < pos+6 && isHexDigit(src[end]) {
					end++
				}
				return end
			}
		case 'U':
			if flags&escU8 != 0 {
				end := pos + 2
				for end < n && end < pos+10 && isHexDigit(src[end]) {
					end++
				}
				return end
			}
		case '0', '1', '2', '3', '4', '5', '6', '7':
			if flags&escOct3 != 0 {
				end := pos + 2
				for end < n && end < pos+4 && src[end] >= '0' && src[end] <= '7' {
					end++
				}
				return end
			}
		}
	}
	if b == '\r' && pos+2 < n && src[pos+2] == '\n' {
		return pos + 3
	}
	if b < 0x80 {
		return pos + 2
	}
	_, size := utf8.DecodeRuneInString(src[pos+1:])
	return pos + 1 + size
}

func hasCallParen(src string, pos int) bool {
	for pos < len(src) && (src[pos] == ' ' || src[pos] == '\t') {
		pos++
	}
	return pos < len(src) && src[pos] == '('
}
