package vm

import (
	"math/bits"
	"slices"

	"github.com/ekesti/limn"
)

type byteReader struct {
	s string
	p int
}

func (r *byteReader) u8() byte    { b := r.s[r.p]; r.p++; return b }
func (r *byteReader) u16() uint16 { v := u16le(r.s, r.p); r.p += 2; return v }
func (r *byteReader) trans() vmTrans {
	op := r.u8()
	if op == trStay || op == trPopReconsume {
		return vmTrans{op: op}
	}
	mode, retMode := r.u8(), uint8(0xff)
	if op == trPushRet {
		op, retMode = trPush, r.u8()
	}
	return vmTrans{op: op, mode: mode, retMode: retMode}
}

func internItem[T comparable](dst *[]T, v T, maxLen int) (uint8, bool) {
	if i := slices.Index(*dst, v); i >= 0 {
		return uint8(i), true
	}
	if len(*dst) >= maxLen {
		return 0, false
	}
	*dst = append(*dst, v)
	return uint8(len(*dst) - 1), true
}

func isSimpleLit(r *litRule) bool {
	return r.hdr&(hdrAtLineStart|hdrPrevMask) == 0 && r.flags&lfRequireSpaceAfter == 0 && r.nextMask == noMask
}

func (cm *compiledVM) isUncondSingleByte(rIdx uint8, b byte) bool {
	if ref := cm.ruleRefs[rIdx]; ref.op == opLit {
		if r := &cm.lits[ref.sub]; isSimpleLit(r) {
			fold := r.flags&lfCaseInsensitive != 0
			for _, s := range r.lits {
				if len(s) == 1 && sameByte(s[0], b, fold) {
					return true
				}
			}
		}
	}
	return false
}

func canEmitSingle(r *litRule, b byte) bool {
	if !isSimpleLit(r) || r.flags&lfCaseInsensitive != 0 {
		return false
	}
	for _, s := range r.lits {
		if len(s) > 1 && s[0] == b {
			return false
		}
	}
	return true
}

func (cm *compiledVM) isFastIdent(rIdx uint8) bool {
	ref := cm.ruleRefs[rIdx]
	return ref.op == opWord && ref.hdr&(hdrAtLineStart|hdrPrevMask) == 0 && cm.words[ref.sub].flags&wfRequireTableHit == 0
}

func (cm *compiledVM) ruleSecondBytes(rIdx uint8, b byte) (bitMask, bool) {
	ref := cm.ruleRefs[rIdx]
	var out bitMask
	switch ref.op {
	case opLit:
		r := &cm.lits[ref.sub]
		if r.flags&lfRequireSpaceAfter != 0 {
			return out, false
		}
		fold := r.flags&lfCaseInsensitive != 0
		for _, s := range r.lits {
			if len(s) == 0 || !sameByte(s[0], b, fold) {
				continue
			}
			if len(s) >= 2 {
				out.setFold(s[1], fold)
			} else if r.nextMask != noMask {
				out.or(&cm.masks[r.nextMask])
			} else {
				return out, false
			}
		}
	case opNumber:
		if cm.nums[ref.sub].flags&nfDotLeading != 0 && b == '.' {
			for d := byte('0'); d <= '9'; d++ {
				out.set(d)
			}
		}
	case opQuoted:
		r := &cm.quoted[ref.sub]
		fold := r.flags&qfPrefixFold != 0
		if len(r.prefix) == 0 || !sameByte(r.prefix[0], b, fold) {
			return out, false
		}
		if len(r.prefix) >= 2 {
			out.setFold(r.prefix[1], fold)
		} else {
			out.set(r.quoteByte)
		}
	case opComment:
		r := &cm.comments[ref.sub]
		if r.flags&cfBlock != 0 {
			if len(r.open) >= 2 && r.open[0] == b {
				out.set(r.open[1])
			}
		} else {
			for _, s := range r.lits {
				if len(s) == 0 || s[0] != b {
					continue
				}
				if len(s) < 2 {
					return out, false
				}
				out.set(s[1])
			}
		}
	}
	return out, !out.empty()
}

func (cm *compiledVM) tryBuildGuard(b byte, cs []uint8, fastIdentID int, guards *[]fastGuard, internChain func([]uint8) uint8) (uint8, bool) {
	last := cs[len(cs)-1]
	var g fastGuard
	if int(last) == fastIdentID {
		g.fallbackEm = sentinelIdent
	} else if ref := cm.ruleRefs[last]; ref.op == opLit && canEmitSingle(&cm.lits[ref.sub], b) {
		lr := &cm.lits[ref.sub]
		g.fallbackEm, g.fallbackTr = lr.emit, lr.trans
	} else {
		return 0, false
	}
	prefix := cs[:len(cs)-1]
	for _, pIdx := range prefix {
		ph := cm.ruleRefs[pIdx].hdr
		if ph&hdrAtLineStart != 0 {
			g.lineStart = true
			continue
		}
		if ph&hdrPrevMask != 0 {
			return 0, false
		}
		sub, ok := cm.ruleSecondBytes(pIdx, b)
		if !ok {
			return 0, false
		}
		g.mask.or(&sub)
	}
	g.chainIdx = internChain(prefix)
	return internItem(guards, g, maxGuardSlots)
}

func (cm *compiledVM) buildMode(rd *byteReader, ruleTriggers []bitMask) compiledMode {
	m := compiledMode{fastIdentIdx: noRule, defaultStopCnt: noStopFast}
	mflags := rd.u8()
	skipSpaces := mflags&mfSkipSpaces != 0
	if mflags&mfHasDefaultKind != 0 {
		m.defaultKind = limn.TokenKind(rd.u8())
	}
	if mflags&mfHasNewlineTrans != 0 {
		m.newlineTr = rd.trans()
	}
	if mflags&mfHasDefaultTrans != 0 {
		m.defaultTr = rd.trans()
	}
	nRules := int(rd.u8())
	modeRules := rd.s[rd.p : rd.p+nRules]
	rd.p += nRules

	var cands [256][]uint8
	for k := 0; k < nRules; k++ {
		rIdx := modeRules[k]
		tm := ruleTriggers[rIdx]
		for w := 0; w < 4; w++ {
			for bits64 := tm[w]; bits64 != 0; bits64 &= bits64 - 1 {
				b := w*64 + bits.TrailingZeros64(bits64)
				if cs := cands[b]; len(cs) == 0 || (cs[len(cs)-1] != rIdx && !cm.isUncondSingleByte(cs[len(cs)-1], byte(b))) {
					cands[b] = append(cs, rIdx)
				}
			}
		}
	}

	fastIdentID := -1
	for b := 0; b < 256; b++ {
		if cs := cands[b]; len(cs) == 1 && cm.isFastIdent(cs[0]) {
			fastIdentID = int(cs[0])
			break
		} else if fastIdentID < 0 && len(cs) >= 2 && cm.isFastIdent(cs[len(cs)-1]) {
			fastIdentID = int(cs[len(cs)-1])
		}
	}
	if fastIdentID >= 0 {
		m.fastIdentIdx = cm.ruleRefs[fastIdentID].sub
	}

	mergeWSNL := skipSpaces && len(cands['\n']) == 0 && m.newlineTr.op == trStay
	defAct := actDefaultRun
	if m.defaultTr.op == trPopReconsume || m.defaultTr.op == trSetReconsume {
		defAct = actPopReconsume
	}
	for b := range m.action {
		m.action[b] = defAct
	}
	if skipSpaces {
		wsAct := actSkipWS
		if mergeWSNL {
			wsAct = actSkipWSNL
		}
		m.action[' '], m.action['\t'], m.action['\r'] = wsAct, wsAct, wsAct
	}
	if mergeWSNL {
		m.action['\n'] = actSkipWSNL
	} else if m.newlineTr.op != trStay || m.defaultKind == limn.Plain || m.defaultTr.op != trStay {
		m.action['\n'] = actNewline
	}

	internChain := func(cs []uint8) uint8 {
		for idx, ex := range m.chains {
			if slices.Equal(ex, cs) {
				return uint8(idx)
			}
		}
		m.chains = append(m.chains, slices.Clone(cs))
		return uint8(len(m.chains) - 1)
	}
	directOrChain := func(rIdx uint8, cs []uint8) uint8 {
		if int(rIdx) < maxDirectRules {
			return actDirectBase + rIdx
		}
		return actChainBase + internChain(cs)
	}

	stopCnt := 0
	for b := 0; b < 256; b++ {
		if cs := cands[b]; len(cs) == 1 {
			rIdx := cs[0]
			if int(rIdx) == fastIdentID {
				m.action[b] = actIdent
			} else if ref := cm.ruleRefs[rIdx]; ref.op == opLit && canEmitSingle(&cm.lits[ref.sub], byte(b)) {
				lr := &cm.lits[ref.sub]
				if lr.trans.op == trStay && lr.emit != limn.Plain {
					m.action[b] = actEmitSingleBase + uint8(lr.emit)
				} else if slot, ok := internItem(&m.fastSingle, fastSingleLit{lr.emit, lr.trans}, maxEmitTransSlots); ok {
					m.action[b] = actEmitTransBase + slot
				} else {
					m.action[b] = directOrChain(rIdx, cs)
				}
			} else {
				m.action[b] = directOrChain(rIdx, cs)
			}
		} else if len(cs) >= 2 {
			if slot, ok := cm.tryBuildGuard(byte(b), cs, fastIdentID, &m.guards, internChain); ok {
				m.action[b] = actGuardBase + slot
			} else {
				m.action[b] = actChainBase + internChain(cs)
			}
		}
		if m.action[b] != actDefaultRun {
			if stopCnt < 3 {
				m.defaultStops[stopCnt] = byte(b)
			}
			stopCnt++
		}
	}
	if stopCnt <= 3 {
		m.defaultStopCnt = uint8(stopCnt)
	}
	return m
}

// BuildGrammar decodes a precompiled V2 Spec into a reusable Grammar.
func BuildGrammar(spec Spec) *limn.Grammar {
	tables := make([]wordTable, len(spec.Tables))
	var collectGroups func(int) []WordGroupSpec
	collectGroups = func(i int) []WordGroupSpec {
		if ts := spec.Tables[i]; ts.Base == 0 {
			return ts.Groups
		} else {
			return append(slices.Clone(collectGroups(int(ts.Base)-1)), ts.Groups...)
		}
	}
	for i, ts := range spec.Tables {
		tables[i] = newWordTable(ts.FoldCase, collectGroups(i)...)
	}

	pool, rd := spec.Pool, byteReader{s: spec.Code}
	numRules, numModes := int(rd.u8()), int(rd.u8())
	cm := &compiledVM{
		tables: tables, strings: pool.Strings, masks: pool.compiledMasks(), patCode: pool.PatCode,
		ruleRefs: make([]ruleRef, numRules), modes: make([]compiledMode, numModes),
		embeds: spec.Embeds, startMode: spec.StartMode,
	}

	ruleTriggers := make([]bitMask, numRules)
	for i := 0; i < numRules; i++ {
		op, hdr := rd.u8(), rd.u8()
		prevMask := noMask
		if hdr&hdrPrevMask != 0 {
			prevMask = rd.u8()
		}
		var trans vmTrans
		if hdr&hdrTrans != 0 {
			trans = rd.trans()
		}

		var trig bitMask
		switch op {
		case opLit:
			emit, flags, cnt := limn.TokenKind(rd.u8()), rd.u8(), int(rd.u8())
			fold, inline := flags&lfCaseInsensitive != 0, flags&lfInlineBytes != 0
			lits := make([]string, cnt)
			for j := range lits {
				if inline {
					lits[j] = rd.s[rd.p : rd.p+1]
					rd.p++
				} else {
					lits[j] = pool.Strings[rd.u8()]
				}
				if len(lits[j]) > 0 {
					trig.setFold(lits[j][0], fold)
				}
			}
			nextMask := noMask
			if flags&lfHasNextMask != 0 {
				nextMask = rd.u8()
			}
			cm.ruleRefs[i] = ruleRef{opLit, uint8(len(cm.lits)), hdr}
			cm.lits = append(cm.lits, litRule{hdr, prevMask, flags, nextMask, emit, trans, lits})

		case opWord:
			flags, startMask, contMask, tIdx := rd.u8(), rd.u8(), rd.u8(), rd.u8()
			trig = cm.masks[startMask]
			r := wordRule{
				hdr: hdr, prevMask: prevMask, flags: flags, contMask: contMask, tableIdx: tIdx,
				wordTransFold: tIdx != noTable && int(tIdx) < len(spec.Tables) && spec.Tables[tIdx].FoldCase,
				trans:         trans,
			}
			if flags&wfHasFallback != 0 {
				r.fallbackKind = limn.TokenKind(rd.u8())
			}
			if flags&wfHasWordTrans != 0 {
				r.wordTrans = make([]vmWordTrans, int(rd.u8()))
				for j := range r.wordTrans {
					w := pool.Strings[rd.u8()]
					r.wordTrans[j] = vmWordTrans{w, rd.trans()}
					if len(w) > 0 {
						r.wtFirstMask.set(wtTag(w[0], w[len(w)-1], len(w), r.wordTransFold))
					}
				}
			}
			if flags&wfHasKindTrans != 0 {
				r.kindTransKind, r.kindTrans = limn.TokenKind(rd.u8()), rd.trans()
			}
			r.checkStart, r.checkLen = uint16(len(cm.wordChecks)), (flags>>6)&3
			for ci := uint8(0); ci < r.checkLen; ci++ {
				ch := rd.u8()
				chk := vmWordCheck{
					when: ch & 3, kind: limn.TokenKind(rd.u8()),
					consume: ch&wcConsume != 0, noSpace: ch&wcNoSpace != 0,
					skipTable: rd.u8(), guardMask: rd.u8(), patOff: rd.u16(),
				}
				if ch&wcHasTrans != 0 {
					chk.trans = rd.trans()
				}
				cm.wordChecks = append(cm.wordChecks, chk)
				r.checkPhases |= 1 << chk.when
				if chk.consume || chk.noSpace {
					r.hasAdjCheck = true
					r.checkAdjMask.or(&cm.masks[chk.guardMask])
				} else {
					r.hasWSCheck = true
					r.checkWSMask.or(&cm.masks[chk.guardMask])
				}
			}
			cm.ruleRefs[i] = ruleRef{opWord, uint8(len(cm.words)), hdr}
			cm.words = append(cm.words, r)

		case opNumber:
			flags := rd.u8()
			if flags&nfDotLeading != 0 {
				trig.set('.')
			} else {
				for b := byte('0'); b <= '9'; b++ {
					trig.set(b)
				}
			}
			r := numRule{hdr: hdr, prevMask: prevMask, flags: flags, suffixMask: noMask, trans: trans}
			if flags&nfHasSuffix != 0 {
				r.suffixMask, r.suffixPat = rd.u8(), rd.u16()
			}
			cm.ruleRefs[i] = ruleRef{opNumber, uint8(len(cm.nums)), hdr}
			cm.nums = append(cm.nums, r)

		case opQuoted:
			r := quotedRule{hdr: hdr, prevMask: prevMask, quoteByte: rd.u8(), emit: limn.TokenKind(rd.u8()), flags: rd.u8(), trans: trans}
			if r.flags&qfHasPrefix != 0 {
				r.prefix = pool.Strings[rd.u8()]
			}
			if r.flags&qfHasEscFlags != 0 {
				r.escFlags = rd.u8()
			}
			if len(r.prefix) > 0 {
				trig.setFold(r.prefix[0], r.flags&qfPrefixFold != 0)
			} else {
				trig.set(r.quoteByte)
			}
			cm.ruleRefs[i] = ruleRef{opQuoted, uint8(len(cm.quoted)), hdr}
			cm.quoted = append(cm.quoted, r)

		case opComment:
			r := commentRule{hdr: hdr, prevMask: prevMask, flags: rd.u8(), trans: trans}
			if r.flags&cfBlock != 0 {
				r.open, r.closeStr = pool.Strings[rd.u8()], pool.Strings[rd.u8()]
				if len(r.open) > 0 {
					trig.set(r.open[0])
				}
			} else {
				r.lits = make([]string, int(rd.u8()))
				for j := range r.lits {
					r.lits[j] = pool.Strings[rd.u8()]
					if len(r.lits[j]) > 0 {
						trig.set(r.lits[j][0])
					}
				}
			}
			cm.ruleRefs[i] = ruleRef{opComment, uint8(len(cm.comments)), hdr}
			cm.comments = append(cm.comments, r)

		case opPat:
			trig = cm.masks[rd.u8()]
			cm.ruleRefs[i] = ruleRef{opPat, uint8(len(cm.pats)), hdr}
			cm.pats = append(cm.pats, patRule{hdr, prevMask, trans, rd.u16()})
		}
		ruleTriggers[i] = trig
	}

	for mi := range cm.modes {
		cm.modes[mi] = cm.buildMode(&rd, ruleTriggers)
	}
	return limn.NewGrammar(spec.Name, func(src string, e *limn.Emitter) { scanVM(src, cm, e) }, spec.Aliases...)
}
