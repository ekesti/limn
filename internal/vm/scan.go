package vm

import "github.com/ekesti/limn"

func applyTrans(mode uint8, stack *[64]uint8, sp *int, tr vmTrans) uint8 {
	if tr.op == trSet {
		return tr.mode
	}
	return applyTransSlow(mode, stack, sp, tr)
}

func applyTransSlow(mode uint8, stack *[64]uint8, sp *int, tr vmTrans) uint8 {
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
	out := make([]byte, sp)
	copy(out, stack[:sp])
	return next, out
}

func tryRuleChain(src string, i int, lineStart bool, chain []uint8, outerMode uint8, outerStack []byte, cm *compiledVM, e *limn.Emitter, ps *patScratch) (int, vmTrans, bool) {
	for _, rIdx := range chain {
		if end, tr, ok := execRule(src, i, lineStart, rIdx, outerMode, outerStack, cm, e, ps); ok {
			return end, tr, true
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
	scanVMRange(src, 0, cm, startMode, startMode, nil, true, false, e)
}

func resumeEmbedded(src string, cm *compiledVM, cp limn.Checkpoint, rawFrame string, frameIdx int, e *limn.Emitter) {
	n := len(src)
	f := decodeEmbedFrame(rawFrame)
	bodyEnd, closeEnd := n, n
	closeKind := limn.Plain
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
		closeStr := cm.strings[f.close.strIdx]
		fold := f.close.flags&1 != 0
		if len(closeStr) > 1 && closeStr[0] == '\n' &&
			findUntil(src, 0, min(n, len(closeStr)), closeStr[1:], fold, afterMask) == 0 {
			bodyEnd = 0
			closeEnd = 0
		} else if idx := findUntil(src, 0, n, closeStr, fold, afterMask); idx >= 0 {
			bodyEnd = idx
			closeEnd = idx
		}
	case closeKindFence:
		bodyEnd, closeEnd = scanFenceClose(src, 0, n, f.close.ch, int(f.close.minLen), int(f.close.maxLead))
		closeKind = f.close.closeKind
	case closeKindLineDelim:
		bodyEnd, closeEnd = scanLineClose(src, 0, n, f.close.delim, f.close.flags)
		closeKind = f.close.closeKind
	}

	if bodyEnd > 0 {
		e.SetResume(cp, frameIdx+1)
		switch f.target.tag {
		case targetKindDirect:
			var g *limn.Grammar
			if int(f.target.idx) < len(cm.embeds) {
				g = cm.embeds[f.target.idx]()
			}
			e.EmbedTracked(src, 0, bodyEnd, g, nil, f.target.fallback, true, rawFrame)
		case targetKindLookup:
			e.EmbedTracked(src, 0, bodyEnd, e.Lookup(f.target.lang), nil, f.target.fallback, true, rawFrame)
		case targetKindSelfMode:
			sm := f.target.idx
			e.EmbedTracked(src, 0, bodyEnd, nil, func(sub string, child *limn.Emitter) {
				scanVMMode(sub, cm, sm, child)
			}, f.target.fallback, true, rawFrame)
		}
	}

	if e.Stopped() {
		return
	}

	if closeEnd > bodyEnd && closeKind != limn.Plain {
		e.Emit(bodyEnd, closeEnd, closeKind)
	}

	if closeEnd < n {
		outerMode := f.outerMode
		if int(outerMode) >= len(cm.modes) {
			outerMode = cm.startMode
		}
		lineStart := closeEnd == 0 || src[closeEnd-1] == '\n'
		scanVMRange(src, closeEnd, cm, cm.startMode, outerMode, f.outerStack, lineStart, closeEnd > 0, e)
	}
}

func scanVMRange(src string, startPos int, cm *compiledVM, startMode, initMode uint8, initStack []byte, initLineStart, emitCPAtStart bool, e *limn.Emitter) {
	n := len(src)
	if startPos >= n {
		return
	}
	var stack [64]uint8
	var ps patScratch
	sp := min(len(initStack), 64)
	for idx := 0; idx < sp; idx++ {
		mID := initStack[idx]
		if int(mID) >= len(cm.modes) {
			mID = startMode
		}
		stack[idx] = mID
	}
	mode := initMode
	m := &cm.modes[mode]
	i := startPos
	lineStart := initLineStart
	hasCP := e.CheckpointsActive()
	lastCP := startPos
	if emitCPAtStart {
		lastCP = -1
	}

	for i < n && !e.Stopped() {
		if hasCP && i != lastCP && i > 0 && src[i-1] == '\n' && lineStart {
			lastCP = i
			if !e.EmitCheckpoint(i, startMode, mode, stack[:sp]) {
				break
			}
		}
		b := src[i]
		act := m.action[b]

		switch act {
		case actSkipWS:
			i++
			for i < n {
				c := src[i]
				if c > ' ' || (c != ' ' && c != '\t' && c != '\r') {
					break
				}
				i++
			}
			continue

		case actSkipWSNL:
			if b == '\n' {
				lineStart = true
				i++
				if hasCP {
					continue
				}
			} else {
				i++
			}
			for i < n {
				c := src[i]
				if c > ' ' {
					break
				}
				switch c {
				case ' ', '\t', '\r':
					i++
				case '\n':
					lineStart = true
					i++
					if hasCP {
						goto doneWSNL
					}
				default:
					goto doneWSNL
				}
			}
		doneWSNL:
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
				for i < n && m.action[src[i]] == actDefaultRun {
					i++
				}
			}
			if m.defaultKind != limn.Plain {
				e.Emit(start, i, m.defaultKind)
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

		case actIdentSimple:
			wRule := &cm.words[m.fastIdentIdx]
			cont := &cm.masks[wRule.contMask]
			end := i + 1
			for end < n && hasBit(cont, src[end]) {
				end++
			}
			w := src[i:end]
			if wRule.tableIdx != noTable {
				if k := cm.tables[wRule.tableIdx].lookup(w); k != limn.Plain {
					e.Emit(i, end, k)
					i = end
					lineStart = false
					if len(wRule.wordTrans) > 0 && hasBit(&wRule.wtFirstMask, wtTag(b, src[end-1], len(w), wRule.wordTransFold)) {
						if wt, ok := lookupWordTrans(w, wRule.wordTrans, wRule.wordTransFold); ok {
							mode = applyTrans(mode, &stack, &sp, wt.trans)
							m = &cm.modes[mode]
						}
					}
					continue
				}
			}
			if wRule.flags&wfCallParen != 0 {
				p := skipHSpace(src, end)
				if p < n && src[p] == '(' {
					e.Emit(i, end, limn.Func)
				}
			}
			i = end
			lineStart = false
			continue

		case actIdentGuard:
			if i+1 < n && hasBit(&cm.masks[m.identGuardMask], src[i+1]) {
				if end, tr, ok := tryRuleChain(src, i, lineStart, m.chains[m.guardChain[b]], mode, stack[:sp], cm, e, &ps); ok {
					i = end
					lineStart = end > 0 && src[end-1] == '\n'
					if tr.op != trStay {
						mode = applyTrans(mode, &stack, &sp, tr)
						m = &cm.modes[mode]
					}
					continue
				}
			}
			fallthrough

		case actIdentFast:
			end, tr, _ := execWord(src, i, &cm.words[m.fastIdentIdx], cm, e, &ps)
			i = end
			lineStart = false
			if tr.op != trStay {
				mode = applyTrans(mode, &stack, &sp, tr)
				m = &cm.modes[mode]
			}
			continue

		case actNumberFast:
			end := scanNumber(src, i)
			if m.numSuffixMask != noMask && end < n && hasBit(&cm.masks[m.numSuffixMask], src[end]) {
				if patEnd, ok := runPat(src, end, n, m.numSuffixPat, cm, nil, nil, &ps, 0); ok {
					end = patEnd
				}
			}
			e.Emit(i, end, limn.Number)
			i = end
			lineStart = false
			if m.numTrans.op != trStay {
				mode = applyTrans(mode, &stack, &sp, m.numTrans)
				m = &cm.modes[mode]
			}
			continue

		case actQuotedFast0, actQuotedFast1:
			fq := &cm.quoted[m.fastQuotedIdx[act-actQuotedFast0]]
			i = scanFastQuoted(src, i, fq, e)
			lineStart = false
			if fq.trans.op != trStay {
				mode = applyTrans(mode, &stack, &sp, fq.trans)
				m = &cm.modes[mode]
			}
			continue

		case actLitGuard:
			lg := &m.litGuards[m.guardChain[b]]
			if i+1 < n && hasBit(&cm.masks[lg.maskIdx], src[i+1]) {
				if end, tr, ok := tryRuleChain(src, i, lineStart, m.chains[lg.chainIdx], mode, stack[:sp], cm, e, &ps); ok {
					if end > i {
						i = end
						lineStart = src[end-1] == '\n'
					}
					if tr.op != trStay {
						mode = applyTrans(mode, &stack, &sp, tr)
						m = &cm.modes[mode]
					}
					continue
				}
			}
			if lg.emit != limn.Plain {
				e.Emit(i, i+1, lg.emit)
			}
			i++
			lineStart = false
			if lg.trans.op != trStay {
				mode = applyTrans(mode, &stack, &sp, lg.trans)
				m = &cm.modes[mode]
			}
			continue
		}

		if act < actDirectBase {
			if act >= actEmitTransBase {
				sl := m.fastSingle[act-actEmitTransBase]
				if sl.emit != limn.Plain {
					e.Emit(i, i+1, sl.emit)
				}
				i++
				lineStart = false
				if sl.trans.op != trStay {
					mode = applyTrans(mode, &stack, &sp, sl.trans)
					m = &cm.modes[mode]
				}
				continue
			}
			start := i
			i++
			for i < n && m.action[src[i]] == act {
				i++
			}
			e.Emit(start, i, limn.TokenKind(act-actEmitSingleBase))
			lineStart = false
			continue
		}

		var (
			end int
			tr  vmTrans
			ok  bool
		)
		if act < actChainBase {
			end, tr, ok = execRule(src, i, lineStart, act-actDirectBase, mode, stack[:sp], cm, e, &ps)
		} else {
			end, tr, ok = tryRuleChain(src, i, lineStart, m.chains[act-actChainBase], mode, stack[:sp], cm, e, &ps)
		}
		if ok {
			if end > i {
				i = end
				lineStart = src[end-1] == '\n'
			}
			if tr.op != trStay {
				mode = applyTrans(mode, &stack, &sp, tr)
				m = &cm.modes[mode]
			}
			continue
		}

		if m.defaultTr.op == trPopReconsume || m.defaultTr.op == trSetReconsume {
			mode = applyReconsume(m.defaultTr, &stack, &sp)
			m = &cm.modes[mode]
			continue
		}

		if b == '\n' {
			if m.defaultKind != limn.Plain {
				e.Emit(i, i+1, m.defaultKind)
			}
			i++
			lineStart = true
			if m.newlineTr.op != trStay {
				mode = applyTrans(mode, &stack, &sp, m.newlineTr)
				m = &cm.modes[mode]
			}
			continue
		}

		next := i + 1
		if b >= 0x80 {
			next = skipUTF8Char(src, i)
		}
		if m.defaultKind != limn.Plain {
			e.Emit(i, next, m.defaultKind)
		}
		i = next
		lineStart = false
		if m.defaultTr.op != trStay {
			mode = applyTrans(mode, &stack, &sp, m.defaultTr)
			m = &cm.modes[mode]
		}
	}
}
