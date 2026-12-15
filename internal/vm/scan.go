package vm

import (
	"strings"

	"github.com/ekesti/limn"
)

func applyTrans(mode uint8, stack *[64]uint8, sp *int, tr vmTrans) uint8 {
	if tr.op == trSet {
		return tr.mode
	}
	switch tr.op {
	case trPush:
		if *sp < len(stack) {
			ret := tr.retMode
			if ret == 0xff {
				ret = mode
			}
			stack[*sp] = ret
			*sp++
		}
		return tr.mode
	case trPop:
		if *sp > 0 {
			*sp--
			return stack[*sp]
		}
		return tr.mode
	case trReset:
		*sp = 0
		return tr.mode
	default:
		return mode
	}
}

func applyReconsume(tr vmTrans, stack *[64]uint8, sp *int) uint8 {
	if tr.op != trSetReconsume && *sp > 0 {
		*sp--
		return stack[*sp]
	}
	return tr.mode
}

func applyTransSlice(mode uint8, stackIn []byte, tr vmTrans) (uint8, []byte) {
	var stack [64]uint8
	sp := min(len(stackIn), 64)
	copy(stack[:sp], stackIn[:sp])
	next := applyTrans(mode, &stack, &sp, tr)
	if sp == 0 {
		return next, nil
	}
	return next, append([]byte(nil), stack[:sp]...)
}

func dispatchEmbed(src string, a, b int, target embedTarget, cm *compiledVM, e *limn.Emitter, resumed bool, frame string) {
	switch target.tag {
	case targetKindDirect:
		var g *limn.Grammar
		if int(target.idx) < len(cm.embeds) {
			g = cm.embeds[target.idx]()
		}
		e.EmbedTracked(src, a, b, g, nil, target.fallback, resumed, frame)
	case targetKindLookup:
		if target.lang == "" {
			e.EmitVM(a, b, target.fallback)
			return
		}
		e.EmbedTracked(src, a, b, e.Lookup(target.lang), nil, target.fallback, resumed, frame)
	case targetKindSelfMode:
		sm := target.idx
		e.EmbedTracked(src, a, b, nil, func(sub string, child *limn.Emitter) {
			scanVMMode(sub, cm, sm, child)
		}, target.fallback, resumed, frame)
	}
}

func tryRuleChain(src string, i int, lineStart bool, chain []uint8, outerMode uint8, outerStack []byte, cm *compiledVM, e *limn.Emitter, ps **patScratch) (int, vmTrans, bool) {
	for _, rIdx := range chain {
		if end, tr, ok := execRule(src, i, lineStart, rIdx, outerMode, outerStack, cm, e, ps); ok {
			return end, tr, true
		}
		if e.Stopped() {
			return 0, vmTrans{}, false
		}
	}
	return 0, vmTrans{}, false
}

func scanVM(src string, cm *compiledVM, e *limn.Emitter) {
	scanVMMode(src, cm, cm.startMode, e)
}

func scanVMMode(src string, cm *compiledVM, startMode uint8, e *limn.Emitter) {
	if cp, frameIdx, ok := e.TakeResume(); ok {
		initMode, initStack, frames := limn.UnpackCheckpoint(cp, startMode)
		if frameIdx < len(frames) {
			resumeEmbedded(src, cm, cp, frames[frameIdx], frameIdx, e)
			return
		}
		if int(initMode) >= len(cm.modes) {
			initMode = startMode
		}
		scanVMRange(src, 0, cm, startMode, initMode, initStack, true, false, e)
		return
	}
	scanVMRange(src, 0, cm, startMode, startMode, nil, true, e.EmbedAtLineStart(), e)
}

func resumeEmbedded(src string, cm *compiledVM, cp limn.Checkpoint, rawFrame string, frameIdx int, e *limn.Emitter) {
	n := len(src)
	f := decodeEmbedFrame(rawFrame)
	bodyEnd, closeStart, closeEnd, closeKind := n, n, n, limn.Plain
	switch f.close.tag {
	case closeKindUntil:
		if int(f.close.strIdx) >= len(cm.strings) {
			scanVMRange(src, 0, cm, cm.startMode, cm.startMode, nil, true, false, e)
			return
		}
		var afterMask *bitMask
		if f.close.afterMaskIdx != noMask && int(f.close.afterMaskIdx) < len(cm.masks) {
			afterMask = &cm.masks[f.close.afterMaskIdx]
		}
		closeStr, fold := cm.strings[f.close.strIdx], f.close.flags&1 != 0
		if len(closeStr) > 1 && closeStr[0] == '\n' &&
			findUntil(src, 0, min(n, len(closeStr)), closeStr[1:], fold, afterMask) == 0 {
			bodyEnd, closeStart, closeEnd = 0, 0, 0
		} else if idx := findUntil(src, 0, n, closeStr, fold, afterMask); idx >= 0 {
			bodyEnd, closeStart, closeEnd = idx, idx, idx
		}
	case closeKindLineDelim:
		be, ce := scanLineClose(src, 0, n, f.close.delim, f.close.flags, f.close.maxLead)
		bodyEnd, closeStart, closeEnd, closeKind = be, be, ce, f.close.closeKind
	}

	if bodyEnd > 0 {
		e.SetResume(cp, frameIdx+1)
		dispatchEmbed(src, 0, bodyEnd, f.target, cm, e, true, rawFrame)
	}
	if e.Stopped() {
		return
	}
	if closeEnd > closeStart && closeKind != limn.Plain {
		e.EmitVM(closeStart, closeEnd, closeKind)
	}
	if closeEnd < n {
		outerMode := f.outerMode
		if int(outerMode) >= len(cm.modes) {
			outerMode = cm.startMode
		}
		scanVMRange(src, closeEnd, cm, cm.startMode, outerMode, f.outerStack, closeEnd == 0 || src[closeEnd-1] == '\n', closeEnd > 0, e)
	}
}

func scanVMRange(src string, startPos int, cm *compiledVM, startMode, initMode uint8, initStack []byte, initLineStart, emitCPAtStart bool, e *limn.Emitter) {
	n := len(src)
	if startPos >= n {
		return
	}
	var stack [64]uint8
	var ps *patScratch
	sp := min(len(initStack), 64)
	for idx := 0; idx < sp; idx++ {
		if int(initStack[idx]) < len(cm.modes) {
			stack[idx] = initStack[idx]
		} else {
			stack[idx] = startMode
		}
	}
	mode := initMode
	m := &cm.modes[mode]
	i, lineStart, hasCP := startPos, initLineStart, e.CheckpointsActive()
	lastCP := startPos
	if emitCPAtStart {
		lastCP = -1
	}

	for i < n && !e.Stopped() {
		if hasCP && lineStart && i != lastCP && ((i == 0 && emitCPAtStart) || (i > 0 && src[i-1] == '\n')) {
			lastCP = i
			if !e.EmitCheckpoint(i, startMode, mode, stack[:sp]) {
				break
			}
		}
		b := src[i]
		act := m.action[b]

		switch act {
		case actSkipWS:
			for i++; i < n && src[i] <= ' ' && (src[i] == ' ' || src[i] == '\t' || src[i] == '\r'); i++ {
			}
			continue

		case actSkipWSNL:
			if b == ' ' {
				for i++; i < n && src[i] == ' '; i++ {
				}
				if i < n && src[i] > ' ' {
					continue
				}
			} else if b == '\n' {
				lineStart = true
				i++
				if hasCP {
					continue
				}
			} else {
				i++
			}
			for i < n && src[i] <= ' ' {
				c := src[i]
				if c == ' ' || c == '\t' || c == '\r' {
					i++
				} else if c == '\n' {
					lineStart = true
					i++
					if hasCP {
						break
					}
				} else {
					break
				}
			}
			continue

		case actDefaultRun:
			start := i
			i++
			if hasCP {
				if b != '\n' {
					for i < n && m.action[src[i]] == actDefaultRun {
						c := src[i]
						i++
						if c == '\n' {
							break
						}
					}
				}
			} else {
				switch m.defaultStopCnt {
				case 0:
					i = n
				case 1:
					if idx := strings.IndexByte(src[i:], m.defaultStops[0]); idx >= 0 {
						i += idx
					} else {
						i = n
					}
				case 2:
					i += findByte2(src[i:], m.defaultStops[0], m.defaultStops[1])
				case 3:
					i += findByte3(src[i:], m.defaultStops[0], m.defaultStops[1], m.defaultStops[2])
				default:
					for i < n && m.action[src[i]] == actDefaultRun {
						i++
					}
				}
			}
			if m.defaultKind != limn.Plain {
				e.EmitVM(start, i, m.defaultKind)
			}
			lineStart = src[i-1] == '\n'
			if m.defaultTr.op != trStay {
				mode = applyTrans(mode, &stack, &sp, m.defaultTr)
				m = &cm.modes[mode]
			}
			continue

		case actNewline:
			i++
			lineStart = true
			if m.newlineTr.op != trStay {
				mode = applyTrans(mode, &stack, &sp, m.newlineTr)
				m = &cm.modes[mode]
			}
			continue

		case actPopReconsume:
			mode = applyReconsume(m.defaultTr, &stack, &sp)
			m = &cm.modes[mode]
			continue
		}

		var tr vmTrans
		if act >= actGuardBase && act < actDirectBase {
			g := &m.guards[act-actGuardBase]
			if (g.lineStart && lineStart) || (i+1 < n && g.mask.has(src[i+1])) {
				if end, rtr, ok := tryRuleChain(src, i, lineStart, m.chains[g.chainIdx], mode, stack[:sp], cm, e, &ps); ok {
					if end > i {
						i, lineStart = end, src[end-1] == '\n'
					}
					if rtr.op != trStay {
						mode = applyTrans(mode, &stack, &sp, rtr)
						m = &cm.modes[mode]
					}
					continue
				}
				if e.Stopped() {
					break
				}
			}
			if g.fallbackEm != sentinelIdent {
				if g.fallbackEm != limn.Plain {
					e.EmitVM(i, i+1, g.fallbackEm)
				}
				i, lineStart, tr = i+1, false, g.fallbackTr
				goto applyTr
			}
			act = actIdent
		}

		if act == actIdent {
			wRule := &cm.words[m.fastIdentIdx]
			cont := &cm.masks[wRule.contMask]
			end := i + 1
			for end < n && cont.has(src[end]) {
				end++
			}
			wsEnd := -1
			if wRule.checkLen > 0 && canHitWordCheck(src, end, &wsEnd, wRule) {
				if newEnd, rtr, ok := execWordEnd(src, i, end, wsEnd, true, wRule, cm, e, &ps); ok {
					i, lineStart, tr = newEnd, false, rtr
					goto applyTr
				}
				continue
			}
			w := src[i:end]
			if wRule.tableIdx != noTable {
				if k := cm.tables[wRule.tableIdx].lookup(w); k != limn.Plain {
					e.EmitVM(i, end, k)
					i, lineStart, tr = end, false, resolveWordTrans(w, k, wRule)
					goto applyTr
				}
			}
			kind := limn.Plain
			if wRule.flags&wfCamelType != 0 && isCamelType(w) {
				kind = limn.Type
			} else if wRule.flags&wfCallParen != 0 {
				if wsEnd < 0 {
					wsEnd = skipHSpace(src, end)
				}
				if wsEnd < n && src[wsEnd] == '(' {
					kind = limn.Func
				}
			}
			if kind == limn.Plain {
				kind = wRule.fallbackKind
			}
			if kind != limn.Plain {
				e.EmitVM(i, end, kind)
			}
			i, lineStart, tr = end, false, wRule.trans
			goto applyTr
		}

		if act < actGuardBase {
			if act >= actEmitTransBase {
				sl := m.fastSingle[act-actEmitTransBase]
				if sl.emit != limn.Plain {
					e.EmitVM(i, i+1, sl.emit)
				}
				i, lineStart, tr = i+1, false, sl.trans
				goto applyTr
			}
			start := i
			for i++; i < n && m.action[src[i]] == act; i++ {
			}
			e.EmitVM(start, i, limn.TokenKind(act-actEmitSingleBase))
			lineStart = false
			continue
		}

		{
			var end int
			var ok bool
			if act < actChainBase {
				rIdx := act - actDirectBase
				ref := cm.ruleRefs[rIdx]
				if ref.hdr&(hdrAtLineStart|hdrPrevMask) == 0 {
					switch ref.op {
					case opQuoted:
						r := &cm.quoted[ref.sub]
						if r.flags&(qfHasPrefix|qfTriple) == 0 && r.flags&qfEscMask != qEscDoubled {
							if r.flags&qfEscMask == qEscNone {
								end = scanRawQuoted(src, i+1, r.quoteByte, r.flags&qfMultiline != 0)
								e.EmitVM(i, end, r.emit)
							} else {
								end = scanQuotedBackslash(src, i, i+1, r.quoteByte, r.flags&qfMultiline != 0, r.flags&qfEscMask == qEscBackslash, r.escFlags, r.emit, e)
							}
							i, lineStart, tr = end, false, r.trans
							goto applyTr
						}
					case opNumber:
						r := &cm.nums[ref.sub]
						if r.flags&nfDotLeading == 0 {
							end = scanNumber(src, i)
							if r.suffixMask != noMask && end < n && cm.masks[r.suffixMask].has(src[end]) {
								if ps == nil {
									ps = getPatScratch()
								}
								if patEnd, patOK := runPat(src, end, n, r.suffixPat, cm, nil, nil, ps, 0); patOK {
									end = patEnd
								}
							}
							e.EmitVM(i, end, limn.Number)
							i, lineStart, tr = end, false, r.trans
							goto applyTr
						}
					}
				}
				end, tr, ok = execRule(src, i, lineStart, rIdx, mode, stack[:sp], cm, e, &ps)
			} else {
				end, tr, ok = tryRuleChain(src, i, lineStart, m.chains[act-actChainBase], mode, stack[:sp], cm, e, &ps)
			}
			if e.Stopped() {
				break
			}
			if ok {
				if end > i {
					i, lineStart = end, src[end-1] == '\n'
				}
				goto applyTr
			}
		}

		if m.defaultTr.op == trPopReconsume || m.defaultTr.op == trSetReconsume {
			mode = applyReconsume(m.defaultTr, &stack, &sp)
			m = &cm.modes[mode]
			continue
		}
		if b == '\n' {
			if m.defaultKind != limn.Plain {
				e.EmitVM(i, i+1, m.defaultKind)
			}
			i, lineStart, tr = i+1, true, m.newlineTr
			goto applyTr
		}
		{
			next := i + 1
			if b >= 0x80 {
				next = skipUTF8Char(src, i)
			}
			if m.defaultKind != limn.Plain {
				e.EmitVM(i, next, m.defaultKind)
			}
			i, lineStart, tr = next, false, m.defaultTr
		}

	applyTr:
		if tr.op != trStay {
			mode = applyTrans(mode, &stack, &sp, tr)
			m = &cm.modes[mode]
		}
	}

	if ps != nil {
		patScratchPool.Put(ps)
	}
}
