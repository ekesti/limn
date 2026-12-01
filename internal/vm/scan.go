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

func scanVM(src string, cm *compiledVM, e *limn.Emitter) {
	n := len(src)
	if n == 0 {
		return
	}
	var stack [64]uint8
	var ps patScratch
	sp := 0
	mode := cm.startMode
	m := &cm.modes[mode]
	i := 0
	lineStart := true

	for i < n {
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
			}
			i++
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
				default:
					goto doneWSNL
				}
			}
		doneWSNL:
			continue

		case actDefaultRun:
			start := i
			i++
			for i < n && m.action[src[i]] == actDefaultRun {
				i++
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
			if m.defaultTr.op == trSetReconsume {
				mode = m.defaultTr.mode
			} else if sp > 0 {
				sp--
				mode = stack[sp]
			} else {
				mode = m.defaultTr.mode
			}
			m = &cm.modes[mode]
			continue

		case actIdentSimple:
			fi := &m.fastIdent
			end := i + 1
			for end < n && fi.cont[src[end]] != 0 {
				end++
			}
			w := src[i:end]
			if fi.tableIdx >= 0 {
				if k := cm.tables[fi.tableIdx].lookup(w); k != limn.Plain {
					e.Emit(i, end, k)
					i = end
					lineStart = false
					if len(fi.wordTrans) > 0 && hasBit(&fi.wtFirstMask, wtTag(b, src[end-1], len(w), fi.wordTransFold)) {
						if wt, ok := lookupWordTrans(w, fi.wordTrans, fi.wordTransFold); ok {
							mode = applyTrans(mode, &stack, &sp, wt.trans)
							m = &cm.modes[mode]
						}
					}
					continue
				}
			}
			if fi.callParen {
				p := skipHSpace(src, end)
				if p < n && src[p] == '(' {
					e.Emit(i, end, limn.Func)
				}
			}
			i = end
			lineStart = false
			continue

		case actIdentGuard:
			if i+1 < n && hasBit(&m.identGuardMask, src[i+1]) {
				matched := false
				for _, rIdx := range m.chains[m.guardChain[b]] {
					if end, tr, ok := execRule(src, i, lineStart, &cm.rules[rIdx], cm, e, &ps); ok {
						i = end
						lineStart = end > 0 && src[end-1] == '\n'
						if tr.op != trStay {
							mode = applyTrans(mode, &stack, &sp, tr)
							m = &cm.modes[mode]
						}
						matched = true
						break
					}
				}
				if matched {
					continue
				}
			}
			fallthrough

		case actIdentFast:
			fi := &m.fastIdent
			end := i + 1
			for end < n && fi.cont[src[end]] != 0 {
				end++
			}

			w := src[i:end]
			nextTr := fi.trans
			kind := limn.Plain
			preMatched := false
			for ci := uint8(0); ci < fi.nChecks; ci++ {
				chk := &fi.checks[ci]
				if chk.when != wcBeforeTable {
					continue
				}
				if newEnd, ok := evalWordCheck(src, end, chk, cm, &ps); ok {
					end = newEnd
					kind = chk.kind
					preMatched = true
					break
				}
			}
			if !preMatched && fi.tableIdx >= 0 {
				if k := cm.tables[fi.tableIdx].lookup(w); k != limn.Plain {
					demoted := false
					for ci := uint8(0); ci < fi.nChecks; ci++ {
						chk := &fi.checks[ci]
						if chk.when != wcOnTableHit {
							continue
						}
						if chk.skipTable >= 0 && cm.tables[chk.skipTable].lookup(w) != limn.Plain {
							continue
						}
						if newEnd, ok := evalWordCheck(src, end, chk, cm, &ps); ok {
							end = newEnd
							if chk.kind != limn.Plain {
								kind = chk.kind
								preMatched = true
							} else {
								demoted = true
							}
							break
						}
					}
					if !preMatched && !demoted {
						kind = k
						if k == fi.kindTransKind && fi.kindTrans.op != trStay {
							nextTr = fi.kindTrans
						}
						if len(fi.wordTrans) > 0 && hasBit(&fi.wtFirstMask, wtTag(b, src[end-1], len(w), fi.wordTransFold)) {
							if wt, ok := lookupWordTrans(w, fi.wordTrans, fi.wordTransFold); ok {
								nextTr = wt.trans
							}
						}
						preMatched = true
					}
				}
			}
			if !preMatched {
				if len(fi.nonTableWordTrans) > 0 && hasBit(&fi.nonTableWtMask, wtTag(b, src[end-1], len(w), fi.wordTransFold)) {
					if wt, ok := lookupWordTrans(w, fi.nonTableWordTrans, fi.wordTransFold); ok {
						nextTr = wt.trans
					}
				}
				for ci := uint8(0); ci < fi.nChecks; ci++ {
					chk := &fi.checks[ci]
					if chk.when != wcOnFallback {
						continue
					}
					if newEnd, ok := evalWordCheck(src, end, chk, cm, &ps); ok {
						end = newEnd
						kind = chk.kind
						break
					}
				}
				if kind == limn.Plain && fi.callParen {
					p := skipHSpace(src, end)
					if p < n && src[p] == '(' {
						kind = limn.Func
					}
				}
				if kind == limn.Plain {
					kind = fi.fallbackKind
				}
			}
			if kind != limn.Plain {
				e.Emit(i, end, kind)
			}
			i = end
			lineStart = false
			if nextTr.op != trStay {
				mode = applyTrans(mode, &stack, &sp, nextTr)
				m = &cm.modes[mode]
			}
			continue

		case actNumberFast:
			end := scanNumber(src, i)
			if m.numSuffixMask >= 0 && end < n && hasBit(&cm.masks[m.numSuffixMask], src[end]) {
				if patEnd, ok := runPat(src, end, n, m.numSuffixPat, cm, nil, &ps, 0); ok {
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
			fq := &m.fastQuoted[act-actQuotedFast0]
			var end int
			if fq.escMode == qEscNone {
				end = scanRawQuoted(src, i+1, fq.quoteByte, fq.multiline)
				e.Emit(i, end, fq.emit)
			} else {
				q := fq.quoteByte
				stop := &fq.stop
				j := i + 1
				for j < n && stop[src[j]] == 0 {
					j++
				}
				if j < n && src[j] == '\\' {
					if fq.escMode == qEscBackslash {
						end = scanQuotedEscTail(src, i, j, q, fq.multiline, fq.emit, e)
					} else {
						end = scanQuotedSkip(src, i, j, q, fq.multiline, fq.emit, e)
					}
				} else {
					if j < n && src[j] == q {
						end = j + 1
					} else {
						end = j
					}
					e.Emit(i, end, fq.emit)
				}
			}
			i = end
			lineStart = false
			if fq.trans.op != trStay {
				mode = applyTrans(mode, &stack, &sp, fq.trans)
				m = &cm.modes[mode]
			}
			continue

		case actLitGuard:
			lg := &m.litGuards[m.guardChain[b]]
			if i+1 < n && hasBit(&lg.mask, src[i+1]) {
				matched := false
				for _, rIdx := range m.chains[lg.chainIdx] {
					if end, tr, ok := execRule(src, i, lineStart, &cm.rules[rIdx], cm, e, &ps); ok {
						if end > i {
							i = end
							lineStart = src[end-1] == '\n'
						}
						if tr.op != trStay {
							mode = applyTrans(mode, &stack, &sp, tr)
							m = &cm.modes[mode]
						}
						matched = true
						break
					}
				}
				if matched {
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

		matched := false
		if act < actChainBase {
			if end, tr, ok := execRule(src, i, lineStart, &cm.rules[act-actDirectBase], cm, e, &ps); ok {
				if end > i {
					i = end
					lineStart = src[end-1] == '\n'
				}
				if tr.op != trStay {
					mode = applyTrans(mode, &stack, &sp, tr)
					m = &cm.modes[mode]
				}
				matched = true
			}
		} else {
			for _, rIdx := range m.chains[act-actChainBase] {
				if end, tr, ok := execRule(src, i, lineStart, &cm.rules[rIdx], cm, e, &ps); ok {
					if end > i {
						i = end
						lineStart = src[end-1] == '\n'
					}
					if tr.op != trStay {
						mode = applyTrans(mode, &stack, &sp, tr)
						m = &cm.modes[mode]
					}
					matched = true
					break
				}
			}
		}
		if matched {
			continue
		}

		if m.defaultTr.op == trPopReconsume || m.defaultTr.op == trSetReconsume {
			if m.defaultTr.op == trSetReconsume {
				mode = m.defaultTr.mode
			} else if sp > 0 {
				sp--
				mode = stack[sp]
			} else {
				mode = m.defaultTr.mode
			}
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

		if m.defaultKind != limn.Plain {
			e.Emit(i, i+1, m.defaultKind)
		}
		i++
		lineStart = false
		if m.defaultTr.op != trStay {
			mode = applyTrans(mode, &stack, &sp, m.defaultTr)
			m = &cm.modes[mode]
		}
	}
}
