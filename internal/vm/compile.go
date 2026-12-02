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

	pool := spec.Pool
	compiledMasks := pool.compiledMasks()

	code := spec.Code
	p := 0
	numRules := int(code[p])
	numModes := int(code[p+1])
	p += 2

	ruleRefs := make([]ruleRef, numRules)
	var (
		lits     []litRule
		words    []wordRule
		nums     []numRule
		quoted   []quotedRule
		comments []commentRule
		pats     []patRule
	)
	for i := 0; i < numRules; i++ {
		op := code[p]
		p++
		srcCode := code
		sp := p
		var trans vmTrans
		hasTransOverride := false
		if op == opSharedRef || op == opSharedRefTrans {
			sp = int(uint16(code[p]) | (uint16(code[p+1]) << 8))
			p += 2
			if op == opSharedRefTrans {
				trans = readTrans(code, &p)
			}
			hasTransOverride = true
			srcCode = pool.RuleCode
			op = srcCode[sp]
			sp++
		}
		hdr := srcCode[sp]
		sp++

		prevMask := noMask
		if hdr&hdrPrevMask != 0 {
			prevMask = srcCode[sp]
			sp++
		}
		if !hasTransOverride && hdr&hdrTrans != 0 {
			trans = readTrans(srcCode, &sp)
		}

		switch op {
		case opLit:
			emit := limn.TokenKind(srcCode[sp])
			flags := srcCode[sp+1]
			cnt := int(srcCode[sp+2])
			sp += 3
			ruleLits := make([]string, cnt)
			for j := 0; j < cnt; j++ {
				ruleLits[j] = pool.Strings[srcCode[sp]]
				sp++
			}
			nextMask := noMask
			if flags&lfHasNextMask != 0 {
				nextMask = srcCode[sp]
				sp++
			}
			ruleRefs[i] = ruleRef{op: opLit, sub: uint8(len(lits))}
			lits = append(lits, litRule{
				hdr:      hdr,
				prevMask: prevMask,
				emit:     emit,
				flags:    flags,
				nextMask: nextMask,
				trans:    trans,
				lits:     ruleLits,
			})

		case opWord:
			r := wordRule{
				hdr:      hdr,
				prevMask: prevMask,
				flags:    srcCode[sp],
				contMask: srcCode[sp+1],
				tableIdx: -1,
				trans:    trans,
			}
			tIdx := srcCode[sp+2]
			if tIdx != 0xff {
				r.tableIdx = int8(tIdx)
				r.wordTransFold = spec.Tables[tIdx].FoldCase
			}
			sp += 3
			if r.flags&wfHasFallback != 0 {
				r.fallbackKind = limn.TokenKind(srcCode[sp])
				sp++
			}
			if r.flags&wfHasWordTrans != 0 {
				r.wordTrans = readWordTrans(srcCode, &sp, pool.Strings)
				for _, wt := range r.wordTrans {
					if n := len(wt.word); n > 0 {
						tag := wtTag(wt.word[0], wt.word[n-1], n, r.wordTransFold)
						r.wtFirstMask[tag>>6] |= uint64(1) << (tag & 63)
					}
				}
			}
			if r.flags&wfHasKindTrans != 0 {
				r.kindTransKind = limn.TokenKind(srcCode[sp])
				sp++
				r.kindTrans = readTrans(srcCode, &sp)
			}
			r.nChecks = (r.flags >> 6) & 3
			for ci := uint8(0); ci < r.nChecks; ci++ {
				chkHdr := srcCode[sp]
				st := srcCode[sp+2]
				skipTable := int8(-1)
				if st != 0xff {
					skipTable = int8(st)
				}
				r.checks[ci] = vmWordCheck{
					when:      chkHdr & 3,
					kind:      limn.TokenKind(srcCode[sp+1]),
					consume:   chkHdr&4 != 0,
					noSpace:   chkHdr&8 != 0,
					skipTable: skipTable,
					guardMask: srcCode[sp+3],
					patOff:    uint16(srcCode[sp+4]) | (uint16(srcCode[sp+5]) << 8),
				}
				sp += 6
			}
			ruleRefs[i] = ruleRef{op: opWord, sub: uint8(len(words))}
			words = append(words, r)

		case opNumber:
			r := numRule{
				hdr:        hdr,
				prevMask:   prevMask,
				flags:      srcCode[sp],
				suffixMask: noMask,
				trans:      trans,
			}
			sp++
			if r.flags&nfHasSuffix != 0 {
				r.suffixMask = srcCode[sp]
				r.suffixPat = uint16(srcCode[sp+1]) | (uint16(srcCode[sp+2]) << 8)
				sp += 3
			}
			ruleRefs[i] = ruleRef{op: opNumber, sub: uint8(len(nums))}
			nums = append(nums, r)

		case opQuoted:
			qByte := srcCode[sp]
			qFlags := srcCode[sp+2]
			r := quotedRule{
				hdr:       hdr,
				prevMask:  prevMask,
				quoteByte: qByte,
				emit:      limn.TokenKind(srcCode[sp+1]),
				flags:     qFlags,
				stopMask:  quoteStopMask(qByte, qFlags&qfMultiline != 0),
				trans:     trans,
			}
			sp += 3
			if r.flags&qfHasPrefix != 0 {
				r.prefix = pool.Strings[srcCode[sp]]
				sp++
			}
			ruleRefs[i] = ruleRef{op: opQuoted, sub: uint8(len(quoted))}
			quoted = append(quoted, r)

		case opComment:
			r := commentRule{
				hdr:      hdr,
				prevMask: prevMask,
				flags:    srcCode[sp],
				trans:    trans,
			}
			sp++
			if r.flags&cfBlock != 0 {
				r.open = pool.Strings[srcCode[sp]]
				r.closeStr = pool.Strings[srcCode[sp+1]]
				sp += 2
			} else {
				cnt := int(srcCode[sp])
				sp++
				r.lits = make([]string, cnt)
				for j := 0; j < cnt; j++ {
					r.lits[j] = pool.Strings[srcCode[sp]]
					sp++
				}
			}
			ruleRefs[i] = ruleRef{op: opComment, sub: uint8(len(comments))}
			comments = append(comments, r)

		case opPat:
			patOff := uint16(srcCode[sp]) | (uint16(srcCode[sp+1]) << 8)
			sp += 2
			ruleRefs[i] = ruleRef{op: opPat, sub: uint8(len(pats))}
			pats = append(pats, patRule{
				hdr:      hdr,
				prevMask: prevMask,
				trans:    trans,
				patOff:   patOff,
			})
		}
		if !hasTransOverride {
			p = sp
		}
	}

	modes := make([]compiledMode, numModes)
	for mi := 0; mi < numModes; mi++ {
		m := &modes[mi]
		m.numSuffixMask = noMask
		m.fastIdentIdx = noRule
		m.fastQuotedIdx = [2]uint8{noRule, noRule}
		m.identGuardMask = noMask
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
			m.fastIdentIdx = ruleRefs[code[p]].sub
			p++
		}
		if mflags&mfHasIdentGuard != 0 {
			m.identGuardMask = code[p]
			cnt := code[p+1]
			p += 2
			if cnt&0x80 != 0 {
				m.guardChain = modes[cnt&0x7f].guardChain
			} else {
				m.guardChain = make([]uint8, 256)
				for j := 0; j < int(cnt); j++ {
					m.guardChain[code[p]] = code[p+1]
					p += 2
				}
			}
		}
		if mflags&mfHasLitGuard != 0 {
			cnt := code[p]
			p++
			if cnt&0x80 != 0 {
				base := &modes[cnt&0x7f]
				m.guardChain = base.guardChain
				m.litGuards = base.litGuards
			} else {
				if m.guardChain == nil {
					m.guardChain = make([]uint8, 256)
				}
				m.litGuards = make([]fastLitGuard, int(cnt))
				for j := 0; j < int(cnt); j++ {
					b := code[p]
					maskIdx := code[p+1]
					chainIdx := code[p+2]
					emit := limn.TokenKind(code[p+3])
					p += 4
					m.guardChain[b] = uint8(j)
					m.litGuards[j] = fastLitGuard{
						maskIdx:  maskIdx,
						chainIdx: chainIdx,
						emit:     emit,
						trans:    readTrans(code, &p),
					}
				}
			}
		}
		if mflags&mfHasFastQuoted != 0 {
			cnt := int(code[p])
			p++
			for j := 0; j < cnt; j++ {
				m.fastQuotedIdx[j] = ruleRefs[code[p]].sub
				p++
			}
		}
		if mflags&mfHasFastNum != 0 {
			nflags := code[p]
			p++
			if nflags&1 != 0 {
				m.numTrans = readTrans(code, &p)
			}
			if nflags&2 != 0 {
				m.numSuffixMask = code[p]
				m.numSuffixPat = uint16(code[p+1]) | (uint16(code[p+2]) << 8)
				p += 3
			}
		}

		slByte := code[p]
		p++
		if slByte&0x80 != 0 {
			m.fastSingle = modes[slByte&0x7f].fastSingle
		} else if slByte > 0 {
			m.fastSingle = make([]fastSingleLit, int(slByte))
			for j := 0; j < int(slByte); j++ {
				emit := limn.TokenKind(code[p])
				p++
				m.fastSingle[j] = fastSingleLit{emit: emit, trans: readTrans(code, &p)}
			}
		}

		chByte := code[p]
		p++
		if chByte&0x80 != 0 {
			m.chains = modes[chByte&0x7f].chains
		} else if chByte > 0 {
			m.chains = make([][]uint8, int(chByte))
			for j := 0; j < int(chByte); j++ {
				clen := int(code[p])
				p++
				m.chains[j] = code[p : p+clen]
				p += clen
			}
		}

		if code[p] == 0 {
			baseIdx := code[p+1]
			nPatches := int(code[p+2])
			p += 3
			m.action = modes[baseIdx].action
			for j := 0; j < nPatches; j++ {
				m.action[code[p]] = code[p+1]
				p += 2
			}
		} else {
			for b := 0; b < 256; {
				cnt := int(code[p])
				val := code[p+1]
				p += 2
				for k := 0; k < cnt; k++ {
					m.action[b] = val
					b++
				}
			}
		}
	}

	cm := &compiledVM{
		tables:    tables,
		strings:   pool.Strings,
		masks:     compiledMasks,
		patCode:   pool.PatCode,
		ruleRefs:  ruleRefs,
		lits:      lits,
		words:     words,
		nums:      nums,
		quoted:    quoted,
		comments:  comments,
		pats:      pats,
		modes:     modes,
		embeds:    spec.Embeds,
		startMode: spec.StartMode,
	}
	return limn.NewGrammar(spec.Name, func(src string, e *limn.Emitter) {
		scanVM(src, cm, e)
	}, spec.Aliases...)
}
