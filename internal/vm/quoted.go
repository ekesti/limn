package vm

import (
	"strings"

	"github.com/ekesti/limn"
)

func execQuoted(src string, pos int, r *quotedRule, e *limn.Emitter) (int, vmTrans, bool) {
	n, flags, q := len(src), r.flags, r.quoteByte
	bodyPos := pos + 1
	if flags&qfHasPrefix != 0 {
		if !matchPrefix(src, pos, r.prefix, flags&qfPrefixFold != 0) {
			return 0, vmTrans{}, false
		}
		qPos := pos + len(r.prefix)
		if qPos >= n || src[qPos] != q {
			return 0, vmTrans{}, false
		}
		bodyPos = qPos + 1
	}

	escMode, multiline := flags&qfEscMask, flags&qfMultiline != 0
	if flags&qfTriple != 0 {
		if bodyPos+1 >= n || src[bodyPos] != q || src[bodyPos+1] != q {
			return 0, vmTrans{}, false
		}
		end := scanTripleQuoted(src, pos, bodyPos+2, src[bodyPos-1:bodyPos+2], escMode, r.escFlags, r.emit, e)
		return end, r.trans, true
	}

	var end int
	switch escMode {
	case qEscDoubled:
		end = scanDoubledQuoted(src, pos, bodyPos, q, multiline, r.emit, e)
	case qEscNone:
		end = scanRawQuoted(src, bodyPos, q, multiline)
		e.EmitVM(pos, end, r.emit)
	default:
		end = scanQuotedBackslash(src, pos, bodyPos, q, multiline, escMode == qEscBackslash, r.escFlags, r.emit, e)
	}
	return end, r.trans, true
}

func emitEscapeSeg(src string, segStart, pos int, escFlags uint8, kind limn.TokenKind, e *limn.Emitter) int {
	if pos > segStart {
		e.EmitVM(segStart, pos, kind)
	}
	escEnd := scanEscape(src, pos, escFlags)
	e.EmitVM(pos, escEnd, limn.Escape)
	return escEnd
}

func scanDoubledQuoted(src string, start, bodyPos int, q byte, multiline bool, kind limn.TokenKind, e *limn.Emitter) int {
	n, segStart, i := len(src), start, bodyPos
	for i < n {
		if multiline {
			idx := strings.IndexByte(src[i:], q)
			if idx < 0 {
				break
			}
			i += idx
		} else {
			i += findByte2(src[i:], q, '\n')
			if i >= n {
				break
			}
		}
		if src[i] == q {
			if i+1 < n && src[i+1] == q {
				if i > segStart {
					e.EmitVM(segStart, i, kind)
				}
				e.EmitVM(i, i+2, limn.Escape)
				i += 2
				segStart = i
				continue
			}
			e.EmitVM(segStart, i+1, kind)
			return i + 1
		}
		if i > segStart {
			e.EmitVM(segStart, i, kind)
		}
		return i
	}
	if n > segStart {
		e.EmitVM(segStart, n, kind)
	}
	return n
}

func scanRawQuoted(src string, bodyPos int, q byte, multiline bool) int {
	n := len(src)
	if multiline {
		if idx := strings.IndexByte(src[bodyPos:], q); idx >= 0 {
			return bodyPos + idx + 1
		}
		return n
	}
	if j := bodyPos + findByte2(src[bodyPos:], q, '\n'); j < n && src[j] == q {
		return j + 1
	} else {
		return j
	}
}

func scanQuotedBackslash(src string, start, bodyPos int, q byte, multiline, emitEsc bool, escFlags uint8, kind limn.TokenKind, e *limn.Emitter) int {
	n, segStart, j := len(src), start, bodyPos
	// Fast scalar prefix avoids SWAR setup overhead on short strings (e.g. JSON keys).
	if !multiline {
		end := min(j+8, n)
		for j < end {
			if c := src[j]; c == q {
				e.EmitVM(segStart, j+1, kind)
				return j + 1
			} else if c == '\\' || c == '\n' {
				break
			}
			j++
		}
	}
	for j < n {
		if multiline {
			j += findByte2(src[j:], q, '\\')
		} else {
			j += findByte3(src[j:], q, '\\', '\n')
		}
		if j >= n {
			break
		}
		switch src[j] {
		case q:
			e.EmitVM(segStart, j+1, kind)
			return j + 1
		case '\\':
			if j+1 >= n {
				j++
			} else if emitEsc {
				j = emitEscapeSeg(src, segStart, j, escFlags, kind, e)
				segStart = j
			} else if !multiline && src[j+1] == '\n' {
				j++
			} else {
				j += 2
			}
		default:
			if j > segStart {
				e.EmitVM(segStart, j, kind)
			}
			return j
		}
	}
	if n > segStart {
		e.EmitVM(segStart, n, kind)
	}
	return n
}

func scanTripleQuoted(src string, start, bodyPos int, closeDelim string, escMode, escFlags uint8, kind limn.TokenKind, e *limn.Emitter) int {
	n, c0 := len(src), closeDelim[0]
	if escMode == qEscNone {
		end := n
		if idx := strings.Index(src[bodyPos:], closeDelim); idx >= 0 {
			end = bodyPos + idx + 3
			for extra := 0; extra < 2 && end < n && src[end] == c0; extra++ {
				end++
			}
		}
		e.EmitVM(start, end, kind)
		return end
	}

	escapes, segStart, i := escMode == qEscBackslash, start, bodyPos
	for i < n {
		i += findByte2(src[i:], c0, '\\')
		if i >= n {
			break
		}
		if src[i] == c0 {
			if i+2 < n && src[i+1] == c0 && src[i+2] == c0 {
				end := i + 3
				for extra := 0; extra < 2 && end < n && src[end] == c0; extra++ {
					end++
				}
				e.EmitVM(segStart, end, kind)
				return end
			}
			i++
		} else if i+1 < n {
			if escapes {
				i = emitEscapeSeg(src, segStart, i, escFlags, kind, e)
				segStart = i
			} else {
				i += 2
			}
		} else {
			i++
		}
	}
	if n > segStart {
		e.EmitVM(segStart, n, kind)
	}
	return n
}
