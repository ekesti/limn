package vm

import (
	"strings"

	"github.com/ekesti/limn"
	"github.com/ekesti/limn/cursor"
)

type patAction struct {
	a       int
	b       int
	kind    limn.TokenKind
	mode    uint8
	arg1    uint8
	arg2    uint8
	isEmbed bool
	todo    bool
}

type patBT struct {
	cur      uint32
	limit    uint32
	capStart uint32
	capEnd   uint32
	failPC   uint16
	nActs    uint8
}

func execPatMatch(src string, pos int, cm *compiledVM, off uint16) bool {
	_, ok := runPat(src, pos, len(src), 0, 0, off, cm, nil, nil)
	return ok
}

func skipCodeNonText(src string, pos, limit int) int {
	b := src[pos]
	if b == '"' || b == '\'' || b == '`' {
		cur := pos + 1
		for cur < limit {
			if src[cur] == '\\' && cur+1 < limit {
				cur += 2
				continue
			}
			if src[cur] == b {
				return cur + 1
			}
			cur++
		}
		return limit
	}
	if b == '/' && pos+1 < limit {
		if src[pos+1] == '/' {
			if nl := strings.IndexByte(src[pos+2:limit], '\n'); nl >= 0 {
				return pos + 2 + nl
			}
			return limit
		}
		if src[pos+1] == '*' {
			if idx := strings.Index(src[pos+2:limit], "*/"); idx >= 0 {
				return pos + 2 + idx + 2
			}
			return limit
		}
	}
	return pos
}

func findUntil(src string, cur, limit int, closeStr string, fold, tagBoundary bool) int {
	clen := len(closeStr)
	if clen == 0 || limit-cur < clen {
		return -1
	}
	if !fold && !tagBoundary {
		if idx := strings.Index(src[cur:limit], closeStr); idx >= 0 {
			return cur + idx
		}
		return -1
	}
	end := limit - clen
	for i := cur; i <= end; i++ {
		if !matchPrefix(src, i, closeStr, fold) {
			continue
		}
		if tagBoundary {
			after := i + clen
			if after < limit {
				c := src[after]
				if c != '>' && c != ' ' && c != '\t' && c != '\n' && c != '\r' && c != '/' {
					continue
				}
			}
		}
		return i
	}
	return -1
}

func firstWord(s string) string {
	i := 0
	for i < len(s) && (s[i] == ' ' || s[i] == '\t') {
		i++
	}
	start := i
	for i < len(s) && s[i] != ' ' && s[i] != '\t' && s[i] != '\r' && s[i] != '\n' {
		i++
	}
	return s[start:i]
}

func trimRightHSpace(src string, a, b int) int {
	for b > a && (src[b-1] == ' ' || src[b-1] == '\t' || src[b-1] == '\r') {
		b--
	}
	return b
}

func runPat(src string, startPos, limit, capStart, capEnd int, startOff uint16, cm *compiledVM, e *limn.Emitter, acts *[16]patAction) (int, bool) {
	code := cm.patCode
	pc := int(startOff)
	cur := startPos
	var marks [16]int
	nActs := 0
	var bt [16]patBT
	sp := 0

	for {
		op := code[pc]
		pc++
		switch op {
		case patOpRet:
			if e != nil && acts != nil {
				for i := 1; i < nActs; i++ {
					act := acts[i]
					j := i - 1
					for j >= 0 && acts[j].a > act.a {
						acts[j+1] = acts[j]
						j--
					}
					acts[j+1] = act
				}
				for i := 0; i < nActs; i++ {
					act := acts[i]
					if act.b <= act.a {
						continue
					}
					if act.isEmbed {
						switch act.mode {
						case 0:
							e.Embed(src, act.a, act.b, cm.embeds[act.arg1](), limn.TokenKind(act.arg2))
						case 1:
							e.Embed(src, act.a, act.b, e.Lookup(cm.strings[act.arg1]), limn.Plain)
						case 2:
							lang := firstWord(src[marks[act.arg1]:marks[act.arg2]])
							if lang != "" {
								e.Embed(src, act.a, act.b, e.Lookup(lang), limn.Plain)
							} else {
								e.Emit(act.a, act.b, limn.Plain)
							}
						}
					} else if act.todo {
						cursor.EmitCommentWithTodo(src, act.a, act.b, e)
					} else if act.kind != limn.Plain {
						e.Emit(act.a, act.b, act.kind)
					}
				}
			}
			return cur, true

		case patOpLit:
			s := cm.strings[code[pc]]
			pc++
			slen := len(s)
			if limit-cur < slen || (slen == 1 && src[cur] != s[0]) || (slen > 1 && src[cur:cur+slen] != s) {
				goto doFail
			}
			cur += slen
			continue

		case patOpLitFold:
			s := cm.strings[code[pc]]
			pc++
			if !matchPrefix(src[:limit], cur, s, true) {
				goto doFail
			}
			cur += len(s)
			continue

		case patOpClass:
			cc := code[pc]
			mIdx := code[pc+1]
			pc += 2
			if cur >= limit {
				goto doFail
			}
			b := src[cur]
			if (byteCC[b]&cc) == 0 && (mIdx == 0xff || !hasBit(&cm.masks[mIdx], b)) {
				goto doFail
			}
			cur++
			continue

		case patOpNotClass:
			mIdx := code[pc]
			pc++
			if cur >= limit || hasBit(&cm.masks[mIdx], src[cur]) {
				goto doFail
			}
			cur++
			continue

		case patOpSpan:
			cc := code[pc]
			mIdx := code[pc+1]
			minLen := int(code[pc+2])
			maxLen := int(code[pc+3])
			pc += 4
			start := cur
			endLim := limit
			if maxLen > 0 && cur+maxLen < endLim {
				endLim = cur + maxLen
			}
			if mIdx == 0xff {
				for cur < endLim && (byteCC[src[cur]]&cc) != 0 {
					cur++
				}
			} else if cc == 0 {
				m := &cm.masks[mIdx]
				for cur < endLim && hasBit(m, src[cur]) {
					cur++
				}
			} else {
				m := &cm.masks[mIdx]
				for cur < endLim && ((byteCC[src[cur]]&cc) != 0 || hasBit(m, src[cur])) {
					cur++
				}
			}
			if cur-start < minLen {
				goto doFail
			}
			continue

		case patOpSpanNot:
			m := &cm.masks[code[pc]]
			minLen := int(code[pc+1])
			pc += 2
			start := cur
			for cur < limit && !hasBit(m, src[cur]) {
				cur++
			}
			if cur-start < minLen {
				goto doFail
			}
			continue

		case patOpAnyUtf8:
			if cur >= limit {
				goto doFail
			}
			cur = skipUTF8Char(src, cur)
			if cur > limit {
				cur = limit
			}
			continue

		case patOpAssert:
			kind := code[pc]
			pc++
			ok := false
			switch kind {
			case 0:
				ok = cur >= limit
			case 1:
				ok = cur >= limit || src[cur] == '\n'
			case 2:
				ok = cur == 0
			case 3:
				ok = cur >= limit || isWordSpace(src[cur])
			}
			if !ok {
				goto doFail
			}
			continue

		case patOpChoice:
			failOff := uint16(code[pc]) | (uint16(code[pc+1]) << 8)
			pc += 2
			if code[pc] == patOpLit {
				s := cm.strings[code[pc+1]]
				if limit-cur < len(s) || (len(s) > 0 && src[cur] != s[0]) {
					pc = int(failOff)
					continue
				}
			}
			if sp < len(bt) {
				bt[sp] = patBT{
					cur:      uint32(cur),
					limit:    uint32(limit),
					capStart: uint32(capStart),
					capEnd:   uint32(capEnd),
					failPC:   failOff,
					nActs:    uint8(nActs),
				}
				sp++
			}
			continue

		case patOpCommit:
			jumpOff := int(uint16(code[pc]) | (uint16(code[pc+1]) << 8))
			if sp > 0 {
				sp--
			}
			pc = jumpOff
			continue

		case patOpJump:
			pc = int(uint16(code[pc]) | (uint16(code[pc+1]) << 8))
			continue

		case patOpLook:
			neg := code[pc] != 0
			subOff := uint16(code[pc+1]) | (uint16(code[pc+2]) << 8)
			pc += 3
			var matched bool
			subOp := code[subOff]
			if subOp == patOpClass && code[subOff+3] == patOpRet {
				if cur < limit {
					b := src[cur]
					cc := code[subOff+1]
					mIdx := code[subOff+2]
					matched = (byteCC[b]&cc) != 0 || (mIdx != 0xff && hasBit(&cm.masks[mIdx], b))
				}
			} else if subOp == patOpLit && code[subOff+2] == patOpRet {
				s := cm.strings[code[subOff+1]]
				slen := len(s)
				matched = limit-cur >= slen && ((slen == 1 && src[cur] == s[0]) || (slen > 1 && src[cur:cur+slen] == s))
			} else {
				_, matched = runPat(src, cur, limit, capStart, capEnd, subOff, cm, nil, nil)
			}
			if matched == neg {
				goto doFail
			}
			continue

		case patOpMark:
			marks[code[pc]] = cur
			pc++
			continue

		case patOpEmit:
			a := marks[code[pc]]
			b := marks[code[pc+1]]
			kind := limn.TokenKind(code[pc+2])
			flags := code[pc+3]
			pc += 4
			if flags&2 != 0 {
				b = trimRightHSpace(src, a, b)
				if b <= a {
					goto doFail
				}
			}
			if acts != nil && nActs < len(acts) {
				acts[nActs] = patAction{a: a, b: b, kind: kind, todo: flags&1 != 0}
				nActs++
			}
			continue

		case patOpEmitTable:
			a := marks[code[pc]]
			b := marks[code[pc+1]]
			la := marks[code[pc+2]]
			lb := marks[code[pc+3]]
			tIdx := code[pc+4]
			fb := limn.TokenKind(code[pc+5])
			flags := code[pc+6]
			pc += 7
			if flags&1 != 0 {
				b = trimRightHSpace(src, a, b)
				lb = trimRightHSpace(src, la, lb)
				if b <= a {
					goto doFail
				}
			}
			k := cm.tables[tIdx].Lookup(src[la:lb])
			if k == limn.Plain {
				if flags&2 != 0 {
					goto doFail
				}
				k = fb
			}
			if acts != nil && nActs < len(acts) {
				acts[nActs] = patAction{a: a, b: b, kind: k}
				nActs++
			}
			continue

		case patOpEmbed:
			a := marks[code[pc]]
			b := marks[code[pc+1]]
			mode := code[pc+2]
			arg1 := code[pc+3]
			arg2 := code[pc+4]
			pc += 5
			if acts != nil && nActs < len(acts) {
				acts[nActs] = patAction{a: a, b: b, mode: mode, arg1: arg1, arg2: arg2, isEmbed: true}
				nActs++
			}
			continue

		case patOpBalanced:
			openB := code[pc]
			closeB := code[pc+1]
			flags := code[pc+2]
			pc += 3
			var stopMask bitMask
			hasStop := flags&4 != 0
			if hasStop {
				stopMask = cm.masks[code[pc]]
				pc++
			}
			innerSlot := code[pc]
			outerSlot := code[pc+1]
			pc += 2
			if flags&2 != 0 {
				depth := 1
				failed := false
				for cur < limit && depth > 0 {
					next := skipCodeNonText(src, cur, limit)
					if next != cur {
						cur = next
						continue
					}
					ch := src[cur]
					if hasStop && hasBit(&stopMask, ch) {
						failed = true
						break
					}
					switch ch {
					case openB:
						depth++
					case closeB:
						if closeB != '>' || cur == 0 || src[cur-1] != '=' {
							depth--
						}
					}
					cur++
				}
				if failed || depth != 0 {
					goto doFail
				}
				marks[innerSlot] = cur - 1
				marks[outerSlot] = cur
			} else {
				c := cursor.Cursor{Src: src[:limit], Pos: cur}
				closed := c.ScanBalanced(openB, closeB, flags&1 != 0)
				cur = c.Pos
				if closed {
					marks[innerSlot] = cur - 1
				} else {
					marks[innerSlot] = cur
				}
				marks[outerSlot] = cur
			}
			continue

		case patOpUntil:
			closeStr := cm.strings[code[pc]]
			flags := code[pc+1]
			pc += 2
			fbStr := ""
			if flags&8 != 0 {
				fbStr = cm.strings[code[pc]]
				pc++
			}
			endSlot := code[pc]
			pc++
			idx := findUntil(src, cur, limit, closeStr, flags&1 != 0, flags&2 != 0)
			if idx >= 0 {
				if flags&4 != 0 {
					idx += len(closeStr)
				}
				marks[endSlot] = idx
				cur = idx
			} else {
				end := limit
				if fbStr != "" {
					if idx := strings.Index(src[cur:limit], fbStr); idx >= 0 {
						end = cur + idx
					}
				}
				marks[endSlot] = end
				cur = end
			}
			continue

		case patOpCapRun:
			mode := code[pc]
			m := &cm.masks[code[pc+1]]
			minLen := int(code[pc+2])
			maxLen := int(code[pc+3])
			pc += 4
			start := cur
			endLim := limit
			if maxLen > 0 && cur+maxLen < endLim {
				endLim = cur + maxLen
			}
			if mode == 0 {
				if cur < endLim && hasBit(m, src[cur]) {
					ch := src[cur]
					for cur < endLim && src[cur] == ch {
						cur++
					}
				}
			} else {
				for cur < endLim && !hasBit(m, src[cur]) {
					cur++
				}
			}
			if cur-start < minLen {
				goto doFail
			}
			capStart = start
			capEnd = cur
			continue

		case patOpScanCapClose:
			mode := code[pc]
			arg0 := code[pc+1]
			arg1 := code[pc+2]
			bodyEndSlot := code[pc+3]
			closeEndSlot := code[pc+4]
			pc += 5
			capStr := src[capStart:capEnd]
			capLen := capEnd - capStart
			switch mode {
			case 0:
				maxLead := int(arg0)
				capCh := src[capStart]
				pos := cur
				bodyEnd := limit
				closeEnd := limit
				for pos < limit {
					le := limit
					if nl := strings.IndexByte(src[pos:limit], '\n'); nl >= 0 {
						le = pos + nl
					}
					j := pos
					for j < le && j < pos+maxLead && src[j] == ' ' {
						j++
					}
					cnt := 0
					for j+cnt < le && src[j+cnt] == capCh {
						cnt++
					}
					if cnt >= capLen {
						rest := j + cnt
						for rest < le && (src[rest] == ' ' || src[rest] == '\t' || src[rest] == '\r') {
							rest++
						}
						if rest == le {
							bodyEnd = pos
							closeEnd = le
							break
						}
					}
					if le == limit {
						break
					}
					pos = le + 1
				}
				marks[bodyEndSlot] = bodyEnd
				marks[closeEndSlot] = closeEnd
				cur = closeEnd

			case 1:
				preB := arg0
				postB := arg1
				needPost := 0
				if postB != 0 {
					needPost = 1
				}
				bodyEnd := limit
				closeEnd := limit
				pos := cur
				for pos < limit {
					rel := strings.IndexByte(src[pos:limit], preB)
					if rel < 0 {
						break
					}
					qPos := pos + rel + 1
					if qPos+capLen+needPost <= limit && src[qPos:qPos+capLen] == capStr && (needPost == 0 || src[qPos+capLen] == postB) {
						bodyEnd = pos + rel
						closeEnd = qPos + capLen + needPost
						break
					}
					pos = qPos
				}
				marks[bodyEndSlot] = bodyEnd
				marks[closeEndSlot] = closeEnd
				cur = closeEnd

			case 2:
				le := limit
				if nl := strings.IndexByte(src[cur:limit], '\n'); nl >= 0 {
					le = cur + nl
				}
				if idx := strings.Index(src[cur:le], capStr); idx >= 0 {
					end := cur + idx + capLen
					marks[bodyEndSlot] = end
					marks[closeEndSlot] = end
					cur = end
				} else if cur < le {
					marks[bodyEndSlot] = le
					marks[closeEndSlot] = le
					cur = le
				} else {
					marks[bodyEndSlot] = marks[0]
					marks[closeEndSlot] = cur
				}

			case 3:
				stripB := arg0
				bodyEnd := limit
				closeEnd := limit
				pos := cur
				for pos < limit {
					le := limit
					if nl := strings.IndexByte(src[pos:limit], '\n'); nl >= 0 {
						le = pos + nl
					}
					j := pos
					if stripB != 0 {
						for j < le && src[j] == stripB {
							j++
						}
					}
					contentEnd := le
					if contentEnd > j && src[contentEnd-1] == '\r' {
						contentEnd--
					}
					if contentEnd-j == capLen && src[j:contentEnd] == capStr {
						bodyEnd = pos
						closeEnd = le
						break
					}
					if le == limit {
						break
					}
					pos = le + 1
				}
				marks[bodyEndSlot] = bodyEnd
				marks[closeEndSlot] = closeEnd
				cur = closeEnd
			}
			continue

		case patOpLineContLimit:
			contB := code[pc]
			pc++
			end := limit
			if nl := strings.IndexByte(src[cur:limit], '\n'); nl >= 0 {
				end = cur + nl
			}
			for end < limit && end > cur && src[end-1] == contB {
				if nextNL := strings.IndexByte(src[end+1:limit], '\n'); nextNL >= 0 {
					end = end + 1 + nextNL
				} else {
					end = limit
					break
				}
			}
			limit = end
			continue

		case patOpSetLimit:
			maxBytes := int(uint16(code[pc]) | (uint16(code[pc+1]) << 8))
			pc += 2
			if cur+maxBytes < limit {
				limit = cur + maxBytes
			}
			continue

		case patOpTableHas:
			tIdx := code[pc]
			a := marks[code[pc+1]]
			b := marks[code[pc+2]]
			pc += 3
			if cm.tables[tIdx].Lookup(src[a:b]) == limn.Plain {
				goto doFail
			}
			continue

		case patOpStdNum:
			if cur >= limit || (!cursor.IsDigit(src[cur]) && (src[cur] != '.' || cur+1 >= limit || !cursor.IsDigit(src[cur+1]))) {
				goto doFail
			}
			end := cursor.ScanNumber(src, cur)
			if end > limit {
				end = limit
			}
			cur = end
			continue

		case patOpScanEscape:
			if cur >= limit {
				goto doFail
			}
			end := cursor.ScanEscape(src, cur)
			if end > limit {
				end = limit
			}
			cur = end
			continue

		case patOpSkipToLimit:
			cur = limit
			continue

		case patOpScanIndentBlock:
			startSlot := code[pc]
			endSlot := code[pc+1]
			pc += 2
			hdrEnd := cur
			if hdrEnd > 0 && src[hdrEnd-1] == '\n' {
				hdrEnd--
			}
			hdrStart := hdrEnd
			for hdrStart > 0 && src[hdrStart-1] != '\n' {
				hdrStart--
			}
			parentIndent := 0
			for hdrStart+parentIndent < hdrEnd && src[hdrStart+parentIndent] == ' ' {
				parentIndent++
			}
			for hdrStart+parentIndent+1 < hdrEnd && src[hdrStart+parentIndent] == '-' && src[hdrStart+parentIndent+1] == ' ' {
				q := hdrStart + parentIndent + 1
				for q < hdrEnd && src[q] == ' ' {
					q++
				}
				if q < hdrEnd && src[q] != '|' && src[q] != '>' {
					parentIndent = q - hdrStart
				} else {
					break
				}
			}
			minIndent := -1
			if capEnd == capStart+1 && src[capStart] >= '1' && src[capStart] <= '9' {
				minIndent = parentIndent + int(src[capStart]-'0')
			}
			firstStart := -1
			lastContentEnd := cur
			pos := cur
			for pos < limit {
				le := limit
				if nl := strings.IndexByte(src[pos:limit], '\n'); nl >= 0 {
					le = pos + nl
				}
				indent := 0
				for pos+indent < le && src[pos+indent] == ' ' {
					indent++
				}
				k := pos + indent
				for k < le && (src[k] == ' ' || src[k] == '\t' || src[k] == '\r') {
					k++
				}
				if k == le {
					if le == limit {
						break
					}
					pos = le + 1
					continue
				}
				if minIndent < 0 {
					if indent <= parentIndent {
						break
					}
					minIndent = indent
				} else if indent < minIndent {
					break
				}
				contentEnd := le
				if contentEnd > pos && src[contentEnd-1] == '\r' {
					contentEnd--
				}
				if firstStart < 0 {
					firstStart = pos + indent
				}
				lastContentEnd = contentEnd
				if le == limit {
					break
				}
				pos = le + 1
			}
			if firstStart < 0 {
				marks[startSlot] = cur
				marks[endSlot] = cur
			} else {
				marks[startSlot] = firstStart
				marks[endSlot] = lastContentEnd
				cur = lastContentEnd
			}
			continue
		}

	doFail:
		if sp == 0 {
			return 0, false
		}
		sp--
		f := bt[sp]
		cur = int(f.cur)
		limit = int(f.limit)
		capStart = int(f.capStart)
		capEnd = int(f.capEnd)
		pc = int(f.failPC)
		nActs = int(f.nActs)
	}
}
