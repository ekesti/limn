package lang

import (
	"strings"

	"github.com/ekesti/limn"
	"github.com/ekesti/limn/cursor"
	"github.com/ekesti/limn/internal/machine"
)

func scanRawDelimString(src string, start, bodyPos int, closeDelim string) int {
	if idx := strings.Index(src[bodyPos:], closeDelim); idx >= 0 {
		return bodyPos + idx + len(closeDelim)
	}
	return len(src)
}

func scanEscapedDelimString(src string, start, bodyPos int, closeDelim string, multiline, escapes bool, e *limn.Emitter) int {
	n := len(src)
	i := bodyPos
	segStart := start
	for i < n {
		ch := src[i]
		if ch == '\n' && !multiline {
			e.Emit(segStart, i, limn.String)
			return i
		}
		if len(src)-i >= len(closeDelim) && src[i:i+len(closeDelim)] == closeDelim {
			i += len(closeDelim)
			e.Emit(segStart, i, limn.String)
			return i
		}
		if ch == '\\' {
			escEnd := cursor.ScanEscape(src, i)
			if escapes {
				if i > segStart {
					e.Emit(segStart, i, limn.String)
				}
				e.Emit(i, escEnd, limn.Escape)
				segStart = escEnd
			}
			i = escEnd
			continue
		}
		i++
	}
	e.Emit(segStart, n, limn.String)
	return n
}

func scanCPreprocessor(src string, pos int, self *limn.Grammar, e *limn.Emitter) machine.StepResult {
	end := pos + 1
	if nl := strings.IndexByte(src[end:], '\n'); nl >= 0 {
		end += nl
	} else {
		end = len(src)
	}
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
	for cur < end && isIdentByte(src[cur]) {
		cur++
	}
	if cur > kwStart {
		e.Emit(pos, cur, limn.Keyword)
		if src[kwStart:cur] == "include" {
			rest := cur
			for rest < end && (src[rest] == ' ' || src[rest] == '\t') {
				rest++
			}
			if rest < end && src[rest] == '<' {
				if closeIdx := strings.IndexByte(src[rest:end], '>'); closeIdx >= 0 {
					e.Emit(rest, rest+closeIdx+1, limn.String)
					return machine.StepResult{End: end, OK: true}
				}
			}
		}
	} else {
		e.Emit(pos, pos+1, limn.Keyword)
	}
	if cur < end {
		e.EmbedGrammar(src, cur, end, self, limn.Plain)
	}
	return machine.StepResult{End: end, OK: true}
}

func tryCPPRawString(src string, pos int, _ bool, e *limn.Emitter) machine.StepResult {
	if src[pos] != 'R' || pos+1 >= len(src) || src[pos+1] != '"' {
		return machine.StepResult{}
	}
	paren := strings.IndexByte(src[pos+2:], '(')
	if paren < 0 || paren > 16 {
		return machine.StepResult{}
	}
	delim := src[pos+2 : pos+2+paren]
	if strings.ContainsAny(delim, " \t\n\r\\)") {
		return machine.StepResult{}
	}
	closeSeq := ")" + delim + `"`
	bodyStart := pos + 2 + paren + 1
	if idx := strings.Index(src[bodyStart:], closeSeq); idx >= 0 {
		end := bodyStart + idx + len(closeSeq)
		e.Emit(pos, end, limn.String)
		return machine.StepResult{End: end, OK: true}
	}
	e.Emit(pos, len(src), limn.String)
	return machine.StepResult{End: len(src), OK: true}
}

func tryRustString(src string, pos int, _ bool, e *limn.Emitter) machine.StepResult {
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
		return machine.StepResult{}
	}
	// Normal b"..." or c"..."
	if src[pos] != 'r' && (p == pos+1) && src[p] == '"' {
		end := scanEscapedDelimString(src, pos, p+1, `"`, true, true, e)
		return machine.StepResult{End: end, OK: true}
	}
	// Raw r"...", br"...", cr"..."
	if src[p] == '"' {
		end := scanRawDelimString(src, pos, p+1, `"`)
		e.Emit(pos, end, limn.String)
		return machine.StepResult{End: end, OK: true}
	}
	// Raw hashed r#"..."#, br#"..."#, cr#"..."#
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
							e.Emit(pos, end, limn.String)
							return machine.StepResult{End: end, OK: true}
						}
					}
					i = qPos
					continue
				}
				break
			}
			e.Emit(pos, n, limn.String)
			return machine.StepResult{End: n, OK: true}
		}
	}
	return machine.StepResult{}
}

func scanRustLifetimeOrChar(src string, pos int, _ bool, e *limn.Emitter) machine.StepResult {
	n := len(src)
	if pos+1 >= n {
		e.Emit(pos, n, limn.Punctuation)
		return machine.StepResult{End: n, OK: true}
	}
	next := src[pos+1]
	if next == '\\' {
		escEnd := cursor.ScanEscape(src, pos+1)
		if escEnd < n && src[escEnd] == '\'' {
			end := escEnd + 1
			e.Emit(pos, pos+1, limn.String)
			e.Emit(pos+1, escEnd, limn.Escape)
			e.Emit(escEnd, end, limn.String)
			return machine.StepResult{End: end, OK: true}
		}
		end := scanEscapedDelimString(src, pos, pos+1, `'`, false, true, e)
		return machine.StepResult{End: end, OK: true}
	}
	for k := 1; k <= 4 && pos+1+k < n; k++ {
		if src[pos+1+k] == '\n' {
			break
		}
		if src[pos+1+k] == '\'' {
			end := pos + 2 + k
			e.Emit(pos, end, limn.String)
			return machine.StepResult{End: end, OK: true}
		}
	}
	if isIdentStartByte(next) {
		end := pos + 2
		for end < n && isIdentByte(src[end]) {
			end++
		}
		if src[pos+1:end] == "static" {
			e.Emit(pos, end, limn.Keyword)
		} else {
			e.Emit(pos, end, limn.Type)
		}
		return machine.StepResult{End: end, OK: true}
	}
	e.Emit(pos, pos+1, limn.Punctuation)
	return machine.StepResult{End: pos + 1, OK: true}
}

func tryRustCustom(src string, pos int, _ bool, e *limn.Emitter) machine.StepResult {
	n := len(src)
	if src[pos] == '#' && pos+1 < n && (src[pos+1] == '[' || (src[pos+1] == '!' && pos+2 < n && src[pos+2] == '[')) {
		cur := cursor.Cursor{Src: src, Pos: pos + 1}
		if cur.Peek() == '!' {
			cur.Pos++
		}
		cur.Pos++
		cur.ScanBalanced('[', ']', true)
		e.Emit(pos, cur.Pos, limn.Variable)
		return machine.StepResult{End: cur.Pos, OK: true}
	}
	return machine.StepResult{}
}

func tryZigCustom(src string, pos int, _ bool, e *limn.Emitter) machine.StepResult {
	n := len(src)
	if src[pos] == '\\' && pos+1 < n && src[pos+1] == '\\' {
		end := pos + 2
		if nl := strings.IndexByte(src[end:], '\n'); nl >= 0 {
			end += nl
		} else {
			end = n
		}
		e.Emit(pos, end, limn.String)
		return machine.StepResult{End: end, OK: true}
	}
	if src[pos] == '@' && pos+1 < n && isIdentStartByte(src[pos+1]) {
		end := pos + 2
		for end < n && isIdentByte(src[end]) {
			end++
		}
		e.Emit(pos, end, limn.Func)
		return machine.StepResult{End: end, OK: true}
	}
	return machine.StepResult{}
}

func tryPHPTag(src string, pos int, _ bool, e *limn.Emitter) machine.StepResult {
	if strings.HasPrefix(src[pos:], "<?php") {
		e.Emit(pos, pos+5, limn.Keyword)
		return machine.StepResult{End: pos + 5, OK: true}
	}
	if strings.HasPrefix(src[pos:], "<?=") {
		e.Emit(pos, pos+3, limn.Keyword)
		return machine.StepResult{End: pos + 3, OK: true}
	}
	if strings.HasPrefix(src[pos:], "?>") {
		e.Emit(pos, pos+2, limn.Keyword)
		return machine.StepResult{End: pos + 2, OK: true}
	}
	return machine.StepResult{}
}
