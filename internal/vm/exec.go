package vm

import (
	"strings"

	"github.com/ekesti/limn"
)

func execRule(src string, pos int, lineStart bool, r *vmRule, cm *compiledVM, e *limn.Emitter, ps *patScratch) (int, vmTrans, bool) {
	n := len(src)
	hdr := r.hdr
	if hdr&hdrAtLineStart != 0 && !lineStart {
		return 0, vmTrans{}, false
	}
	if hdr&hdrPrevMask != 0 && pos > 0 {
		hit := hasBit(&r.prevMask, src[pos-1])
		if (hdr&hdrPrevInvert != 0) == hit {
			return 0, vmTrans{}, false
		}
	}

	switch r.op {
	case opLit:
		fold := r.sub8&lfCaseInsensitive != 0
		reqSpace := r.sub8&lfRequireSpaceAfter != 0
		hasNext := r.sub8&lfHasNextMask != 0
		for _, lit := range r.lits {
			if matchPrefix(src, pos, lit, fold) {
				end := pos + len(lit)
				if reqSpace && end < n && !isWordSpace(src[end]) {
					continue
				}
				if hasNext && (end >= n || !hasBit(&r.nextMask, src[end])) {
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
		sub := r.sub8
		end := pos + 1
		for end < n && hasBit(&r.contMask, src[end]) {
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
					if len(r.wordTrans) > 0 {
						if wt, ok := lookupWordTrans(w, r.wordTrans, r.wordTransFold); ok {
							tr = wt.trans
						}
					}
					e.Emit(pos, end, k)
					return end, tr, true
				}
			}
		}
		if sub&wfRequireTableHit != 0 {
			return 0, vmTrans{}, false
		}
		if !demoted && len(r.wordTrans) > 0 {
			if wt, ok := lookupWordTrans(w, r.wordTrans, r.wordTransFold); ok {
				tr = wt.trans
			}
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
		if kind == limn.Plain && sub&wfCallParen != 0 && hasCallParen(src, end) {
			kind = limn.Func
		}
		if kind == limn.Plain {
			kind = r.fallbackKind
		}
		if kind != limn.Plain {
			e.Emit(pos, end, kind)
		}
		return end, tr, true

	case opNumber:
		if r.sub8&nfDotLeading != 0 && (pos+1 >= n || !isDigit(src[pos+1])) {
			return 0, vmTrans{}, false
		}
		end := scanNumber(src, pos)
		if r.sub8&nfHasSuffix != 0 && end < n && hasBit(&r.nextMask, src[end]) {
			if patEnd, ok := runPat(src, end, n, r.patOff, cm, nil, ps, 0); ok {
				end = patEnd
			}
		}
		e.Emit(pos, end, limn.Number)
		return end, r.trans, true

	case opQuoted:
		return execQuoted(src, pos, r, e)

	case opComment:
		if r.sub8&cfBlock != 0 {
			if !strings.HasPrefix(src[pos:], r.open) {
				return 0, vmTrans{}, false
			}
			var end int
			if r.sub8&cfNested != 0 {
				end = scanNestedComment(src, pos+len(r.open), r.open, r.closeStr)
			} else {
				after := pos + len(r.open)
				if idx := strings.Index(src[after:], r.closeStr); idx >= 0 {
					end = after + idx + len(r.closeStr)
				} else {
					end = n
				}
			}
			if r.tableIdx >= 0 {
				emitSpanWithTable(src, pos, end, limn.Comment, &cm.tables[r.tableIdx], e)
			} else {
				e.Emit(pos, end, limn.Comment)
			}
			return end, r.trans, true
		}
		for _, lit := range r.lits {
			if strings.HasPrefix(src[pos:], lit) {
				after := pos + len(lit)
				end := n
				if nl := strings.IndexByte(src[after:], '\n'); nl >= 0 {
					end = after + nl
				}
				if r.tableIdx >= 0 {
					emitSpanWithTable(src, pos, end, limn.Comment, &cm.tables[r.tableIdx], e)
				} else {
					e.Emit(pos, end, limn.Comment)
				}
				return end, r.trans, true
			}
		}
		return 0, vmTrans{}, false

	case opPat:
		if end, ok := runPat(src, pos, n, r.patOff, cm, e, ps, 0); ok {
			return end, r.trans, true
		}
		return 0, vmTrans{}, false
	}

	return 0, vmTrans{}, false
}
