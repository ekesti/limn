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
		hit := hasBit(&cm.masks[prevMask], pb)
		if (hdr&hdrPrevInvert != 0) == hit {
			return false
		}
	}
	return true
}

func matchWordChecks(src, w string, end int, checks []vmWordCheck, when uint8, cm *compiledVM, ps *patScratch) (limn.TokenKind, int, bool) {
	n := len(src)
	wsPos := -1
	for i := range checks {
		chk := &checks[i]
		if chk.when != when {
			continue
		}
		p := end
		if !chk.consume && !chk.noSpace {
			if wsPos < 0 {
				wsPos = skipHSpace(src, end)
			}
			p = wsPos
		}
		guard := &cm.masks[chk.guardMask]
		if p < n {
			if !hasBit(guard, src[p]) {
				continue
			}
		} else if !hasBit(guard, '\n') {
			continue
		}
		if chk.skipTable != noTable && cm.tables[chk.skipTable].lookup(w) != limn.Plain {
			continue
		}
		if patEnd, ok := runPat(src, p, n, chk.patOff, cm, nil, nil, ps, 0); ok {
			if chk.consume {
				return chk.kind, patEnd, true
			}
			return chk.kind, end, true
		}
	}
	return limn.Plain, end, false
}

func execWord(src string, pos int, r *wordRule, cm *compiledVM, e *limn.Emitter, ps *patScratch) (int, vmTrans, bool) {
	n := len(src)
	flags := r.flags
	cont := &cm.masks[r.contMask]
	end := pos + 1
	for end < n && hasBit(cont, src[end]) {
		end++
	}

	w := src[pos:end]
	tr := r.trans
	checks := r.checks[:r.nChecks]
	if len(checks) > 0 {
		if ck, newEnd, ok := matchWordChecks(src, w, end, checks, wcBeforeTable, cm, ps); ok {
			end = newEnd
			if ck != limn.Plain {
				e.Emit(pos, end, ck)
			}
			return end, tr, true
		}
	}
	demoted := false
	if r.tableIdx != noTable {
		if k := cm.tables[r.tableIdx].lookup(w); k != limn.Plain {
			if len(checks) > 0 {
				if ck, newEnd, ok := matchWordChecks(src, w, end, checks, wcOnTableHit, cm, ps); ok {
					end = newEnd
					if ck != limn.Plain {
						e.Emit(pos, end, ck)
						return end, tr, true
					}
					demoted = true
				}
			}
			if !demoted {
				if k == r.kindTransKind && r.kindTrans.op != trStay {
					tr = r.kindTrans
				}
				if len(r.wordTrans) > 0 && hasBit(&r.wtFirstMask, wtTag(src[pos], src[end-1], len(w), r.wordTransFold)) {
					if wt, ok := lookupWordTrans(w, r.wordTrans, r.wordTransFold); ok {
						tr = wt.trans
					}
				}
				e.Emit(pos, end, k)
				return end, tr, true
			}
		}
	}
	if flags&wfRequireTableHit != 0 {
		return 0, vmTrans{}, false
	}
	kind := limn.Plain
	if len(checks) > 0 {
		if ck, newEnd, ok := matchWordChecks(src, w, end, checks, wcOnFallback, cm, ps); ok {
			end = newEnd
			kind = ck
		}
	}
	if kind == limn.Plain && flags&wfCallParen != 0 && hasCallParen(src, end) {
		kind = limn.Func
	}
	if kind == limn.Plain {
		kind = r.fallbackKind
	}
	if kind != limn.Plain {
		e.Emit(pos, end, kind)
	}
	return end, tr, true
}

func execRule(src string, pos int, lineStart bool, rIdx, outerMode uint8, outerStack []byte, cm *compiledVM, e *limn.Emitter, ps *patScratch) (int, vmTrans, bool) {
	n := len(src)
	resumed := e.Resumed()
	ref := cm.ruleRefs[rIdx]

	switch ref.op {
	case opLit:
		r := &cm.lits[ref.sub]
		if !checkRuleHdr(src, pos, lineStart, resumed, r.hdr, r.prevMask, cm) {
			return 0, vmTrans{}, false
		}
		fold := r.flags&lfCaseInsensitive != 0
		reqSpace := r.flags&lfRequireSpaceAfter != 0
		hasNext := r.nextMask != noMask
		for _, lit := range r.lits {
			if matchPrefix(src, pos, lit, fold) {
				end := pos + len(lit)
				if reqSpace && end < n && !isWordSpace(src[end]) {
					continue
				}
				if hasNext && (end >= n || !hasBit(&cm.masks[r.nextMask], src[end])) {
					continue
				}
				if r.emit != limn.Plain {
					e.Emit(pos, end, r.emit)
				}
				return end, r.trans, true
			}
		}
		return 0, vmTrans{}, false

	case opWord:
		r := &cm.words[ref.sub]
		if !checkRuleHdr(src, pos, lineStart, resumed, r.hdr, r.prevMask, cm) {
			return 0, vmTrans{}, false
		}
		return execWord(src, pos, r, cm, e, ps)

	case opNumber:
		r := &cm.nums[ref.sub]
		if !checkRuleHdr(src, pos, lineStart, resumed, r.hdr, r.prevMask, cm) {
			return 0, vmTrans{}, false
		}
		if r.flags&nfDotLeading != 0 && (pos+1 >= n || !isDigit(src[pos+1])) {
			return 0, vmTrans{}, false
		}
		end := scanNumber(src, pos)
		if r.suffixMask != noMask && end < n && hasBit(&cm.masks[r.suffixMask], src[end]) {
			if patEnd, ok := runPat(src, end, n, r.suffixPat, cm, nil, nil, ps, 0); ok {
				end = patEnd
			}
		}
		e.Emit(pos, end, limn.Number)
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
			var end int
			if r.flags&cfNested != 0 {
				end = scanNestedComment(src, pos+len(r.open), r.open, r.closeStr)
			} else {
				after := pos + len(r.open)
				if idx := strings.Index(src[after:], r.closeStr); idx >= 0 {
					end = after + idx + len(r.closeStr)
				} else {
					end = n
				}
			}
			e.Emit(pos, end, limn.Comment)
			return end, r.trans, true
		}
		for _, lit := range r.lits {
			if strings.HasPrefix(src[pos:], lit) {
				after := pos + len(lit)
				end := n
				if nl := strings.IndexByte(src[after:], '\n'); nl >= 0 {
					end = after + nl
				}
				e.Emit(pos, end, limn.Comment)
				return end, r.trans, true
			}
		}
		return 0, vmTrans{}, false

	case opPat:
		r := &cm.pats[ref.sub]
		if !checkRuleHdr(src, pos, lineStart, resumed, r.hdr, r.prevMask, cm) {
			return 0, vmTrans{}, false
		}
		var outer *patOuter
		if e.CheckpointsActive() {
			outer = &patOuter{mode: outerMode, stack: outerStack, trans: r.trans}
		}
		if end, ok := runPat(src, pos, n, r.patOff, cm, e, outer, ps, 0); ok {
			return end, r.trans, true
		}
		return 0, vmTrans{}, false
	}

	return 0, vmTrans{}, false
}
