package machine

import (
	"strings"

	"github.com/ekesti/limn"
	"github.com/ekesti/limn/cursor"
)

func scanStringDelim(src string, start, bodyPos int, closeDelim string, multiline, raw, escapes bool, e *limn.Emitter) int {
	n := len(src)
	if raw {
		if len(closeDelim) == 1 {
			q := closeDelim[0]
			if idx := strings.IndexByte(src[bodyPos:], q); idx >= 0 {
				end := bodyPos + idx + 1
				if !multiline {
					if nl := strings.IndexByte(src[bodyPos:bodyPos+idx], '\n'); nl >= 0 {
						end = bodyPos + nl
					}
				}
				e.Emit(start, end, limn.String)
				return end
			}
		} else if idx := strings.Index(src[bodyPos:], closeDelim); idx >= 0 {
			end := bodyPos + idx + len(closeDelim)
			e.Emit(start, end, limn.String)
			return end
		}
		end := n
		if !multiline {
			if nl := strings.IndexByte(src[bodyPos:], '\n'); nl >= 0 {
				end = bodyPos + nl
			}
		}
		e.Emit(start, end, limn.String)
		return end
	}

	i := bodyPos
	segStart := start
	for i < n {
		ch := src[i]
		if ch == '\n' && !multiline {
			e.Emit(segStart, i, limn.String)
			return i
		}
		if len(closeDelim) == 1 {
			if ch == closeDelim[0] {
				i++
				e.Emit(segStart, i, limn.String)
				return i
			}
		} else if len(src)-i >= len(closeDelim) && src[i:i+len(closeDelim)] == closeDelim {
			i += len(closeDelim)
			e.Emit(segStart, i, limn.String)
			return i
		}
		if ch == '\\' {
			escEnd := cursor.ScanEscape(src, i)
			if escapes {
				if i > segStart {
					e.Emit(segStart, i, limn.String)
				}
				e.Emit(i, escEnd, limn.Escape)
				segStart = escEnd
			}
			i = escEnd
			continue
		}
		i++
	}
	e.Emit(segStart, n, limn.String)
	return n
}

func execRule(cr *compiledRule, src string, pos int, lineStart bool, e *limn.Emitter) (int, Transition, StateID, StateID, bool) {
	r := &cr.rule
	switch r.kind {
	case rkLiteral:
		if cr.litLen == 1 {
			e.Emit(pos, pos+1, r.tokenKind)
			return pos + 1, r.action, r.target, r.retState, true
		}
		if len(src)-pos >= cr.litLen && src[pos:pos+cr.litLen] == r.lit {
			e.Emit(pos, pos+cr.litLen, r.tokenKind)
			return pos + cr.litLen, r.action, r.target, r.retState, true
		}
		return pos, Stay, 0, 0, false

	case rkLineComment:
		if len(src)-pos < cr.litLen || src[pos:pos+cr.litLen] != r.lit {
			return pos, Stay, 0, 0, false
		}
		end := pos + cr.litLen
		if nl := strings.IndexByte(src[end:], '\n'); nl >= 0 {
			end += nl
		} else {
			end = len(src)
		}
		if r.todo {
			cursor.EmitCommentWithTodo(src, pos, end, e)
		} else {
			e.Emit(pos, end, limn.Comment)
		}
		return end, Stay, 0, 0, true

	case rkBlockComment:
		if len(src)-pos < cr.litLen || src[pos:pos+cr.litLen] != r.lit {
			return pos, Stay, 0, 0, false
		}
		cur := cursor.Cursor{Src: src, Pos: pos + cr.litLen}
		if r.nested {
			cur.ScanNestedComment(r.lit, r.close)
		} else {
			cur.ScanUntil(r.close)
		}
		if r.todo {
			cursor.EmitCommentWithTodo(src, pos, cur.Pos, e)
		} else {
			e.Emit(pos, cur.Pos, limn.Comment)
		}
		return cur.Pos, Stay, 0, 0, true

	case rkQuoted:
		end := scanStringDelim(src, pos, pos+1, r.lit, r.multiline, r.raw, r.escapes, e)
		return end, r.action, r.target, r.retState, true

	case rkTripleQuoted:
		if len(src)-pos < 3 || src[pos+1] != cr.firstLitB || src[pos+2] != cr.firstLitB {
			return pos, Stay, 0, 0, false
		}
		end := scanStringDelim(src, pos, pos+3, r.lit, true, r.raw, r.escapes, e)
		return end, r.action, r.target, r.retState, true

	case rkEscape:
		escEnd := cursor.ScanEscape(src, pos)
		e.Emit(pos, escEnd, r.tokenKind)
		return escEnd, Stay, 0, 0, true

	case rkPrefixIdent:
		n := len(src)
		if pos+1 >= n || !cursor.IsIdentStart(src[pos+1]) {
			return pos, Stay, 0, 0, false
		}
		end := pos + 2
		if cr.hasExtra {
			for end < n && (cursor.IsIdentCont(src[end]) || cr.extraCont[src[end]]) {
				end++
			}
		} else {
			for end < n && cursor.IsIdentCont(src[end]) {
				end++
			}
		}
		e.Emit(pos, end, r.tokenKind)
		return end, r.action, r.target, r.retState, true

	case rkLeadingDotNum:
		if pos+1 >= len(src) || !cursor.IsDigit(src[pos+1]) {
			return pos, Stay, 0, 0, false
		}
		end := cursor.ScanNumber(src, pos)
		e.Emit(pos, end, limn.Number)
		return end, Stay, 0, 0, true

	case rkCustom:
		res := r.fn(src, pos, lineStart, e)
		if !res.OK || res.End <= pos {
			return pos, Stay, 0, 0, false
		}
		return res.End, res.Action, res.Target, res.ReturnState, true

	case rkLineStart:
		if !lineStart {
			return pos, Stay, 0, 0, false
		}
		res := r.fn(src, pos, lineStart, e)
		if !res.OK || res.End <= pos {
			return pos, Stay, 0, 0, false
		}
		return res.End, res.Action, res.Target, res.ReturnState, true
	}
	return pos, Stay, 0, 0, false
}

func (m *compiledMachine) applyTransition(
	stack *[stateStackCap]StateID,
	sp *int,
	st **compiledState,
	action Transition,
	target StateID,
	retState StateID,
) {
	switch action {
	case Stay:
		return
	case Push:
		if int(target) < len(m.states) && *sp+1 < len(stack) {
			*sp++
			stack[*sp] = target
			*st = &m.states[target]
		}
	case Pop:
		if *sp > 0 {
			*sp--
			*st = &m.states[stack[*sp]]
		}
	case Swap:
		if int(target) < len(m.states) {
			stack[*sp] = target
			*st = &m.states[target]
		}
	case SwapPush:
		if int(retState) < len(m.states) {
			stack[*sp] = retState
		}
		if int(target) < len(m.states) {
			if *sp+1 < len(stack) {
				*sp++
				stack[*sp] = target
				*st = &m.states[target]
			} else {
				*st = &m.states[stack[*sp]]
			}
		}
	}
}

func (m *compiledMachine) scan(src string, e *limn.Emitter) {
	n := len(src)
	if n == 0 || len(m.states) == 0 {
		return
	}

	var stack [stateStackCap]StateID
	sp := 0
	st := &m.states[0]
	i := 0
	lineStart := true
	checkStop := e.CanStopEarly()

	for i < n && (!checkStop || !e.Stopped()) {
		prev := i
		ch := src[i]
		code := st.dispatch[ch]

		if code >= opRuleBase {
			bucket := &st.buckets[code-opRuleBase]
			matched := false
			for rIdx := range bucket.rules {
				cr := &bucket.rules[rIdx]
				next, act, tgt, ret, ok := execRule(cr, src, i, lineStart, e)
				if !ok {
					continue
				}
				if next <= i {
					next = i + 1
				}
				i = next
				lineStart = src[i-1] == '\n'
				m.applyTransition(&stack, &sp, &st, act, tgt, ret)
				matched = true
				break
			}
			if matched {
				continue
			}
			code = bucket.fallbackOp
		}

		switch code {
		case opSpace:
			if src[i] == '\n' {
				lineStart = true
			}
			i++
			for i < n {
				b := src[i]
				if b == '\n' {
					lineStart = true
					i++
					continue
				}
				if b == ' ' || b == '\t' || b == '\r' {
					i++
					continue
				}
				break
			}
			continue

		case opSkip:
			if st.popOnMiss && sp > 0 {
				sp--
				st = &m.states[stack[sp]]
				continue
			}
			start := i
			for {
				if src[i] == '\n' {
					lineStart = true
				} else {
					lineStart = false
				}
				i++
				if i >= n || st.dispatch[src[i]] != opSkip {
					break
				}
			}
			if st.defaultKind != limn.Plain {
				e.Emit(start, i, st.defaultKind)
			}
			continue

		case opIdent:
			start := i
			i++
			for i < n && st.identCont[src[i]] {
				i++
			}
			if st.identHook != nil {
				newEnd, act, tgt := st.identHook(src, start, i, st.words, e)
				if newEnd > i {
					i = newEnd
				}
				lineStart = false
				m.applyTransition(&stack, &sp, &st, act, tgt, st.id)
				continue
			}
			w := src[start:i]
			var kind limn.TokenKind
			if st.words != nil {
				kind = st.words.Lookup(w)
			}
			if kind == limn.Plain && st.identCalls && cursor.HasCallParen(src, i) {
				kind = limn.Func
			}
			if kind != limn.Plain {
				e.Emit(start, i, kind)
			}
			lineStart = false
			m.applyTransition(&stack, &sp, &st, st.identAction, st.identTarget, st.id)

		case opNumber:
			end := cursor.ScanNumber(src, i)
			e.Emit(i, end, limn.Number)
			i = end
			lineStart = false
			m.applyTransition(&stack, &sp, &st, st.numAction, st.numTarget, st.id)

		case opPunct:
			start := i
			i++
			for i < n && st.dispatch[src[i]] == opPunct {
				i++
			}
			e.Emit(start, i, limn.Punctuation)
			lineStart = false
			m.applyTransition(&stack, &sp, &st, st.punctAction, st.punctTarget, st.id)

		case opOper:
			start := i
			i++
			for i < n && st.dispatch[src[i]] == opOper {
				i++
			}
			e.Emit(start, i, limn.Operator)
			lineStart = false
			m.applyTransition(&stack, &sp, &st, st.operAction, st.operTarget, st.id)
		}

		if i <= prev {
			i = prev + 1
		}
	}
}
