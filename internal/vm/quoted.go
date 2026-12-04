package vm

import (
	"strings"

	"github.com/ekesti/limn"
)

var quoteClass = [256]uint8{
	'\n': 1 << 0,
	'\\': 1 << 1,
	'"':  1 << 2,
	'\'': 1 << 3,
	'`':  1 << 4,
}

func quoteStopMask(q byte, multiline bool) uint8 {
	var m uint8 = 1 << 1
	if !multiline {
		m |= 1 << 0
	}
	switch q {
	case '"':
		return m | (1 << 2)
	case '\'':
		return m | (1 << 3)
	case '`':
		return m | (1 << 4)
	default:
		return 0
	}
}

func execQuoted(src string, pos int, r *quotedRule, e *limn.Emitter) (int, vmTrans, bool) {
	n := len(src)
	flags := r.flags
	q := r.quoteByte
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

	escMode := flags & qfEscMask
	multiline := flags&qfMultiline != 0

	if flags&qfTriple != 0 {
		if bodyPos+1 >= n || src[bodyPos] != q || src[bodyPos+1] != q {
			return 0, vmTrans{}, false
		}
		closeSeq := src[bodyPos-1 : bodyPos+2]
		end := scanTripleQuoted(src, pos, bodyPos+2, closeSeq, escMode, r.escFlags, r.emit, e)
		return end, r.trans, true
	}

	if escMode == qEscDoubled {
		end := scanDoubledQuoted(src, pos, bodyPos, q, multiline, r.emit, e)
		return end, r.trans, true
	}

	if escMode == qEscNone {
		end := scanRawQuoted(src, bodyPos, q, multiline)
		e.Emit(pos, end, r.emit)
		return end, r.trans, true
	}

	end := scanFastBackslashQuoted(src, pos, bodyPos, q, multiline, escMode == qEscBackslash, r.escFlags, r.stopMask, r.emit, e)
	return end, r.trans, true
}

func scanFastQuoted(src string, start int, fq *quotedRule, e *limn.Emitter) int {
	escMode := fq.flags & qfEscMask
	multiline := fq.flags&qfMultiline != 0
	if escMode == qEscNone {
		end := scanRawQuoted(src, start+1, fq.quoteByte, multiline)
		e.Emit(start, end, fq.emit)
		return end
	}
	return scanFastBackslashQuoted(src, start, start+1, fq.quoteByte, multiline, escMode == qEscBackslash, fq.escFlags, fq.stopMask, fq.emit, e)
}

func scanFastBackslashQuoted(src string, start, bodyPos int, q byte, multiline, emitEsc bool, escFlags, stopMask uint8, kind limn.TokenKind, e *limn.Emitter) int {
	n := len(src)
	j := bodyPos
	if stopMask != 0 {
		for j < n && quoteClass[src[j]]&stopMask == 0 {
			j++
		}
		if j < n && src[j] == '\\' {
			return scanQuotedBackslash(src, start, j, q, multiline, emitEsc, escFlags, kind, e)
		}
		end := j
		if j < n && src[j] == q {
			end = j + 1
		}
		e.Emit(start, end, kind)
		return end
	}
	return scanQuotedBackslash(src, start, bodyPos, q, multiline, emitEsc, escFlags, kind, e)
}

func scanDoubledQuoted(src string, start, bodyPos int, q byte, multiline bool, kind limn.TokenKind, e *limn.Emitter) int {
	n := len(src)
	segStart := start
	i := bodyPos
	for i < n {
		c := src[i]
		if c == q {
			if i+1 < n && src[i+1] == q {
				if i > segStart {
					e.Emit(segStart, i, kind)
				}
				e.Emit(i, i+2, limn.Escape)
				i += 2
				segStart = i
				continue
			}
			e.Emit(segStart, i+1, kind)
			return i + 1
		}
		if c == '\n' && !multiline {
			if i > segStart {
				e.Emit(segStart, i, kind)
			}
			return i
		}
		i++
	}
	if n > segStart {
		e.Emit(segStart, n, kind)
	}
	return n
}

func scanRawQuoted(src string, bodyPos int, q byte, multiline bool) int {
	n := len(src)
	if idx := strings.IndexByte(src[bodyPos:], q); idx >= 0 {
		if multiline {
			return bodyPos + idx + 1
		}
		if nl := strings.IndexByte(src[bodyPos:bodyPos+idx], '\n'); nl >= 0 {
			return bodyPos + nl
		}
		return bodyPos + idx + 1
	}
	if !multiline {
		if nl := strings.IndexByte(src[bodyPos:], '\n'); nl >= 0 {
			return bodyPos + nl
		}
	}
	return n
}

func scanQuotedBackslash(src string, start, scanStart int, q byte, multiline, emitEsc bool, escFlags uint8, kind limn.TokenKind, e *limn.Emitter) int {
	n := len(src)
	segStart := start
	j := scanStart
	for j < n {
		c := src[j]
		if c == q {
			e.Emit(segStart, j+1, kind)
			return j + 1
		}
		if c == '\n' && !multiline {
			if j > segStart {
				e.Emit(segStart, j, kind)
			}
			return j
		}
		if c == '\\' && j+1 < n {
			if emitEsc {
				if j > segStart {
					e.Emit(segStart, j, kind)
				}
				escEnd := scanEscape(src, j, escFlags)
				e.Emit(j, escEnd, limn.Escape)
				j = escEnd
				segStart = j
				continue
			}
			if !multiline && src[j+1] == '\n' {
				j++
				continue
			}
			j += 2
			continue
		}
		j++
	}
	if n > segStart {
		e.Emit(segStart, n, kind)
	}
	return n
}

func scanTripleQuoted(src string, start, bodyPos int, closeDelim string, escMode, escFlags uint8, kind limn.TokenKind, e *limn.Emitter) int {
	n := len(src)
	c0 := closeDelim[0]
	clen := len(closeDelim)
	if escMode == qEscNone {
		end := n
		if idx := strings.Index(src[bodyPos:], closeDelim); idx >= 0 {
			end = bodyPos + idx + clen
			for extra := 0; extra < 2 && end < n && src[end] == c0; extra++ {
				end++
			}
		}
		e.Emit(start, end, kind)
		return end
	}

	escapes := escMode == qEscBackslash
	segStart := start
	i := bodyPos
	for i < n {
		c := src[i]
		if c == c0 && strings.HasPrefix(src[i:], closeDelim) {
			end := i + clen
			for extra := 0; extra < 2 && end < n && src[end] == c0; extra++ {
				end++
			}
			e.Emit(segStart, end, kind)
			return end
		}
		if c == '\\' && i+1 < n {
			if escapes {
				if i > segStart {
					e.Emit(segStart, i, kind)
				}
				escEnd := scanEscape(src, i, escFlags)
				e.Emit(i, escEnd, limn.Escape)
				i = escEnd
				segStart = i
				continue
			}
			i += 2
			continue
		}
		i++
	}
	if n > segStart {
		e.Emit(segStart, n, kind)
	}
	return n
}
