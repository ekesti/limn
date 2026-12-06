package vm

import (
	"strings"
	"sync"

	"github.com/ekesti/limn"
)

const actKindEmbed limn.TokenKind = 0x80

type patAction struct {
	a, b             uint32
	kind             limn.TokenKind
	mode, arg1, arg2 uint8
}

type patBT struct {
	cur, limit uint32
	failPC     uint16
	nActs      uint8
}

type patScratch struct {
	bt   [32]patBT
	acts [16]patAction
}

var patScratchPool = sync.Pool{New: func() any { return new(patScratch) }}

func getPatScratch() *patScratch { return patScratchPool.Get().(*patScratch) }

func findNL(src string, start, limit int) int {
	if nl := strings.IndexByte(src[start:limit], '\n'); nl >= 0 {
		return start + nl
	}
	return limit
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
	end, c0 := limit-clen, closeStr[0]
	foldFirst := fold && ((c0 >= 'A' && c0 <= 'Z') || (c0 >= 'a' && c0 <= 'z'))
	for i := cur; i <= end; i++ {
		if !foldFirst {
			idx := strings.IndexByte(src[i:end+1], c0)
			if idx < 0 {
				return -1
			}
			i += idx
		} else if (src[i] | 0x20) != (c0 | 0x20) {
			continue
		}
		if matchPrefix(src, i, closeStr, fold) && (afterMask == nil || i+clen >= limit || afterMask.has(src[i+clen])) {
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

type patOuter struct {
	mode  uint8
	stack []byte
	trans vmTrans
}

func flushPatActs(src string, acts []patAction, marks *[16]uint32, lastClose closeCond, outer *patOuter, cm *compiledVM, e *limn.Emitter) {
	for i := 1; i < len(acts); i++ {
		act := acts[i]
		j := i - 1
		for j >= 0 && acts[j].a > act.a {
			acts[j+1] = acts[j]
			j--
		}
		acts[j+1] = act
	}
	for i := range acts {
		if e.Stopped() {
			break
		}
		act := &acts[i]
		a, b := int(act.a), int(act.b)
		if b <= a {
			continue
		}
		if act.kind != actKindEmbed {
			if act.kind != limn.Plain {
				e.EmitVM(a, b, act.kind)
			}
			continue
		}
		trackOK := act.mode&4 != 0 && outer != nil && lastClose.tag != 0
		var target embedTarget
		switch act.mode & 3 {
		case 0:
			target = embedTarget{tag: targetKindDirect, idx: act.arg1, fallback: limn.TokenKind(act.arg2)}
		case 1, 2:
			lang := cm.strings[act.arg1]
			if act.mode&3 == 2 {
				lang = src[marks[act.arg1]:marks[act.arg2]]
			}
			target = embedTarget{tag: targetKindLookup, fallback: limn.Plain, lang: lang}
			if trackOK && (lang == "" || len(lang) > 255 || e.Lookup(lang) == nil) {
				trackOK = false
			}
		case 3:
			target = embedTarget{tag: targetKindSelfMode, idx: act.arg1, fallback: limn.TokenKind(act.arg2)}
		}
		var fr string
		if trackOK {
			cc := lastClose
			if cc.tag == closeKindLineDelim {
				if len(cc.delim) == 0 || len(cc.delim) > 255 {
					trackOK = false
				} else {
					cc.closeKind = limn.TokenKind(act.mode >> 3)
				}
			}
			if trackOK {
				afterMode, afterStack := applyTransSlice(outer.mode, outer.stack, outer.trans)
				fr = encodeEmbedFrame(embedFrame{outerMode: afterMode, outerStack: afterStack, close: cc, target: target})
			}
		}
		dispatchEmbed(src, a, b, target, cm, e, false, fr)
	}
}

func runPat(src string, startPos, limit int, startOff uint16, cm *compiledVM, e *limn.Emitter, outer *patOuter, ps *patScratch, btBase int) (int, bool) {
	code := cm.patCode
	pc, cur, nActs, sp := int(startOff), startPos, 0, btBase
	var marks [16]uint32
	bt, acts := &ps.bt, &ps.acts
	hasCP := outer != nil
	var lastClose closeCond

	for {
		op := code[pc]
		pc++
		switch op {
		case patOpRet:
			if e != nil && nActs > 0 {
				flushPatActs(src, acts[:nActs], &marks, lastClose, outer, cm, e)
			}
			return cur, true

		case patOpByte:
			b := code[pc]
			pc++
			if cur >= limit || src[cur] != b {
				goto doFail
			}
			cur++

		case patOpLit:
			s := cm.strings[code[pc]]
			pc++
			if limit-cur < len(s) || src[cur:cur+len(s)] != s {
				goto doFail
			}
			cur += len(s)

		case patOpLitFold:
			s := cm.strings[code[pc]]
			pc++
			if !matchPrefix(src[:limit], cur, s, true) {
				goto doFail
			}
			cur += len(s)

		case patOpClass:
			m := &cm.masks[code[pc]]
			pc++
			if cur >= limit || !m.has(src[cur]) {
				goto doFail
			}
			if src[cur] >= 0x80 {
				cur = min(skipUTF8Char(src, cur), limit)
			} else {
				cur++
			}

		case patOpSpan0, patOpSpan1:
			m := &cm.masks[code[pc]]
			pc++
			if op == patOpSpan1 {
				if cur >= limit || !m.has(src[cur]) {
					goto doFail
				}
				cur++
			}
			for cur < limit && m.has(src[cur]) {
				cur++
			}

		case patOpSpanRange:
			m, minLen, maxLen := &cm.masks[code[pc]], int(code[pc+1]), int(code[pc+2])
			pc += 3
			count := 0
			for cur < limit && (maxLen == 0 || count < maxLen) && m.has(src[cur]) {
				if src[cur] >= 0x80 {
					cur = min(skipUTF8Char(src, cur), limit)
				} else {
					cur++
				}
				count++
			}
			if count < minLen {
				goto doFail
			}

		case patOpAnyUtf8:
			if cur >= limit {
				goto doFail
			}
			cur = min(skipUTF8Char(src, cur), limit)

		case patOpAssert:
			kind := code[pc]
			pc++
			var ok bool
			switch kind {
			case 0:
				ok = cur >= limit
			case 1:
				ok = cur >= limit || src[cur] == '\n' || (src[cur] == '\r' && cur+1 < limit && src[cur+1] == '\n')
			case 2:
				ok = cur == 0 && (e == nil || !e.Resumed())
			case 3:
				ok = cur >= limit || isWordSpace(src[cur])
			}
			if !ok {
				goto doFail
			}

		case patOpChoice8, patOpChoice16:
			var rel int
			if op == patOpChoice8 {
				rel = int(int8(code[pc]))
				pc++
			} else {
				rel = int(int16(u16le(code, pc)))
				pc += 2
			}
			failPC := pc + rel
			if code[pc] == patOpByte {
				if cur >= limit || src[cur] != code[pc+1] {
					pc = failPC
					continue
				}
			} else if code[pc] == patOpLit {
				s := cm.strings[code[pc+1]]
				if limit-cur < len(s) || (len(s) > 0 && src[cur] != s[0]) {
					pc = failPC
					continue
				}
			}
			if sp < len(bt) {
				bt[sp] = patBT{uint32(cur), uint32(limit), uint16(failPC), uint8(nActs)}
				sp++
			}

		case patOpCommit8, patOpCommit16:
			var rel int
			if op == patOpCommit8 {
				rel = int(int8(code[pc]))
				pc++
			} else {
				rel = int(int16(u16le(code, pc)))
				pc += 2
			}
			if sp > btBase {
				sp--
			}
			pc += rel

		case patOpLook:
			hdr := code[pc]
			pc++
			subLen := int(code[pc])
			if hdr&2 != 0 {
				subLen = int(u16le(code, pc))
				pc += 2
			} else {
				pc++
			}
			subOff := uint16(pc)
			pc += subLen
			var matched bool
			if subLen == 3 && code[subOff+2] == patOpRet {
				switch code[subOff] {
				case patOpByte:
					matched = cur < limit && src[cur] == code[subOff+1]
				case patOpClass:
					matched = cur < limit && cm.masks[code[subOff+1]].has(src[cur])
				case patOpLit:
					s := cm.strings[code[subOff+1]]
					matched = limit-cur >= len(s) && src[cur:cur+len(s)] == s
				default:
					_, matched = runPat(src, cur, limit, subOff, cm, nil, nil, ps, sp)
				}
			} else {
				_, matched = runPat(src, cur, limit, subOff, cm, nil, nil, ps, sp)
			}
			if matched == (hdr&1 != 0) {
				goto doFail
			}

		case patOpMark:
			marks[code[pc]] = uint32(cur)
			pc++

		case patOpEmitCur, patOpEmitSpan:
			a := int(marks[code[pc]])
			b := cur
			var kf uint8
			if op == patOpEmitCur {
				kf = code[pc+1]
				pc += 2
			} else {
				b, kf = int(marks[code[pc+1]]), code[pc+2]
				pc += 3
			}
			if kf&0x80 != 0 {
				b = trimRightHSpace(src, a, b)
				if b <= a {
					goto doFail
				}
			}
			if e != nil && nActs < len(acts) {
				acts[nActs] = patAction{a: uint32(a), b: uint32(b), kind: limn.TokenKind(kf & 0x7f)}
				nActs++
			}

		case patOpEmitTable:
			a, b := int(marks[code[pc]]), int(marks[code[pc+1]])
			la, lb := int(marks[code[pc+2]]), int(marks[code[pc+3]])
			tIdx, fb, flags := code[pc+4], limn.TokenKind(code[pc+5]), code[pc+6]
			pc += 7
			if flags&1 != 0 {
				b, lb = trimRightHSpace(src, a, b), trimRightHSpace(src, la, lb)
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

		case patOpEmbed:
			if e != nil && nActs < len(acts) {
				acts[nActs] = patAction{marks[code[pc]], marks[code[pc+1]], actKindEmbed, code[pc+2], code[pc+3], code[pc+4]}
				nActs++
			}
			pc += 5

		case patOpBalanced:
			var ok bool
			cur, pc, ok = runPatBalanced(src, cur, limit, code, pc, &marks, cm, ps, sp)
			if !ok {
				goto doFail
			}

		case patOpUntil:
			strIdx, flags := code[pc], code[pc+1]
			pc += 2
			afterMaskIdx := noMask
			var afterMask *bitMask
			if flags&2 != 0 {
				afterMaskIdx = code[pc]
				afterMask = &cm.masks[afterMaskIdx]
				pc++
			}
			endSlot := code[pc]
			pc++
			closeStr := cm.strings[strIdx]
			endPos := limit
			if idx := findUntil(src, cur, limit, closeStr, flags&1 != 0, afterMask); idx >= 0 {
				if flags&4 != 0 {
					idx += len(closeStr)
				}
				endPos = idx
			}
			marks[endSlot] = uint32(endPos)
			cur = endPos
			if hasCP && flags&4 == 0 {
				lastClose = closeCond{tag: closeKindUntil, strIdx: strIdx, flags: flags, afterMaskIdx: afterMaskIdx}
			}

		case patOpScanDelimClose:
			be, ce := scanDelimClose(src, cur, limit, int(marks[code[pc]]), int(marks[code[pc+1]]), code[pc+2], code[pc+3], code[pc+4], cm)
			marks[code[pc+5]], marks[code[pc+6]], cur = uint32(be), uint32(ce), ce
			pc += 7

		case patOpScanLineClose:
			delim := src[marks[code[pc]]:marks[code[pc+1]]]
			flags, maxLead := code[pc+2], code[pc+3]
			be, ce := scanLineClose(src, cur, limit, delim, flags, maxLead)
			marks[code[pc+4]], marks[code[pc+5]], cur = uint32(be), uint32(ce), ce
			if hasCP {
				lastClose = closeCond{tag: closeKindLineDelim, flags: flags, maxLead: maxLead, delim: delim}
			}
			pc += 6

		case patOpScanIndentBlock:
			idA, idB := code[pc+1], code[pc+2]
			idStart, idEnd := -1, -1
			if idA != 0xff && idB != 0xff {
				idStart, idEnd = int(marks[idA]), int(marks[idB])
			}
			bs, be := scanIndentBlock(src, cur, limit, int(marks[code[pc]]), idStart, idEnd, code[pc+3])
			marks[code[pc+4]], marks[code[pc+5]], cur = uint32(bs), uint32(be), be
			pc += 6

		case patOpSetLimit:
			if maxBytes := int(u16le(code, pc)); limit-cur > maxBytes {
				lim := cur + maxBytes
				for lim > cur && lim < limit && src[lim]&0xc0 == 0x80 {
					lim--
				}
				limit = lim
			}
			pc += 2

		case patOpStdNum:
			if cur >= limit || (!isDigit(src[cur]) && (src[cur] != '.' || cur+1 >= limit || !isDigit(src[cur+1]))) {
				goto doFail
			}
			cur = min(scanNumber(src, cur), limit)

		case patOpScanEscape:
			escFlags := code[pc]
			pc++
			if cur >= limit {
				goto doFail
			}
			cur = min(scanEscape(src, cur, escFlags), limit)
		}
		continue

	doFail:
		if sp == btBase {
			return 0, false
		}
		sp--
		f := bt[sp]
		cur, limit, pc, nActs = int(f.cur), int(f.limit), int(f.failPC), int(f.nActs)
	}
}

func runPatBalanced(src string, cur, limit int, code string, pc int, marks *[16]uint32, cm *compiledVM, ps *patScratch, sp int) (int, int, bool) {
	openB, closeB, flags := code[pc], code[pc+1], code[pc+2]
	pc += 3
	var stopMask, skipGuard *bitMask
	var skipOff uint16
	if flags&2 != 0 {
		stopMask = &cm.masks[code[pc]]
		pc++
	}
	if flags&4 != 0 {
		skipGuard = &cm.masks[code[pc]]
		skipOff = u16le(code, pc+1)
		pc += 3
	}
	innerSlot, outerSlot := code[pc], code[pc+1]
	pc += 2
	depth, hitStop := 1, false
	for cur < limit && depth > 0 {
		ch := src[cur]
		if skipGuard != nil && skipGuard.has(ch) {
			if next, ok := runPat(src, cur, limit, skipOff, cm, nil, nil, ps, sp); ok && next > cur {
				cur = next
				continue
			}
		}
		if stopMask != nil && stopMask.has(ch) {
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
		marks[innerSlot], marks[outerSlot] = uint32(cur-1), uint32(cur)
		return cur, pc, true
	}
	if flags&1 != 0 || hitStop {
		return cur, pc, false
	}
	marks[innerSlot], marks[outerSlot] = uint32(cur), uint32(cur)
	return cur, pc, true
}

func scanDelimClose(src string, cur, limit, capStart, capEnd int, preIdx, postB, flags uint8, cm *compiledVM) (int, int) {
	capStr := src[capStart:capEnd]
	if flags&1 != 0 {
		le := findNL(src, cur, limit)
		if idx := strings.Index(src[cur:le], capStr); idx >= 0 {
			end := cur + idx + len(capStr)
			return end, end
		}
		if cur < le {
			return le, le
		}
		return capStart, cur
	}
	preStr := cm.strings[preIdx]
	needPost := 0
	if postB != 0 {
		needPost = 1
	}
	for pos := cur; pos < limit; {
		var rel int
		if len(preStr) == 1 {
			rel = strings.IndexByte(src[pos:limit], preStr[0])
		} else {
			rel = strings.Index(src[pos:limit], preStr)
		}
		if rel < 0 {
			break
		}
		qPos := pos + rel + len(preStr)
		if qPos+len(capStr)+needPost <= limit && src[qPos:qPos+len(capStr)] == capStr && (needPost == 0 || src[qPos+len(capStr)] == postB) {
			return pos + rel, qPos + len(capStr) + needPost
		}
		pos += rel + 1
	}
	return limit, limit
}

func scanLineClose(src string, cur, limit int, capStr string, flags, maxLead uint8) (int, int) {
	capLen := len(capStr)
	if flags&lcFenceRepeat != 0 {
		if capLen == 0 {
			return limit, limit
		}
		capCh, ml := capStr[0], int(maxLead)
		for pos := cur; pos < limit; {
			le := findNL(src, pos, limit)
			j := pos
			for j < le && j < pos+ml && src[j] == ' ' {
				j++
			}
			cnt := 0
			for j+cnt < le && src[j+cnt] == capCh {
				cnt++
			}
			if cnt >= capLen && trimRightHSpace(src, j+cnt, le) == j+cnt {
				return pos, le
			}
			if le == limit {
				break
			}
			pos = le + 1
		}
		return limit, limit
	}

	stripSpace, stripTab, allowTrail := flags&lcStripSpace != 0, flags&lcStripTab != 0, flags&lcAllowTrail != 0
	for pos := cur; pos < limit; {
		le := findNL(src, pos, limit)
		j := pos
		for j < le && ((stripSpace && src[j] == ' ') || (stripTab && src[j] == '\t')) {
			j++
		}
		contentEnd := le
		if contentEnd > j && src[contentEnd-1] == '\r' {
			contentEnd--
		}
		if allowTrail {
			if contentEnd-j >= capLen && src[j:j+capLen] == capStr {
				after := j + capLen
				isWord := after < contentEnd && (isDigit(src[after]) || (src[after] >= 'a' && src[after] <= 'z') || (src[after] >= 'A' && src[after] <= 'Z') || src[after] == '_' || src[after] >= 0x80)
				if !isWord {
					if after == contentEnd {
						return pos, le
					}
					return pos, after
				}
			}
		} else if contentEnd-j == capLen && src[j:contentEnd] == capStr {
			return pos, le
		}
		if le == limit {
			break
		}
		pos = le + 1
	}
	return limit, limit
}

func scanIndentBlock(src string, cur, limit, blockStart, idStart, idEnd int, prefixB byte) (int, int) {
	hdrEnd := cur
	if hdrEnd > 0 && src[hdrEnd-1] == '\n' {
		hdrEnd--
	}
	hdrStart := hdrEnd
	for hdrStart > 0 && src[hdrStart-1] != '\n' {
		hdrStart--
	}
	allowTab := prefixB == 0
	parentIndent := 0
	for hdrStart+parentIndent < hdrEnd && (src[hdrStart+parentIndent] == ' ' || (allowTab && src[hdrStart+parentIndent] == '\t')) {
		parentIndent++
	}
	if prefixB != 0 {
		for hdrStart+parentIndent+1 < blockStart && src[hdrStart+parentIndent] == prefixB && src[hdrStart+parentIndent+1] == ' ' {
			q := hdrStart + parentIndent + 1
			for q < blockStart && src[q] == ' ' {
				q++
			}
			if q >= blockStart {
				break
			}
			parentIndent = q - hdrStart
		}
	}
	minIndent := -1
	if idStart >= 0 && idEnd == idStart+1 && src[idStart] >= '1' && src[idStart] <= '9' {
		minIndent = parentIndent + int(src[idStart]-'0')
	} else if allowTab {
		minIndent = parentIndent + 1
	}
	firstStart, lastContentEnd := -1, cur
	for pos := cur; pos < limit; {
		le := findNL(src, pos, limit)
		indent := 0
		for pos+indent < le && (src[pos+indent] == ' ' || (allowTab && src[pos+indent] == '\t')) {
			indent++
		}
		if trimRightHSpace(src, pos+indent, le) == pos+indent {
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
		return firstStart, lastContentEnd
	}
	return cur, cur
}
