package vm

import "github.com/ekesti/limn"

func readTrans(code []byte, p *int) vmTrans {
	op := code[*p]
	*p++
	if op == trStay || op == trPopReconsume {
		return vmTrans{op: op}
	}
	mode := code[*p]
	*p++
	retMode := uint8(0xff)
	if op == trPushRet {
		retMode = code[*p]
		*p++
		op = trPush
	}
	return vmTrans{op: op, mode: mode, retMode: retMode}
}

func readWordTrans(code []byte, p *int, strs []string) []vmWordTrans {
	cnt := int(code[*p])
	*p++
	wt := make([]vmWordTrans, cnt)
	for i := 0; i < cnt; i++ {
		w := strs[code[*p]]
		*p++
		wt[i] = vmWordTrans{word: w, trans: readTrans(code, p)}
	}
	return wt
}

// BuildGrammar decodes a precompiled Spec into a reusable Grammar.
func BuildGrammar(spec Spec) *limn.Grammar {
	tables := make([]wordTable, len(spec.Tables))
	for i, ts := range spec.Tables {
		tables[i] = newWordTable(ts.FoldCase, ts.Groups...)
	}

	compiledMasks := make([]bitMask, len(spec.Masks))
	for i, ms := range spec.Masks {
		compiledMasks[i] = makeBitMask(ms)
	}

	code := spec.Code
	p := 0
	numRules := int(code[p])
	numModes := int(code[p+1])
	p += 2

	rules := make([]vmRule, numRules)
	for i := 0; i < numRules; i++ {
		r := &rules[i]
		r.op = code[p]
		r.hdr = code[p+1]
		r.tableIdx = -1
		p += 2

		if r.hdr&hdrPrevMask != 0 {
			r.prevMask = compiledMasks[code[p]]
			p++
		}
		if r.hdr&hdrTrans != 0 {
			r.trans = readTrans(code, &p)
		}

		switch r.op {
		case opLit:
			r.emit = limn.TokenKind(code[p])
			r.sub8 = code[p+1]
			cnt := int(code[p+2])
			p += 3
			r.lits = make([]string, cnt)
			for j := 0; j < cnt; j++ {
				r.lits[j] = spec.Strings[code[p]]
				p++
			}
			if r.sub8&lfHasNextMask != 0 {
				r.nextMask = compiledMasks[code[p]]
				p++
			}

		case opWord:
			r.sub8 = code[p]
			r.contMask = compiledMasks[code[p+1]]
			tIdx := code[p+2]
			if tIdx != 0xff {
				r.tableIdx = int8(tIdx)
				r.wordTransFold = spec.Tables[tIdx].FoldCase
			}
			p += 3
			if r.sub8&wfHasFallback != 0 {
				r.fallbackKind = limn.TokenKind(code[p])
				p++
			}
			if r.sub8&wfHasWordTrans != 0 {
				r.wordTrans = readWordTrans(code, &p, spec.Strings)
			}
			if r.sub8&wfHasKindTrans != 0 {
				r.kindTransKind = limn.TokenKind(code[p])
				p++
				r.kindTrans = readTrans(code, &p)
			}
			r.nChecks = (r.sub8 >> 6) & 3
			for ci := uint8(0); ci < r.nChecks; ci++ {
				chkHdr := code[p]
				st := code[p+1]
				skipTable := int8(-1)
				if st != 0xff {
					skipTable = int8(st)
				}
				r.checks[ci] = vmWordCheck{
					when:      chkHdr & 3,
					kind:      limn.TokenKind((chkHdr >> 2) & 0x1f),
					consume:   chkHdr&0x80 != 0,
					skipTable: skipTable,
					guard:     compiledMasks[code[p+2]],
					patOff:    uint16(code[p+3]) | (uint16(code[p+4]) << 8),
				}
				p += 5
			}

		case opNumber:
			r.sub8 = code[p]
			p++
			if r.sub8&nfHasSuffix != 0 {
				r.nextMask = compiledMasks[code[p]]
				r.patOff = uint16(code[p+1]) | (uint16(code[p+2]) << 8)
				p += 3
			}

		case opQuoted:
			r.quoteByte = code[p]
			r.emit = limn.TokenKind(code[p+1])
			r.sub8 = code[p+2]
			p += 3
			if r.sub8&qfHasPrefix != 0 {
				r.open = spec.Strings[code[p]]
				p++
			}

		case opComment:
			r.sub8 = code[p]
			p++
			if r.sub8&cfHasTable != 0 {
				r.tableIdx = int8(code[p])
				p++
			}
			if r.sub8&cfBlock != 0 {
				r.open = spec.Strings[code[p]]
				r.closeStr = spec.Strings[code[p+1]]
				p += 2
			} else {
				cnt := int(code[p])
				p++
				r.lits = make([]string, cnt)
				for j := 0; j < cnt; j++ {
					r.lits[j] = spec.Strings[code[p]]
					p++
				}
			}

		case opPat:
			r.patOff = uint16(code[p]) | (uint16(code[p+1]) << 8)
			p += 2
		}
	}

	modes := make([]compiledMode, numModes)
	for mi := 0; mi < numModes; mi++ {
		m := &modes[mi]
		m.numSuffixMask = -1
		mflags := code[p]
		p++
		if mflags&mfHasDefaultKind != 0 {
			m.defaultKind = limn.TokenKind(code[p])
			p++
		}
		if mflags&mfHasNewlineTrans != 0 {
			m.newlineTr = readTrans(code, &p)
		}
		if mflags&mfHasDefaultTrans != 0 {
			m.defaultTr = readTrans(code, &p)
		}
		if mflags&mfHasFastIdent != 0 {
			r := &rules[code[p]]
			p++
			var cont [256]uint8
			for b := 0; b < 256; b++ {
				if hasBit(&r.contMask, byte(b)) {
					cont[b] = 1
				}
			}
			var wtFirstMask bitMask
			var nonTableWtMask bitMask
			var nonTableWT []vmWordTrans
			for _, wt := range r.wordTrans {
				if n := len(wt.word); n > 0 {
					tag := wtTag(wt.word[0], wt.word[n-1], n, r.wordTransFold)
					wtFirstMask[tag>>6] |= uint64(1) << (tag & 63)
					if r.tableIdx < 0 || tables[r.tableIdx].lookup(wt.word) == limn.Plain {
						nonTableWtMask[tag>>6] |= uint64(1) << (tag & 63)
						nonTableWT = append(nonTableWT, wt)
					}
				}
			}
			simple := r.nChecks == 0 &&
				r.fallbackKind == limn.Plain &&
				r.trans.op == trStay &&
				r.kindTrans.op == trStay &&
				len(nonTableWT) == 0
			m.fastIdent = fastIdentInfo{
				cont:              cont,
				tableIdx:          r.tableIdx,
				simple:            simple,
				callParen:         r.sub8&wfCallParen != 0,
				nChecks:           r.nChecks,
				checks:            r.checks,
				fallbackKind:      r.fallbackKind,
				wtFirstMask:       wtFirstMask,
				wordTransFold:     r.wordTransFold,
				wordTrans:         r.wordTrans,
				nonTableWtMask:    nonTableWtMask,
				nonTableWordTrans: nonTableWT,
				kindTransKind:     r.kindTransKind,
				kindTrans:         r.kindTrans,
				trans:             r.trans,
			}
		}
		if mflags&mfHasIdentGuard != 0 {
			m.identGuardMask = compiledMasks[code[p]]
			cnt := int(code[p+1])
			p += 2
			for j := 0; j < cnt; j++ {
				m.guardChain[code[p]] = code[p+1]
				p += 2
			}
		}
		if mflags&mfHasLitGuard != 0 {
			cnt := int(code[p])
			p++
			m.litGuards = make([]fastLitGuard, cnt)
			for j := 0; j < cnt; j++ {
				b := code[p]
				maskIdx := code[p+1]
				chainIdx := code[p+2]
				emit := limn.TokenKind(code[p+3])
				p += 4
				m.guardChain[b] = uint8(j)
				m.litGuards[j] = fastLitGuard{
					mask:     compiledMasks[maskIdx],
					chainIdx: chainIdx,
					emit:     emit,
					trans:    readTrans(code, &p),
				}
			}
		}
		if mflags&mfHasFastQuoted != 0 {
			cnt := int(code[p])
			p++
			for j := 0; j < cnt; j++ {
				rIdx := code[p]
				p++
				r := &rules[rIdx]
				multiline := r.sub8&qfMultiline != 0
				var stop [256]uint8
				stop[r.quoteByte] = 1
				stop['\\'] = 1
				if !multiline {
					stop['\n'] = 1
				}
				m.fastQuoted[j] = fastQuotedInfo{
					stop:      stop,
					quoteByte: r.quoteByte,
					emit:      r.emit,
					escMode:   r.sub8 & qfEscMask,
					multiline: multiline,
					trans:     r.trans,
				}
			}
		}
		if mflags&mfHasFastNum != 0 {
			nflags := code[p]
			p++
			if nflags&1 != 0 {
				m.numTrans = readTrans(code, &p)
			}
			if nflags&2 != 0 {
				m.numSuffixMask = int16(code[p])
				m.numSuffixPat = uint16(code[p+1]) | (uint16(code[p+2]) << 8)
				p += 3
			}
		}

		slCount := int(code[p])
		p++
		for j := 0; j < slCount; j++ {
			emit := limn.TokenKind(code[p])
			p++
			m.fastSingle[j] = fastSingleLit{emit: emit, trans: readTrans(code, &p)}
		}

		chainCount := int(code[p])
		p++
		if chainCount > 0 {
			m.chains = make([][]uint8, chainCount)
			for j := 0; j < chainCount; j++ {
				clen := int(code[p])
				p++
				m.chains[j] = code[p : p+clen]
				p += clen
			}
		}

		for b := 0; b < 256; {
			cnt := int(code[p])
			val := code[p+1]
			p += 2
			if val == actIdentFast && m.fastIdent.simple {
				val = actIdentSimple
			}
			for k := 0; k < cnt; k++ {
				m.action[b] = val
				b++
			}
		}
	}

	cm := &compiledVM{
		tables:    tables,
		strings:   spec.Strings,
		masks:     compiledMasks,
		patCode:   spec.PatCode,
		rules:     rules,
		modes:     modes,
		embeds:    spec.Embeds,
		startMode: spec.StartMode,
	}
	return limn.NewGrammar(spec.Name, func(src string, e *limn.Emitter) {
		scanVM(src, cm, e)
	}, spec.Aliases...)
}
