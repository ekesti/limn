package vm

import (
	"strings"

	"github.com/ekesti/limn"
)

const (
	actFlagEmbed     uint8 = 1 << 0
	actFlagWordTable uint8 = 1 << 1
)

type patAction struct {
	a     uint32
	b     uint32
	kind  limn.TokenKind
	mode  uint8
	arg1  uint8
	arg2  uint8
	flags uint8
}

type patBT struct {
	cur    uint32
	limit  uint32
	failPC uint16
	nActs  uint8
}

type patScratch struct {
	bt   [32]patBT
	acts [16]patAction
}

func evalWordCheck(src string, end int, chk *vmWordCheck, cm *compiledVM, ps *patScratch) (int, bool) {
	p := end
	if !chk.consume && !chk.noSpace {
		p = skipHSpace(src, end)
	}
	if p < len(src) {
		if !hasBit(&chk.guard, src[p]) {
			return end, false
		}
	} else if !hasBit(&chk.guard, '\n') {
		return end, false
	}
	patEnd, ok := runPat(src, p, len(src), chk.patOff, cm, nil, ps, 0)
	if !ok {
		return end, false
	}
	if chk.consume {
		return patEnd, true
	}
	return end, true
}

func findUntil(src string, cur, limit int, closeStr string, fold bool, afterMask *bitMask) int {
	clen := len(closeStr)
	if clen == 0 || limit-cur < clen {
		return -1
	}
	if !fold && afterMask == nil {
		if idx := strings.Index(src[cur:limit], closeStr); idx >= 0 {
			return cur + idx
		}
		return -1
	}
	end := limit - clen
	c0 := closeStr[0]
	foldFirst := fold && ((c0 >= 'A' && c0 <= 'Z') || (c0 >= 'a' && c0 <= 'z'))
	if !foldFirst {
		for i := cur; i <= end; {
			idx := strings.IndexByte(src[i:end+1], c0)
			if idx < 0 {
				return -1
			}
			i += idx
			if matchPrefix(src, i, closeStr, fold) {
				if afterMask == nil || i+clen >= limit || hasBit(afterMask, src[i+clen]) {
					return i
				}
			}
			i++
		}
		return -1
	}
	c0lo := c0 | 0x20
	for i := cur; i <= end; i++ {
		if (src[i] | 0x20) != c0lo {
			continue
		}
		if !matchPrefix(src, i, closeStr, true) {
			continue
		}
		if afterMask == nil || i+clen >= limit || hasBit(afterMask, src[i+clen]) {
			return i
		}
	}
	return -1
}

func trimRightHSpace(src string, a, b int) int {
	for b > a && (src[b-1] == ' ' || src[b-1] == '\t' || src[b-1] == '\r') {
		b--
	}
	return b
}

func runPat(src string, startPos, limit int, startOff uint16, cm *compiledVM, e *limn.Emitter, ps *patScratch, btBase int) (int, bool) {
	code := cm.patCode
	pc := int(startOff)
	cur := startPos
	var marks [16]int
	nActs := 0
	bt := &ps.bt
	acts := &ps.acts
	sp := btBase

	for {
		op := code[pc]
		pc++
		switch op {
		case patOpRet:
			if e != nil && nActs > 0 {
				for i := 1; i < nActs; i++ {
					if acts[i-1].a <= acts[i].a {
						continue
					}
					act := acts[i]
					j := i - 1
					for j >= 0 && acts[j].a > act.a {
						acts[j+1] = acts[j]
						j--
					}
					acts[j+1] = act
				}
				for i := 0; i < nActs; i++ {
					act := &acts[i]
					a, b := int(act.a), int(act.b)
					if b <= a {
						continue
					}
					if act.flags&actFlagEmbed != 0 {
						switch act.mode {
						case 0:
							e.Embed(src, a, b, cm.embeds[act.arg1](), limn.TokenKind(act.arg2))
						case 1:
							e.Embed(src, a, b, e.Lookup(cm.strings[act.arg1]), limn.Plain)
						case 2:
							lang := src[marks[act.arg1]:marks[act.arg2]]
							if lang != "" {
								e.Embed(src, a, b, e.Lookup(lang), limn.Plain)
							} else {
								e.Emit(a, b, limn.Plain)
							}
						}
					} else if act.flags&actFlagWordTable != 0 {
						emitSpanWithTable(src, a, b, act.kind, &cm.tables[act.arg1], e)
					} else if act.kind != limn.Plain {
						e.Emit(a, b, act.kind)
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
			mIdx := code[pc]
			pc++
			if cur >= limit || !hasBit(&cm.masks[mIdx], src[cur]) {
				goto doFail
			}
			cur++
			continue

		case patOpSpan:
			m := &cm.masks[code[pc]]
			minLen := int(code[pc+1])
			maxLen := int(code[pc+2])
			pc += 3
			start := cur
			endLim := limit
			if maxLen > 0 && cur+maxLen < endLim {
				endLim = cur + maxLen
			}
			s := src[cur:endLim]
			k := 0
			for k < len(s) && hasBit(m, s[k]) {
				k++
			}
			cur += k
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
					cur:    uint32(cur),
					limit:  uint32(limit),
					failPC: failOff,
					nActs:  uint8(nActs),
				}
				sp++
			}
			continue

		case patOpCommit:
			jumpOff := int(uint16(code[pc]) | (uint16(code[pc+1]) << 8))
			if sp > btBase {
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
			if subOp == patOpClass && code[subOff+2] == patOpRet {
				if cur < limit {
					matched = hasBit(&cm.masks[code[subOff+1]], src[cur])
				}
			} else if subOp == patOpLit && code[subOff+2] == patOpRet {
				s := cm.strings[code[subOff+1]]
				slen := len(s)
				matched = limit-cur >= slen && ((slen == 1 && src[cur] == s[0]) || (slen > 1 && src[cur:cur+slen] == s))
			} else {
				_, matched = runPat(src, cur, limit, subOff, cm, nil, ps, sp)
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
			var tIdx uint8
			if flags&1 != 0 {
				tIdx = code[pc]
				pc++
			}
			if flags&2 != 0 {
				b = trimRightHSpace(src, a, b)
				if b <= a {
					goto doFail
				}
			}
			if e != nil && nActs < len(acts) {
				var af uint8
				if flags&1 != 0 {
					af = actFlagWordTable
				}
				acts[nActs] = patAction{a: uint32(a), b: uint32(b), kind: kind, arg1: tIdx, flags: af}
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
			k := cm.tables[tIdx].lookup(src[la:lb])
			if k == limn.Plain {
				if flags&2 != 0 {
					goto doFail
				}
				k = fb
			}
			if e != nil && nActs < len(acts) {
				acts[nActs] = patAction{a: uint32(a), b: uint32(b), kind: k}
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
			if e != nil && nActs < len(acts) {
				acts[nActs] = patAction{a: uint32(a), b: uint32(b), mode: mode, arg1: arg1, arg2: arg2, flags: actFlagEmbed}
				nActs++
			}
			continue

		case patOpBalanced:
			openB := code[pc]
			closeB := code[pc+1]
			flags := code[pc+2]
			pc += 3
			requireClose := flags&1 != 0
			hasStop := flags&2 != 0
			hasSkip := flags&4 != 0
			var stopMask bitMask
			if hasStop {
				stopMask = cm.masks[code[pc]]
				pc++
			}
			var skipGuard bitMask
			var skipOff uint16
			if hasSkip {
				skipGuard = cm.masks[code[pc]]
				skipOff = uint16(code[pc+1]) | (uint16(code[pc+2]) << 8)
				pc += 3
			}
			innerSlot := code[pc]
			outerSlot := code[pc+1]
			pc += 2
			depth := 1
			hitStop := false
			for cur < limit && depth > 0 {
				ch := src[cur]
				if hasSkip && hasBit(&skipGuard, ch) {
					if next, ok := runPat(src, cur, limit, skipOff, cm, nil, ps, sp); ok && next > cur {
						cur = next
						continue
					}
				}
				if hasStop && hasBit(&stopMask, ch) {
					hitStop = true
					break
				}
				switch ch {
				case openB:
					depth++
				case closeB:
					depth--
				}
				cur++
			}
			if depth == 0 {
				marks[innerSlot] = cur - 1
				marks[outerSlot] = cur
			} else if requireClose || hitStop {
				goto doFail
			} else {
				marks[innerSlot] = cur
				marks[outerSlot] = cur
			}
			continue

		case patOpUntil:
			closeStr := cm.strings[code[pc]]
			flags := code[pc+1]
			pc += 2
			var afterMask *bitMask
			if flags&2 != 0 {
				afterMask = &cm.masks[code[pc]]
				pc++
			}
			endSlot := code[pc]
			pc++
			idx := findUntil(src, cur, limit, closeStr, flags&1 != 0, afterMask)
			if idx >= 0 {
				if flags&4 != 0 {
					idx += len(closeStr)
				}
				marks[endSlot] = idx
				cur = idx
			} else {
				marks[endSlot] = limit
				cur = limit
			}
			continue

		case patOpScanFenceClose:
			capStart := marks[code[pc]]
			capEnd := marks[code[pc+1]]
			maxLead := int(code[pc+2])
			bodyEndSlot := code[pc+3]
			closeEndSlot := code[pc+4]
			pc += 5
			capLen := capEnd - capStart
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
			continue

		case patOpScanDelimClose:
			capStart := marks[code[pc]]
			capEnd := marks[code[pc+1]]
			preStr := cm.strings[code[pc+2]]
			postB := code[pc+3]
			bodyEndSlot := code[pc+4]
			closeEndSlot := code[pc+5]
			pc += 6
			capStr := src[capStart:capEnd]
			capLen := capEnd - capStart
			preLen := len(preStr)
			needPost := 0
			if postB != 0 {
				needPost = 1
			}
			bodyEnd := limit
			closeEnd := limit
			pos := cur
			for pos < limit {
				var rel int
				if preLen == 1 {
					rel = strings.IndexByte(src[pos:limit], preStr[0])
				} else {
					rel = strings.Index(src[pos:limit], preStr)
				}
				if rel < 0 {
					break
				}
				qPos := pos + rel + preLen
				if qPos+capLen+needPost <= limit && src[qPos:qPos+capLen] == capStr && (needPost == 0 || src[qPos+capLen] == postB) {
					bodyEnd = pos + rel
					closeEnd = qPos + capLen + needPost
					break
				}
				pos += rel + 1
			}
			marks[bodyEndSlot] = bodyEnd
			marks[closeEndSlot] = closeEnd
			cur = closeEnd
			continue

		case patOpScanInlineClose:
			capStart := marks[code[pc]]
			capEnd := marks[code[pc+1]]
			bodyEndSlot := code[pc+2]
			closeEndSlot := code[pc+3]
			pc += 4
			capStr := src[capStart:capEnd]
			capLen := capEnd - capStart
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
				marks[bodyEndSlot] = capStart
				marks[closeEndSlot] = cur
			}
			continue

		case patOpScanLineClose:
			capStart := marks[code[pc]]
			capEnd := marks[code[pc+1]]
			flags := code[pc+2]
			bodyEndSlot := code[pc+3]
			closeEndSlot := code[pc+4]
			pc += 5
			capStr := src[capStart:capEnd]
			capLen := capEnd - capStart
			stripSpace := (flags & 1) != 0
			stripTab := (flags & 2) != 0
			allowTrail := (flags & 4) != 0
			bodyEnd := limit
			closeEnd := limit
			pos := cur
			for pos < limit {
				le := limit
				if nl := strings.IndexByte(src[pos:limit], '\n'); nl >= 0 {
					le = pos + nl
				}
				j := pos
				if stripSpace || stripTab {
					for j < le && ((stripSpace && src[j] == ' ') || (stripTab && src[j] == '\t')) {
						j++
					}
				}
				contentEnd := le
				if contentEnd > j && src[contentEnd-1] == '\r' {
					contentEnd--
				}
				if allowTrail {
					if contentEnd-j >= capLen && src[j:j+capLen] == capStr {
						after := j + capLen
						isWord := false
						if after < contentEnd {
							b := src[after]
							isWord = (b >= 'a' && b <= 'z') || (b >= 'A' && b <= 'Z') || (b >= '0' && b <= '9') || b == '_' || b >= 0x80
						}
						if !isWord {
							bodyEnd = pos
							if after == contentEnd {
								closeEnd = le
							} else {
								closeEnd = after
							}
							break
						}
					}
				} else if contentEnd-j == capLen && src[j:contentEnd] == capStr {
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
			continue

		case patOpScanIndentBlock:
			blockStart := marks[code[pc]]
			idA := code[pc+1]
			idB := code[pc+2]
			prefixB := code[pc+3]
			startSlot := code[pc+4]
			endSlot := code[pc+5]
			pc += 6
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
			if prefixB != 0 {
				for hdrStart+parentIndent+1 < blockStart && src[hdrStart+parentIndent] == prefixB && src[hdrStart+parentIndent+1] == ' ' {
					q := hdrStart + parentIndent + 1
					for q < blockStart && src[q] == ' ' {
						q++
					}
					if q < blockStart {
						parentIndent = q - hdrStart
					} else {
						break
					}
				}
			}
			minIndent := -1
			if idA != 0xff && idB != 0xff {
				cs, ce := marks[idA], marks[idB]
				if ce == cs+1 && src[cs] >= '1' && src[cs] <= '9' {
					minIndent = parentIndent + int(src[cs]-'0')
				}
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
				wsEnd := pos + indent
				for wsEnd < le && (src[wsEnd] == ' ' || src[wsEnd] == '\t' || src[wsEnd] == '\r') {
					wsEnd++
				}
				if wsEnd == le {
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
			if firstStart >= 0 {
				marks[startSlot] = firstStart
				marks[endSlot] = lastContentEnd
				cur = lastContentEnd
			} else {
				marks[startSlot] = cur
				marks[endSlot] = cur
			}
			continue

		case patOpSetLimit:
			maxBytes := int(uint16(code[pc]) | (uint16(code[pc+1]) << 8))
			pc += 2
			if cur+maxBytes < limit {
				limit = cur + maxBytes
			}
			continue

		case patOpStdNum:
			if cur >= limit || (!isDigit(src[cur]) && (src[cur] != '.' || cur+1 >= limit || !isDigit(src[cur+1]))) {
				goto doFail
			}
			end := scanNumber(src, cur)
			if end > limit {
				end = limit
			}
			cur = end
			continue

		case patOpScanEscape:
			if cur >= limit {
				goto doFail
			}
			end := scanEscape(src, cur)
			if end > limit {
				end = limit
			}
			cur = end
			continue
		}

	doFail:
		if sp == btBase {
			return 0, false
		}
		sp--
		f := bt[sp]
		cur = int(f.cur)
		limit = int(f.limit)
		pc = int(f.failPC)
		nActs = int(f.nActs)
	}
}
