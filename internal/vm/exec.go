package vm

import (
	"strings"

	"github.com/ekesti/limn"
	"github.com/ekesti/limn/cursor"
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
		if sub&wfBangMacro != 0 && end < n && src[end] == '!' {
			e.Emit(pos, end+1, limn.Func)
			return end + 1, r.trans, true
		}

		w := src[pos:end]
		tr := r.trans
		kind := limn.Plain
		for ci := uint8(0); ci < r.nChecks; ci++ {
			chk := &r.checks[ci]
			if chk.when != wcBeforeTable {
				continue
			}
			p := skipHSpace(src, end)
			if p < n && hasBit(&chk.guard, src[p]) && execPatMatch(src, p, cm, chk.patOff, ps) {
				if chk.kind != limn.Plain {
					e.Emit(pos, end, chk.kind)
				}
				return end, tr, true
			}
		}
		if r.tableIdx >= 0 {
			if k := cm.tables[r.tableIdx].Lookup(w); k != limn.Plain {
				for ci := uint8(0); ci < r.nChecks; ci++ {
					chk := &r.checks[ci]
					if chk.when != wcOnTableHit {
						continue
					}
					p := skipHSpace(src, end)
					if p < n && hasBit(&chk.guard, src[p]) &&
						(chk.skipTable < 0 || cm.tables[chk.skipTable].Lookup(w) == limn.Plain) &&
						execPatMatch(src, p, cm, chk.patOff, ps) {
						if chk.kind != limn.Plain {
							e.Emit(pos, end, chk.kind)
						}
						return end, tr, true
					}
				}
				if k == limn.Keyword && r.kwdTrans.op != trStay {
					tr = r.kwdTrans
				}
				if len(r.wordTrans) > 0 {
					if wt, ok := lookupWordTrans(w, r.wordTrans); ok {
						tr = wt.trans
					}
				}
				e.Emit(pos, end, k)
				return end, tr, true
			}
		}
		if sub&wfRequireTableHit != 0 {
			return 0, vmTrans{}, false
		}
		if len(r.wordTrans) > 0 {
			if wt, ok := lookupWordTrans(w, r.wordTrans); ok {
				tr = wt.trans
			}
		}
		for ci := uint8(0); ci < r.nChecks; ci++ {
			chk := &r.checks[ci]
			if chk.when != wcOnFallback {
				continue
			}
			p := skipHSpace(src, end)
			if p < n && hasBit(&chk.guard, src[p]) && execPatMatch(src, p, cm, chk.patOff, ps) {
				kind = chk.kind
				break
			}
		}
		if kind == limn.Plain && sub&wfCallParen != 0 && cursor.HasCallParen(src, end) {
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
		if r.sub8&nfDotLeading != 0 && (pos+1 >= n || !cursor.IsDigit(src[pos+1])) {
			return 0, vmTrans{}, false
		}
		end := cursor.ScanNumber(src, pos)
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
				cur := cursor.Cursor{Src: src, Pos: pos + len(r.open)}
				cur.ScanNestedComment(r.open, r.closeStr)
				end = cur.Pos
			} else {
				after := pos + len(r.open)
				if idx := strings.Index(src[after:], r.closeStr); idx >= 0 {
					end = after + idx + len(r.closeStr)
				} else {
					end = n
				}
			}
			if r.sub8&cfEmitTodo != 0 {
				cursor.EmitCommentWithTodo(src, pos, end, e)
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
				if r.sub8&cfEmitTodo != 0 {
					cursor.EmitCommentWithTodo(src, pos, end, e)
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
