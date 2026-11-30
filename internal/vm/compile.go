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

func readWordTrans(code []byte, p *int, strs []string) ([]vmWordTrans, vmTrans) {
	cnt := int(code[*p])
	*p++
	wt := make([]vmWordTrans, 0, cnt)
	var kwdTr vmTrans
	for i := 0; i < cnt; i++ {
		w := strs[code[*p]]
		*p++
		tr := readTrans(code, p)
		if w == "*" {
			kwdTr = tr
		} else {
			wt = append(wt, vmWordTrans{word: w, trans: tr})
		}
	}
	return wt, kwdTr
}

// BuildGrammar decodes a precompiled Spec into a reusable Grammar.
func BuildGrammar(spec Spec) *limn.Grammar {
	tables := make([]limn.WordTable, len(spec.Tables))
	for i, ts := range spec.Tables {
		groups := make([]limn.WordGroup, len(ts.Groups))
		for j, g := range ts.Groups {
			groups[j] = limn.WordGroup{Kind: g.Kind, Words: g.Words}
		}
		tables[i] = limn.NewWordTable(ts.FoldCase, groups...)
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
		r.kwdCallSkipTable = -1
		p += 2

		if r.hdr&hdrPrevNot != 0 {
			r.prevNot = code[p]
			p++
		}
		if r.hdr&hdrBoundary != 0 {
			r.boundaryMask = compiledMasks[code[p]]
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
			r.sub16 = uint16(code[p]) | (uint16(code[p+1]) << 8)
			r.startCC = code[p+2]
			r.contCC = code[p+3]
			tIdx := code[p+4]
			if tIdx != 0xff {
				r.tableIdx = int8(tIdx)
			}
			p += 5
			if r.sub16&wfHasExtraStart != 0 {
				r.extraStart = compiledMasks[code[p]]
				p++
			}
			if r.sub16&wfHasExtraCont != 0 {
				r.extraCont = compiledMasks[code[p]]
				p++
			}
			if r.sub16&wfHasFallback != 0 {
				r.fallbackKind = limn.TokenKind(code[p])
				p++
			}
			if r.sub16&wfHasWordTrans != 0 {
				r.wordTrans, r.kwdTrans = readWordTrans(code, &p, spec.Strings)
			}
			if r.sub16&wfHasPrePat != 0 {
				r.preGuard = compiledMasks[code[p]]
				r.prePatOff = uint16(code[p+1]) | (uint16(code[p+2]) << 8)
				p += 3
			}
			if r.sub16&wfHasAfterPat != 0 {
				r.afterKind = limn.TokenKind(code[p])
				r.afterGuard = compiledMasks[code[p+1]]
				r.afterPatOff = uint16(code[p+2]) | (uint16(code[p+3]) << 8)
				p += 4
			}
			if r.sub16&wfHasKwdCallPat != 0 {
				r.kwdCallSkipTable = int8(code[p])
				r.kwdCallGuard = compiledMasks[code[p+1]]
				r.kwdCallPatOff = uint16(code[p+2]) | (uint16(code[p+3]) << 8)
				p += 4
			}

		case opNumber:
			r.sub8 = code[p]
			p++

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
			hasExtra := r.sub16&wfHasExtraCont != 0
			for b := 0; b < 256; b++ {
				if (byteCC[b]&r.contCC) != 0 || (hasExtra && hasBit(&r.extraCont, byte(b))) {
					cont[b] = 1
				}
			}
			var wtFirstMask bitMask
			var nonTableWtMask bitMask
			var nonTableWT []vmWordTrans
			for _, wt := range r.wordTrans {
				if len(wt.word) > 0 {
					b0 := wt.word[0]
					wtFirstMask[b0>>6] |= uint64(1) << (b0 & 63)
					if r.tableIdx < 0 || tables[r.tableIdx].Lookup(wt.word) == limn.Plain {
						nonTableWtMask[b0>>6] |= uint64(1) << (b0 & 63)
						nonTableWT = append(nonTableWT, wt)
					}
				}
			}
			simple := r.sub16&(wfHasPrePat|wfHasAfterPat|wfHasKwdCallPat) == 0 &&
				r.fallbackKind == limn.Plain &&
				r.trans.op == trStay &&
				r.kwdTrans.op == trStay &&
				len(nonTableWT) == 0
			m.fastIdent = fastIdentInfo{
				cont:              cont,
				tableIdx:          r.tableIdx,
				simple:            simple,
				bangMacro:         r.sub16&wfBangMacro != 0,
				callParen:         r.sub16&wfCallParen != 0,
				hasPrePat:         r.sub16&wfHasPrePat != 0,
				hasAfterPat:       r.sub16&wfHasAfterPat != 0,
				hasKwdCallPat:     r.sub16&wfHasKwdCallPat != 0,
				preGuard:          r.preGuard,
				afterGuard:        r.afterGuard,
				afterKind:         r.afterKind,
				kwdCallGuard:      r.kwdCallGuard,
				prePatOff:         r.prePatOff,
				afterPatOff:       r.afterPatOff,
				kwdCallPatOff:     r.kwdCallPatOff,
				kwdCallSkipTable:  r.kwdCallSkipTable,
				fallbackKind:      r.fallbackKind,
				wtFirstMask:       wtFirstMask,
				wordTrans:         r.wordTrans,
				nonTableWtMask:    nonTableWtMask,
				nonTableWordTrans: nonTableWT,
				kwdTrans:          r.kwdTrans,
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
					multiline: multiline,
					raw:       r.sub8&qfRaw != 0,
					escapes:   r.sub8&qfEscapes != 0,
					colonKey:  r.sub8&qfColonKey != 0,
					trans:     r.trans,
				}
			}
		}
		if mflags&mfHasNumTrans != 0 {
			m.numTrans = readTrans(code, &p)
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
		tables:  tables,
		strings: spec.Strings,
		masks:   compiledMasks,
		patCode: spec.PatCode,
		rules:   rules,
		modes:   modes,
		embeds:  spec.Embeds,
	}
	return limn.NewGrammar(spec.Name, func(src string, e *limn.Emitter) {
		scanVM(src, cm, e)
	}, spec.Aliases...)
}
