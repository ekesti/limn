package vm

import (
	"strings"

	"github.com/ekesti/limn"
)

func checkRuleHdr(src string, pos int, lineStart, resumed bool, hdr, prevMask uint8, cm *compiledVM) bool {
	if hdr&hdrAtLineStart != 0 && !lineStart {
		return false
	}
	if hdr&hdrPrevMask != 0 && (pos > 0 || resumed) {
		var pb byte = '\n'
		if pos > 0 {
			pb = src[pos-1]
		}
		if (hdr&hdrPrevInvert != 0) == cm.masks[prevMask].has(pb) {
			return false
		}
	}
	return true
}

func byteOrNL(src string, pos int) byte {
	if pos < len(src) {
		return src[pos]
	}
	return '\n'
}

func canHitWordCheck(src string, end int, wsEnd *int, r *wordRule) bool {
	if r.hasAdjCheck && r.checkAdjMask.has(byteOrNL(src, end)) {
		return true
	}
	if r.hasWSCheck {
		if *wsEnd < 0 {
			*wsEnd = skipHSpace(src, end)
		}
		if r.checkWSMask.has(byteOrNL(src, *wsEnd)) {
			return true
		}
	}
	return false
}

func matchWordChecks(src, w string, end, wsEnd int, checks []vmWordCheck, when uint8, cm *compiledVM, ps **patScratch) (limn.TokenKind, int, vmTrans, bool) {
	for i := range checks {
		chk := &checks[i]
		if chk.when != when {
			continue
		}
		p := end
		if !chk.consume && !chk.noSpace {
			if wsEnd < 0 {
				wsEnd = skipHSpace(src, end)
			}
			p = wsEnd
		}
		if !cm.masks[chk.guardMask].has(byteOrNL(src, p)) {
			continue
		}
		if chk.skipTable != noTable && cm.tables[chk.skipTable].lookup(w) != limn.Plain {
			continue
		}
		if *ps == nil {
			*ps = getPatScratch()
		}
		if patEnd, ok := runPat(src, p, len(src), chk.patOff, cm, nil, nil, *ps, 0); ok {
			if chk.consume {
				return chk.kind, patEnd, chk.trans, true
			}
			return chk.kind, end, chk.trans, true
		}
	}
	return limn.Plain, end, vmTrans{}, false
}

func resolveWordTrans(w string, k limn.TokenKind, r *wordRule) vmTrans {
	tr := r.trans
	if k == r.kindTransKind && r.kindTrans.op != trStay {
		tr = r.kindTrans
	}
	if len(r.wordTrans) > 0 && r.wtFirstMask.has(wtTag(w[0], w[len(w)-1], len(w), r.wordTransFold)) {
		if wt, ok := lookupWordTrans(w, r.wordTrans, r.wordTransFold); ok {
			return wt.trans
		}
	}
	return tr
}

func execWordEnd(src string, pos, end, wsEnd int, hasChecks bool, r *wordRule, cm *compiledVM, e *limn.Emitter, ps **patScratch) (int, vmTrans, bool) {
	w := src[pos:end]
	var checks []vmWordCheck
	if hasChecks {
		checks = cm.wordChecks[r.checkStart : int(r.checkStart)+int(r.checkLen)]
		if r.checkPhases&(1<<wcBeforeTable) != 0 {
			if ck, newEnd, chkTr, ok := matchWordChecks(src, w, end, wsEnd, checks, wcBeforeTable, cm, ps); ok {
				if ck != limn.Plain {
					e.EmitVM(pos, newEnd, ck)
				}
				if chkTr.op != trStay {
					return newEnd, chkTr, true
				}
				return newEnd, r.trans, true
			}
		}
	}
	demoted := false
	if r.tableIdx != noTable {
		if k := cm.tables[r.tableIdx].lookup(w); k != limn.Plain {
			if hasChecks && r.checkPhases&(1<<wcOnTableHit) != 0 {
				if ck, newEnd, chkTr, ok := matchWordChecks(src, w, end, wsEnd, checks, wcOnTableHit, cm, ps); ok {
					if ck != limn.Plain {
						e.EmitVM(pos, newEnd, ck)
						if chkTr.op != trStay {
							return newEnd, chkTr, true
						}
						return newEnd, r.trans, true
					}
					demoted = true
				}
			}
			if !demoted {
				e.EmitVM(pos, end, k)
				return end, resolveWordTrans(w, k, r), true
			}
		}
	}
	if r.flags&wfRequireTableHit != 0 {
		return 0, vmTrans{}, false
	}
	kind, tr := limn.Plain, r.trans
	if r.flags&wfCamelType != 0 && isCamelType(w) {
		kind = limn.Type
	}
	if kind == limn.Plain && hasChecks && r.checkPhases&(1<<wcOnFallback) != 0 {
		if ck, newEnd, chkTr, ok := matchWordChecks(src, w, end, wsEnd, checks, wcOnFallback, cm, ps); ok {
			end, kind = newEnd, ck
			if chkTr.op != trStay {
				tr = chkTr
			}
		}
	}
	if kind == limn.Plain && r.flags&wfCallParen != 0 {
		if wsEnd < 0 {
			wsEnd = skipHSpace(src, end)
		}
		if wsEnd < len(src) && src[wsEnd] == '(' {
			kind = limn.Func
		}
	}
	if kind == limn.Plain {
		kind = r.fallbackKind
	}
	if kind != limn.Plain {
		e.EmitVM(pos, end, kind)
	}
	return end, tr, true
}

func execRule(src string, pos int, lineStart bool, rIdx, outerMode uint8, outerStack []byte, cm *compiledVM, e *limn.Emitter, ps **patScratch) (int, vmTrans, bool) {
	n := len(src)
	resumed := e.Resumed()
	ref := cm.ruleRefs[rIdx]

	switch ref.op {
	case opLit:
		r := &cm.lits[ref.sub]
		if !checkRuleHdr(src, pos, lineStart, resumed, r.hdr, r.prevMask, cm) {
			return 0, vmTrans{}, false
		}
		fold, reqSpace, hasNext := r.flags&lfCaseInsensitive != 0, r.flags&lfRequireSpaceAfter != 0, r.nextMask != noMask
		for _, lit := range r.lits {
			if !matchPrefix(src, pos, lit, fold) {
				continue
			}
			end := pos + len(lit)
			if reqSpace && end < n && !isWordSpace(src[end]) {
				continue
			}
			if hasNext && (end >= n || !cm.masks[r.nextMask].has(src[end])) {
				continue
			}
			if r.emit != limn.Plain {
				e.EmitVM(pos, end, r.emit)
			}
			return end, r.trans, true
		}

	case opWord:
		r := &cm.words[ref.sub]
		if !checkRuleHdr(src, pos, lineStart, resumed, r.hdr, r.prevMask, cm) {
			return 0, vmTrans{}, false
		}
		cont := &cm.masks[r.contMask]
		end := pos + 1
		for end < n && cont.has(src[end]) {
			end++
		}
		wsEnd := -1
		hasChecks := r.checkLen > 0 && canHitWordCheck(src, end, &wsEnd, r)
		return execWordEnd(src, pos, end, wsEnd, hasChecks, r, cm, e, ps)

	case opNumber:
		r := &cm.nums[ref.sub]
		if !checkRuleHdr(src, pos, lineStart, resumed, r.hdr, r.prevMask, cm) {
			return 0, vmTrans{}, false
		}
		if r.flags&nfDotLeading != 0 && (pos+1 >= n || !isDigit(src[pos+1])) {
			return 0, vmTrans{}, false
		}
		end := scanNumber(src, pos)
		if r.suffixMask != noMask && end < n && cm.masks[r.suffixMask].has(src[end]) {
			if *ps == nil {
				*ps = getPatScratch()
			}
			if patEnd, ok := runPat(src, end, n, r.suffixPat, cm, nil, nil, *ps, 0); ok {
				end = patEnd
			}
		}
		e.EmitVM(pos, end, limn.Number)
		return end, r.trans, true

	case opQuoted:
		r := &cm.quoted[ref.sub]
		if !checkRuleHdr(src, pos, lineStart, resumed, r.hdr, r.prevMask, cm) {
			return 0, vmTrans{}, false
		}
		return execQuoted(src, pos, r, e)

	case opComment:
		r := &cm.comments[ref.sub]
		if !checkRuleHdr(src, pos, lineStart, resumed, r.hdr, r.prevMask, cm) {
			return 0, vmTrans{}, false
		}
		if r.flags&cfBlock != 0 {
			if !strings.HasPrefix(src[pos:], r.open) {
				return 0, vmTrans{}, false
			}
			after := pos + len(r.open)
			end := n
			if r.flags&cfNested != 0 {
				end = scanNestedComment(src, after, r.open, r.closeStr)
			} else if idx := strings.Index(src[after:], r.closeStr); idx >= 0 {
				end = after + idx + len(r.closeStr)
			}
			e.EmitVM(pos, end, limn.Comment)
			return end, r.trans, true
		}
		for _, lit := range r.lits {
			if strings.HasPrefix(src[pos:], lit) {
				end := findNL(src, pos+len(lit), n)
				e.EmitVM(pos, end, limn.Comment)
				return end, r.trans, true
			}
		}

	case opPat:
		r := &cm.pats[ref.sub]
		if !checkRuleHdr(src, pos, lineStart, resumed, r.hdr, r.prevMask, cm) {
			return 0, vmTrans{}, false
		}
		var outer *patOuter
		if e.CheckpointsActive() {
			outer = &patOuter{mode: outerMode, stack: outerStack, trans: r.trans}
		}
		if *ps == nil {
			*ps = getPatScratch()
		}
		if end, ok := runPat(src, pos, n, r.patOff, cm, e, outer, *ps, 0); ok {
			return end, r.trans, true
		}
	}
	return 0, vmTrans{}, false
}
