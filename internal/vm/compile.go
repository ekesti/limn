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

func storeRule[T any](refs []ruleRef, arr *[]T, i int, op uint8, overwrite bool, r T) {
	if overwrite && refs[i].op == op {
		(*arr)[refs[i].sub] = r
		return
	}
	refs[i] = ruleRef{op: op, sub: uint8(len(*arr))}
	*arr = append(*arr, r)
}

// BuildGrammar decodes a precompiled Spec into a reusable Grammar.
func BuildGrammar(spec Spec) *limn.Grammar {
	tables := make([]wordTable, len(spec.Tables))
	var collectGroups func(i int) []WordGroupSpec
	collectGroups = func(i int) []WordGroupSpec {
		ts := spec.Tables[i]
		if ts.Base == 0 {
			return ts.Groups
		}
		base := collectGroups(int(ts.Base) - 1)
		out := make([]WordGroupSpec, 0, len(base)+len(ts.Groups))
		out = append(out, base...)
		return append(out, ts.Groups...)
	}
	for i, ts := range spec.Tables {
		tables[i] = newWordTable(ts.FoldCase, collectGroups(i)...)
	}

	pool := spec.Pool
	compiledMasks := pool.compiledMasks()

	pCode := spec.ParentCode
	code := spec.Code
	pp, p := 0, 0
	parentNumRules, parentNumModes := 0, 0
	if len(pCode) > 0 {
		parentNumRules = int(pCode[pp])
		parentNumModes = int(pCode[pp+1])
		pp += 2
	}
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

	decodeRule := func(rCode []byte, rp *int, i int, overwrite bool) {
		op := rCode[*rp]
		*rp++
		srcCode := rCode
		sp := *rp
		var trans vmTrans
		hasTransOverride := false
		if op == opSharedRef || op == opSharedRefTrans {
			sp = int(uint16(rCode[*rp]) | (uint16(rCode[*rp+1]) << 8))
			*rp += 2
			if op == opSharedRefTrans {
				trans = readTrans(rCode, rp)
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
			storeRule(ruleRefs, &lits, i, opLit, overwrite, litRule{
				hdr:      hdr,
				prevMask: prevMask,
				emit:     emit,
				flags:    flags,
				nextMask: nextMask,
				trans:    trans,
				lits:     ruleLits,
			})

		case opWord:
			tIdx := srcCode[sp+2]
			r := wordRule{
				hdr:           hdr,
				prevMask:      prevMask,
				flags:         srcCode[sp],
				contMask:      srcCode[sp+1],
				tableIdx:      tIdx,
				wordTransFold: tIdx != noTable && int(tIdx) < len(spec.Tables) && spec.Tables[tIdx].FoldCase,
				trans:         trans,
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
				r.checks[ci] = vmWordCheck{
					when:      chkHdr & 3,
					kind:      limn.TokenKind(srcCode[sp+1]),
					consume:   chkHdr&4 != 0,
					noSpace:   chkHdr&8 != 0,
					skipTable: srcCode[sp+2],
					guardMask: srcCode[sp+3],
					patOff:    uint16(srcCode[sp+4]) | (uint16(srcCode[sp+5]) << 8),
				}
				sp += 6
			}
			storeRule(ruleRefs, &words, i, opWord, overwrite, r)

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
			storeRule(ruleRefs, &nums, i, opNumber, overwrite, r)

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
			if r.flags&qfHasEscFlags != 0 {
				r.escFlags = srcCode[sp]
				sp++
			}
			storeRule(ruleRefs, &quoted, i, opQuoted, overwrite, r)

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
			storeRule(ruleRefs, &comments, i, opComment, overwrite, r)

		case opPat:
			patOff := uint16(srcCode[sp]) | (uint16(srcCode[sp+1]) << 8)
			sp += 2
			storeRule(ruleRefs, &pats, i, opPat, overwrite, patRule{
				hdr:      hdr,
				prevMask: prevMask,
				trans:    trans,
				patOff:   patOff,
			})
		}
		if !hasTransOverride {
			*rp = sp
		}
	}

	if len(pCode) > 0 {
		for i := 0; i < parentNumRules; i++ {
			decodeRule(pCode, &pp, i, false)
		}
		nRulePatches := int(code[p])
		p++
		for k := 0; k < nRulePatches; k++ {
			idx := int(code[p])
			p++
			decodeRule(code, &p, idx, idx < parentNumRules)
		}
	} else {
		for i := 0; i < numRules; i++ {
			decodeRule(code, &p, i, false)
		}
	}

	modes := make([]compiledMode, numModes)
	decodeMode := func(mCode []byte, mp *int) compiledMode {
		var m compiledMode
		m.numSuffixMask = noMask
		m.fastIdentIdx = noRule
		m.fastQuotedIdx = [2]uint8{noRule, noRule}
		m.identGuardMask = noMask
		mflags := mCode[*mp]
		*mp++
		if mflags&mfHasDefaultKind != 0 {
			m.defaultKind = limn.TokenKind(mCode[*mp])
			*mp++
		}
		if mflags&mfHasNewlineTrans != 0 {
			m.newlineTr = readTrans(mCode, mp)
		}
		if mflags&mfHasDefaultTrans != 0 {
			m.defaultTr = readTrans(mCode, mp)
		}
		if mflags&mfHasFastIdent != 0 {
			m.fastIdentIdx = ruleRefs[mCode[*mp]].sub
			*mp++
		}
		if mflags&mfHasIdentGuard != 0 {
			m.identGuardMask = mCode[*mp]
			cnt := mCode[*mp+1]
			*mp += 2
			if cnt&0x80 != 0 {
				m.guardChain = modes[cnt&0x7f].guardChain
			} else {
				m.guardChain = make([]uint8, 256)
				for j := 0; j < int(cnt); j++ {
					m.guardChain[mCode[*mp]] = mCode[*mp+1]
					*mp += 2
				}
			}
		}
		if mflags&mfHasLitGuard != 0 {
			cnt := mCode[*mp]
			*mp++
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
					b := mCode[*mp]
					maskIdx := mCode[*mp+1]
					chainIdx := mCode[*mp+2]
					emit := limn.TokenKind(mCode[*mp+3])
					*mp += 4
					m.guardChain[b] = uint8(j)
					m.litGuards[j] = fastLitGuard{
						maskIdx:  maskIdx,
						chainIdx: chainIdx,
						emit:     emit,
						trans:    readTrans(mCode, mp),
					}
				}
			}
		}
		if mflags&mfHasFastQuoted != 0 {
			cnt := int(mCode[*mp])
			*mp++
			for j := 0; j < cnt; j++ {
				m.fastQuotedIdx[j] = ruleRefs[mCode[*mp]].sub
				*mp++
			}
		}
		if mflags&mfHasFastNum != 0 {
			nflags := mCode[*mp]
			*mp++
			if nflags&1 != 0 {
				m.numTrans = readTrans(mCode, mp)
			}
			if nflags&2 != 0 {
				m.numSuffixMask = mCode[*mp]
				m.numSuffixPat = uint16(mCode[*mp+1]) | (uint16(mCode[*mp+2]) << 8)
				*mp += 3
			}
		}

		slByte := mCode[*mp]
		*mp++
		if slByte&0xc0 == 0xc0 {
			base := modes[slByte&0x3f].fastSingle
			newLen := int(mCode[*mp])
			nPatches := int(mCode[*mp+1])
			*mp += 2
			m.fastSingle = make([]fastSingleLit, newLen)
			copy(m.fastSingle, base)
			for j := 0; j < nPatches; j++ {
				idx := int(mCode[*mp])
				emit := limn.TokenKind(mCode[*mp+1])
				*mp += 2
				m.fastSingle[idx] = fastSingleLit{emit: emit, trans: readTrans(mCode, mp)}
			}
		} else if slByte&0x80 != 0 {
			m.fastSingle = modes[slByte&0x3f].fastSingle
		} else if slByte > 0 {
			m.fastSingle = make([]fastSingleLit, int(slByte))
			for j := 0; j < int(slByte); j++ {
				emit := limn.TokenKind(mCode[*mp])
				*mp++
				m.fastSingle[j] = fastSingleLit{emit: emit, trans: readTrans(mCode, mp)}
			}
		}

		chByte := mCode[*mp]
		*mp++
		if chByte&0xc0 == 0xc0 {
			base := modes[chByte&0x3f].chains
			newLen := int(mCode[*mp])
			nPatches := int(mCode[*mp+1])
			*mp += 2
			m.chains = make([][]uint8, newLen)
			copy(m.chains, base)
			for j := 0; j < nPatches; j++ {
				idx := int(mCode[*mp])
				clen := int(mCode[*mp+1])
				*mp += 2
				m.chains[idx] = mCode[*mp : *mp+clen]
				*mp += clen
			}
		} else if chByte&0x80 != 0 {
			m.chains = modes[chByte&0x3f].chains
		} else if chByte > 0 {
			m.chains = make([][]uint8, int(chByte))
			for j := 0; j < int(chByte); j++ {
				clen := int(mCode[*mp])
				*mp++
				m.chains[j] = mCode[*mp : *mp+clen]
				*mp += clen
			}
		}

		if mCode[*mp] == 0 {
			baseIdx := mCode[*mp+1]
			nPatches := int(mCode[*mp+2])
			*mp += 3
			m.action = modes[baseIdx].action
			for j := 0; j < nPatches; j++ {
				m.action[mCode[*mp]] = mCode[*mp+1]
				*mp += 2
			}
		} else {
			for b := 0; b < 256; {
				cnt := int(mCode[*mp])
				val := mCode[*mp+1]
				*mp += 2
				for k := 0; k < cnt; k++ {
					m.action[b] = val
					b++
				}
			}
		}
		return m
	}

	if len(pCode) > 0 {
		for mi := 0; mi < parentNumModes; mi++ {
			modes[mi] = decodeMode(pCode, &pp)
		}
		nModePatches := int(code[p])
		p++
		for k := 0; k < nModePatches; k++ {
			idx := int(code[p])
			p++
			modes[idx] = decodeMode(code, &p)
		}
	} else {
		for mi := 0; mi < numModes; mi++ {
			modes[mi] = decodeMode(code, &p)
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
