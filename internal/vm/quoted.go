package vm

import (
	"strings"

	"github.com/ekesti/limn"
)

func execQuoted(src string, pos int, r *vmRule, e *limn.Emitter) (int, vmTrans, bool) {
	n := len(src)
	sub := r.sub8
	q := r.quoteByte
	bodyPos := pos + 1
	if sub&qfHasPrefix != 0 {
		if !matchPrefix(src, pos, r.open, sub&qfPrefixFold != 0) {
			return 0, vmTrans{}, false
		}
		qPos := pos + len(r.open)
		if qPos >= n || src[qPos] != q {
			return 0, vmTrans{}, false
		}
		bodyPos = qPos + 1
	}

	escMode := sub & qfEscMask
	multiline := sub&qfMultiline != 0

	if sub&qfTriple != 0 {
		if bodyPos+1 >= n || src[bodyPos] != q || src[bodyPos+1] != q {
			return 0, vmTrans{}, false
		}
		closeSeq := src[bodyPos-1 : bodyPos+2]
		end := scanTripleQuoted(src, pos, bodyPos+2, closeSeq, escMode, r.emit, e)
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

	if escMode == qEscBackslash {
		end := scanQuotedEscTail(src, pos, bodyPos, q, multiline, r.emit, e)
		return end, r.trans, true
	}

	end := scanQuotedSkip(src, pos, bodyPos, q, multiline, r.emit, e)
	return end, r.trans, true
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

func scanQuotedEscTail(src string, start, escPos int, q byte, multiline bool, kind limn.TokenKind, e *limn.Emitter) int {
	n := len(src)
	segStart := start
	j := escPos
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
			if j > segStart {
				e.Emit(segStart, j, kind)
			}
			escEnd := scanEscape(src, j)
			e.Emit(j, escEnd, limn.Escape)
			j = escEnd
			segStart = j
			continue
		}
		j++
	}
	if n > segStart {
		e.Emit(segStart, n, kind)
	}
	return n
}

func scanQuotedSkip(src string, pos, scanStart int, q byte, multiline bool, emit limn.TokenKind, e *limn.Emitter) int {
	n := len(src)
	i := scanStart
	for i < n {
		c := src[i]
		if c == q {
			i++
			break
		}
		if c == '\n' && !multiline {
			break
		}
		if c == '\\' && i+1 < n {
			i += 2
			continue
		}
		i++
	}
	e.Emit(pos, i, emit)
	return i
}

func scanTripleQuoted(src string, start, bodyPos int, closeDelim string, escMode uint8, kind limn.TokenKind, e *limn.Emitter) int {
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
				escEnd := scanEscape(src, i)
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
