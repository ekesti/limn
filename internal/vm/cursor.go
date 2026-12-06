package vm

import (
	"math/bits"
	"strings"
	"unicode/utf8"
)

const (
	swarLoBits uint64 = 0x0101010101010101
	swarHiBits uint64 = 0x8080808080808080
)

func loadU64(s string, i int) uint64 {
	return uint64(s[i]) | uint64(s[i+1])<<8 | uint64(s[i+2])<<16 | uint64(s[i+3])<<24 |
		uint64(s[i+4])<<32 | uint64(s[i+5])<<40 | uint64(s[i+6])<<48 | uint64(s[i+7])<<56
}

func swarHasByte(w, pat uint64) uint64 {
	x := w ^ pat
	return (x - swarLoBits) &^ x
}

// findByte2 returns the index of the first occurrence of a or b in s, or len(s) if absent.
func findByte2(s string, a, b byte) int {
	n := len(s)
	pa, pb := uint64(a)*swarLoBits, uint64(b)*swarLoBits
	i := 0
	for ; i+8 <= n; i += 8 {
		w := loadU64(s, i)
		if m := (swarHasByte(w, pa) | swarHasByte(w, pb)) & swarHiBits; m != 0 {
			return i + bits.TrailingZeros64(m)>>3
		}
	}
	for ; i < n; i++ {
		if s[i] == a || s[i] == b {
			return i
		}
	}
	return n
}

// findByte3 returns the index of the first occurrence of a, b, or c in s, or len(s) if absent.
func findByte3(s string, a, b, c byte) int {
	n := len(s)
	pa, pb, pc := uint64(a)*swarLoBits, uint64(b)*swarLoBits, uint64(c)*swarLoBits
	i := 0
	for ; i+8 <= n; i += 8 {
		w := loadU64(s, i)
		if m := (swarHasByte(w, pa) | swarHasByte(w, pb) | swarHasByte(w, pc)) & swarHiBits; m != 0 {
			return i + bits.TrailingZeros64(m)>>3
		}
	}
	for ; i < n; i++ {
		if ch := s[i]; ch == a || ch == b || ch == c {
			return i
		}
	}
	return n
}

func isDigit(c byte) bool    { return c >= '0' && c <= '9' }
func isHexDigit(c byte) bool { return isDigit(c) || (c >= 'a' && c <= 'f') || (c >= 'A' && c <= 'F') }

func scanNestedComment(src string, pos int, open, close string) int {
	for depth := 1; pos < len(src) && depth > 0; {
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
	n, i := len(src), pos
	if i+1 < n && src[i] == '0' {
		switch src[i+1] {
		case 'x', 'X':
			for i += 2; i < n && (isHexDigit(src[i]) || src[i] == '_'); i++ {
			}
			return i
		case 'b', 'B':
			for i += 2; i < n && (src[i] == '0' || src[i] == '1' || src[i] == '_'); i++ {
			}
			return i
		case 'o', 'O':
			for i += 2; i < n && ((src[i] >= '0' && src[i] <= '7') || src[i] == '_'); i++ {
			}
			return i
		}
	}

	if i < n && src[i] == '.' {
		for i++; i < n && (isDigit(src[i]) || src[i] == '_'); i++ {
		}
	} else {
		for i < n && (isDigit(src[i]) || src[i] == '_') {
			i++
		}
		if i+1 < n && src[i] == '.' {
			if isDigit(src[i+1]) {
				for i++; i < n && (isDigit(src[i]) || src[i] == '_'); i++ {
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
			for i = j; i < n && (isDigit(src[i]) || src[i] == '_'); i++ {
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
				j, hasHex := end0+1, false
				for j < n {
					if isHexDigit(src[j]) {
						hasHex = true
						j++
					} else if src[j] == '_' || src[j] == ' ' {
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
