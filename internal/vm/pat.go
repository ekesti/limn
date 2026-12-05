package vm

import (
	"strings"

	"github.com/ekesti/limn"
)

const actFlagEmbed uint8 = 1 << 0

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

type patOuter struct {
	mode  uint8
	stack []byte
	trans vmTrans
}

type pendingClose struct {
	tag          uint8
	bodyEnd      int
	closeEnd     int
	strIdx       uint8
	flags        uint8
	afterMaskIdx uint8
	ch           byte
	minLen       uint8
	maxLead      uint8
	delimStart   int
	delimEnd     int
}

func matchPendingClose(pc pendingClose, actIdx int, acts []patAction, b, cur int, src string) (closeCond, bool) {
	switch pc.tag {
	case closeKindUntil:
		if pc.flags&4 == 0 && b == pc.bodyEnd && actIdx+1 == len(acts) && cur == pc.bodyEnd {
			return closeCond{tag: closeKindUntil, strIdx: pc.strIdx, flags: pc.flags, afterMaskIdx: pc.afterMaskIdx}, true
		}
	case closeKindFence:
		if b != pc.bodyEnd || actIdx+2 != len(acts) {
			return closeCond{}, false
		}
		next := acts[actIdx+1]
		if next.flags&actFlagEmbed != 0 || int(next.a) != pc.bodyEnd || int(next.b) != pc.closeEnd {
			return closeCond{}, false
		}
		if cur == pc.closeEnd || (cur == pc.closeEnd+1 && pc.closeEnd < len(src) && src[pc.closeEnd] == '\n') {
			return closeCond{tag: closeKindFence, ch: pc.ch, minLen: pc.minLen, maxLead: pc.maxLead, closeKind: next.kind}, true
		}
	case closeKindLineDelim:
		if b != pc.bodyEnd || actIdx+2 != len(acts) || cur != pc.closeEnd {
			return closeCond{}, false
		}
		next := acts[actIdx+1]
		if next.flags&actFlagEmbed != 0 || int(next.a) != pc.bodyEnd || int(next.b) != pc.closeEnd {
			return closeCond{}, false
		}
		dLen := pc.delimEnd - pc.delimStart
		if dLen <= 0 || dLen > 64 {
			return closeCond{}, false
		}
		return closeCond{tag: closeKindLineDelim, flags: pc.flags, closeKind: next.kind, delim: src[pc.delimStart:pc.delimEnd]}, true
	}
	return closeCond{}, false
}

func runPat(src string, startPos, limit int, startOff uint16, cm *compiledVM, e *limn.Emitter, outer *patOuter, ps *patScratch, btBase int) (int, bool) {
	code := cm.patCode
	pc := int(startOff)
	cur := startPos
	var marks [16]int
	nActs := 0
	bt := &ps.bt
	acts := &ps.acts
	sp := btBase
	hasCP := outer != nil
	var pending pendingClose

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
					if e.Stopped() {
						break
					}
					act := &acts[i]
					a, b := int(act.a), int(act.b)
					if b <= a {
						continue
					}
					if act.flags&actFlagEmbed != 0 {
						var trackedCC closeCond
						var tracked bool
						var afterMode uint8
						var afterStack []byte
						if outer != nil {
							if cc, ok := matchPendingClose(pending, i, acts[:nActs], b, cur, src); ok {
								trackedCC = cc
								tracked = true
								afterMode, afterStack = applyTransSlice(outer.mode, outer.stack, outer.trans)
							}
						}
						var fr string
						switch act.mode {
						case 0:
							fb := limn.TokenKind(act.arg2)
							if tracked {
								fr = encodeEmbedFrame(embedFrame{outerMode: afterMode, outerStack: afterStack, close: trackedCC, target: embedTarget{tag: targetKindDirect, idx: act.arg1, fallback: fb}})
							}
							e.EmbedTracked(src, a, b, cm.embeds[act.arg1](), nil, fb, false, fr)
						case 1, 2:
							var lang string
							if act.mode == 1 {
								lang = cm.strings[act.arg1]
							} else {
								lang = src[marks[act.arg1]:marks[act.arg2]]
							}
							if lang == "" {
								e.Emit(a, b, limn.Plain)
								continue
							}
							g := e.Lookup(lang)
							if tracked && g != nil && len(lang) <= 255 {
								fr = encodeEmbedFrame(embedFrame{outerMode: afterMode, outerStack: afterStack, close: trackedCC, target: embedTarget{tag: targetKindLookup, fallback: limn.Plain, lang: lang}})
							}
							e.EmbedTracked(src, a, b, g, nil, limn.Plain, false, fr)
						case 3:
							targetMode := act.arg1
							fb := limn.TokenKind(act.arg2)
							if tracked {
								fr = encodeEmbedFrame(embedFrame{outerMode: afterMode, outerStack: afterStack, close: trackedCC, target: embedTarget{tag: targetKindSelfMode, idx: targetMode, fallback: fb}})
							}
							e.EmbedTracked(src, a, b, nil, func(sub string, child *limn.Emitter) {
								scanVMMode(sub, cm, targetMode, child)
							}, fb, false, fr)
						}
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
			if src[cur] >= 0x80 {
				cur = min(skipUTF8Char(src, cur), limit)
			} else {
				cur++
			}
			continue

		case patOpSpan:
			m := &cm.masks[code[pc]]
			minLen := int(code[pc+1])
			maxLen := int(code[pc+2])
			pc += 3
			if maxLen == 0 && minLen <= 1 {
				start := cur
				s := src[cur:limit]
				k := 0
				for k < len(s) && hasBit(m, s[k]) {
					k++
				}
				cur += k
				if cur-start < minLen {
					goto doFail
				}
			} else {
				count := 0
				for cur < limit && (maxLen == 0 || count < maxLen) {
					b := src[cur]
					if !hasBit(m, b) {
						break
					}
					if b >= 0x80 {
						cur = min(skipUTF8Char(src, cur), limit)
					} else {
						cur++
					}
					count++
				}
				if count < minLen {
					goto doFail
				}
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
				ok = cur >= limit || src[cur] == '\n' || (src[cur] == '\r' && cur+1 < limit && src[cur+1] == '\n')
			case 2:
				ok = cur == 0 && (e == nil || !e.Resumed())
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
				_, matched = runPat(src, cur, limit, subOff, cm, nil, nil, ps, sp)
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
			if flags&1 != 0 {
				b = trimRightHSpace(src, a, b)
				if b <= a {
					goto doFail
				}
			}
			if e != nil && nActs < len(acts) {
				acts[nActs] = patAction{a: uint32(a), b: uint32(b), kind: kind}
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
					if next, ok := runPat(src, cur, limit, skipOff, cm, nil, nil, ps, sp); ok && next > cur {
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
			strIdx := code[pc]
			closeStr := cm.strings[strIdx]
			flags := code[pc+1]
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
			idx := findUntil(src, cur, limit, closeStr, flags&1 != 0, afterMask)
			endPos := limit
			if idx >= 0 {
				if flags&4 != 0 {
					idx += len(closeStr)
				}
				endPos = idx
			}
			marks[endSlot] = endPos
			cur = endPos
			if hasCP && flags&4 == 0 {
				pending = pendingClose{
					tag:          closeKindUntil,
					bodyEnd:      endPos,
					strIdx:       strIdx,
					flags:        flags,
					afterMaskIdx: afterMaskIdx,
				}
			}
			continue

		case patOpScanFenceClose:
			capStart, capEnd := marks[code[pc]], marks[code[pc+1]]
			maxLead := code[pc+2]
			bodyEnd, closeEnd := scanFenceClose(src, cur, limit, src[capStart], capEnd-capStart, int(maxLead))
			marks[code[pc+3]] = bodyEnd
			marks[code[pc+4]] = closeEnd
			cur = closeEnd
			if hasCP && capEnd > capStart {
				minLen := capEnd - capStart
				if minLen > 255 {
					minLen = 255
				}
				pending = pendingClose{
					tag:      closeKindFence,
					bodyEnd:  bodyEnd,
					closeEnd: closeEnd,
					ch:       src[capStart],
					minLen:   uint8(minLen),
					maxLead:  maxLead,
				}
			}
			pc += 5
			continue

		case patOpScanDelimClose:
			capStart := marks[code[pc]]
			capEnd := marks[code[pc+1]]
			preIdx := code[pc+2]
			postB := code[pc+3]
			flags := code[pc+4]
			bodyEnd, closeEnd := scanDelimClose(src, cur, limit, capStart, capEnd, preIdx, postB, flags, cm)
			marks[code[pc+5]] = bodyEnd
			marks[code[pc+6]] = closeEnd
			cur = closeEnd
			pc += 7
			continue

		case patOpScanLineClose:
			delimStart, delimEnd := marks[code[pc]], marks[code[pc+1]]
			flags := code[pc+2]
			bodyEnd, closeEnd := scanLineClose(src, cur, limit, src[delimStart:delimEnd], flags)
			marks[code[pc+3]] = bodyEnd
			marks[code[pc+4]] = closeEnd
			cur = closeEnd
			if hasCP {
				pending = pendingClose{
					tag:        closeKindLineDelim,
					bodyEnd:    bodyEnd,
					closeEnd:   closeEnd,
					delimStart: delimStart,
					delimEnd:   delimEnd,
					flags:      flags,
				}
			}
			pc += 5
			continue

		case patOpScanIndentBlock:
			idA, idB := code[pc+1], code[pc+2]
			idStart, idEnd := -1, -1
			if idA != 0xff && idB != 0xff {
				idStart, idEnd = marks[idA], marks[idB]
			}
			bodyStart, bodyEnd := scanIndentBlock(src, cur, limit, marks[code[pc]], idStart, idEnd, code[pc+3])
			marks[code[pc+4]] = bodyStart
			marks[code[pc+5]] = bodyEnd
			cur = bodyEnd
			pc += 6
			continue

		case patOpSetLimit:
			maxCp := int(uint16(code[pc]) | (uint16(code[pc+1]) << 8))
			pc += 2
			if limit-cur > maxCp {
				p := cur
				for rem := maxCp; p < limit && rem > 0; rem-- {
					if src[p] >= 0x80 {
						p = min(skipUTF8Char(src, p), limit)
					} else {
						p++
					}
				}
				limit = p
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
			escFlags := code[pc]
			pc++
			if cur >= limit {
				goto doFail
			}
			end := scanEscape(src, cur, escFlags)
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

func scanFenceClose(src string, cur, limit int, capCh byte, capLen, maxLead int) (int, int) {
	for pos := cur; pos < limit; {
		le := findNL(src, pos, limit)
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
				return pos, le
			}
		}
		if le == limit {
			break
		}
		pos = le + 1
	}
	return limit, limit
}

func scanDelimClose(src string, cur, limit, capStart, capEnd int, preIdx, postB, flags uint8, cm *compiledVM) (int, int) {
	capStr := src[capStart:capEnd]
	capLen := capEnd - capStart
	if flags&1 != 0 {
		le := findNL(src, cur, limit)
		if idx := strings.Index(src[cur:le], capStr); idx >= 0 {
			end := cur + idx + capLen
			return end, end
		}
		if cur < le {
			return le, le
		}
		return capStart, cur
	}
	preStr := cm.strings[preIdx]
	preLen := len(preStr)
	needPost := 0
	if postB != 0 {
		needPost = 1
	}
	for pos := cur; pos < limit; {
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
			return pos + rel, qPos + capLen + needPost
		}
		pos += rel + 1
	}
	return limit, limit
}

func scanLineClose(src string, cur, limit int, capStr string, flags uint8) (int, int) {
	capLen := len(capStr)
	stripSpace := (flags & 1) != 0
	stripTab := (flags & 2) != 0
	allowTrail := (flags & 4) != 0
	for pos := cur; pos < limit; {
		le := findNL(src, pos, limit)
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
			if q < blockStart {
				parentIndent = q - hdrStart
			} else {
				break
			}
		}
	}
	minIndent := -1
	if idStart >= 0 && idEnd == idStart+1 && src[idStart] >= '1' && src[idStart] <= '9' {
		minIndent = parentIndent + int(src[idStart]-'0')
	} else if allowTab {
		minIndent = parentIndent + 1
	}
	firstStart := -1
	lastContentEnd := cur
	for pos := cur; pos < limit; {
		le := findNL(src, pos, limit)
		indent := 0
		for pos+indent < le && (src[pos+indent] == ' ' || (allowTab && src[pos+indent] == '\t')) {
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
		return firstStart, lastContentEnd
	}
	return cur, cur
}
