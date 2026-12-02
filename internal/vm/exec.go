package vm

import (
	"strings"

	"github.com/ekesti/limn"
)

func checkRuleHdr(src string, pos int, lineStart bool, hdr, prevMask uint8, cm *compiledVM) bool {
	if hdr&hdrAtLineStart != 0 && !lineStart {
		return false
	}
	if hdr&hdrPrevMask != 0 && pos > 0 {
		hit := hasBit(&cm.masks[prevMask], src[pos-1])
		if (hdr&hdrPrevInvert != 0) == hit {
			return false
		}
	}
	return true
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
	kind := limn.Plain
	for ci := uint8(0); ci < r.nChecks; ci++ {
		chk := &r.checks[ci]
		if chk.when != wcBeforeTable {
			continue
		}
		if newEnd, ok := evalWordCheck(src, end, chk, cm, ps); ok {
			end = newEnd
			if chk.kind != limn.Plain {
				e.Emit(pos, end, chk.kind)
			}
			return end, tr, true
		}
	}
	demoted := false
	if r.tableIdx >= 0 {
		if k := cm.tables[r.tableIdx].lookup(w); k != limn.Plain {
			for ci := uint8(0); ci < r.nChecks; ci++ {
				chk := &r.checks[ci]
				if chk.when != wcOnTableHit {
					continue
				}
				if chk.skipTable >= 0 && cm.tables[chk.skipTable].lookup(w) != limn.Plain {
					continue
				}
				if newEnd, ok := evalWordCheck(src, end, chk, cm, ps); ok {
					end = newEnd
					if chk.kind != limn.Plain {
						e.Emit(pos, end, chk.kind)
						return end, tr, true
					}
					demoted = true
					break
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
	for ci := uint8(0); ci < r.nChecks; ci++ {
		chk := &r.checks[ci]
		if chk.when != wcOnFallback {
			continue
		}
		if newEnd, ok := evalWordCheck(src, end, chk, cm, ps); ok {
			end = newEnd
			kind = chk.kind
			break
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

func execRule(src string, pos int, lineStart bool, rIdx uint8, cm *compiledVM, e *limn.Emitter, ps *patScratch) (int, vmTrans, bool) {
	n := len(src)
	ref := cm.ruleRefs[rIdx]

	switch ref.op {
	case opLit:
		r := &cm.lits[ref.sub]
		if !checkRuleHdr(src, pos, lineStart, r.hdr, r.prevMask, cm) {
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
		if !checkRuleHdr(src, pos, lineStart, r.hdr, r.prevMask, cm) {
			return 0, vmTrans{}, false
		}
		return execWord(src, pos, r, cm, e, ps)

	case opNumber:
		r := &cm.nums[ref.sub]
		if !checkRuleHdr(src, pos, lineStart, r.hdr, r.prevMask, cm) {
			return 0, vmTrans{}, false
		}
		if r.flags&nfDotLeading != 0 && (pos+1 >= n || !isDigit(src[pos+1])) {
			return 0, vmTrans{}, false
		}
		end := scanNumber(src, pos)
		if r.suffixMask != noMask && end < n && hasBit(&cm.masks[r.suffixMask], src[end]) {
			if patEnd, ok := runPat(src, end, n, r.suffixPat, cm, nil, ps, 0); ok {
				end = patEnd
			}
		}
		e.Emit(pos, end, limn.Number)
		return end, r.trans, true

	case opQuoted:
		r := &cm.quoted[ref.sub]
		if !checkRuleHdr(src, pos, lineStart, r.hdr, r.prevMask, cm) {
			return 0, vmTrans{}, false
		}
		return execQuoted(src, pos, r, e)

	case opComment:
		r := &cm.comments[ref.sub]
		if !checkRuleHdr(src, pos, lineStart, r.hdr, r.prevMask, cm) {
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
		if !checkRuleHdr(src, pos, lineStart, r.hdr, r.prevMask, cm) {
			return 0, vmTrans{}, false
		}
		if end, ok := runPat(src, pos, n, r.patOff, cm, e, ps, 0); ok {
			return end, r.trans, true
		}
		return 0, vmTrans{}, false
	}

	return 0, vmTrans{}, false
}
