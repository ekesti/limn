package limn

import "strings"

// StateID identifies a state inside a StateMachine grammar.
// State 0 is always the initial state.
type StateID uint8

// Transition selects how the state stack updates after matching a rule or token class.
type Transition uint8

const (
	Stay Transition = iota
	Push
	Pop
	Swap
	SwapPush // Replaces the top of stack with ReturnState, then pushes Target.
)

// StepResult is returned by a StepFunc rule.
// If OK is true and End > pos, the scanner advances to End and applies the transition.
type StepResult struct {
	End         int
	Action      Transition
	Target      StateID
	ReturnState StateID
	OK          bool
}

// StepFunc handles a byte-dispatched custom rule at src[pos:].
type StepFunc func(src string, pos int, lineStart bool, e *Emitter) StepResult

// IdentFunc handles identifier classification and emission for src[start:end].
// It returns the consumed end offset (typically end, or larger if trailing characters
// were consumed) and the state transition to apply.
type IdentFunc func(src string, start, end int, words *WordTable, e *Emitter) (newEnd int, action Transition, target StateID)

type ruleKind uint8

const (
	rkLiteral ruleKind = iota + 1
	rkLineComment
	rkBlockComment
	rkQuoted
	rkTripleQuoted
	rkEscape
	rkPrefixIdent
	rkLeadingDotNum
	rkCustom
	rkLineStart
)

// StateRule describes a single byte-dispatched match rule within a State.
type StateRule struct {
	kind       ruleKind
	firstBytes string
	lit        string
	close      string
	tokenKind  TokenKind
	action     Transition
	target     StateID
	retState   StateID
	useSwapRet bool
	multiline  bool
	raw        bool
	escapes    bool
	nested     bool
	todo       bool
	fn         StepFunc
}

// Literal matches an exact non-empty literal string and emits kind (if != Plain).
func Literal(lit string, kind TokenKind, action Transition, target StateID) StateRule {
	return StateRule{
		kind:       rkLiteral,
		firstBytes: lit[:1],
		lit:        lit,
		tokenKind:  kind,
		action:     action,
		target:     target,
	}
}

// LiteralSwapPush matches lit, emits kind, replaces the current top-of-stack state with
// returnState, and pushes target on top.
func LiteralSwapPush(lit string, kind TokenKind, returnState, target StateID) StateRule {
	return StateRule{
		kind:       rkLiteral,
		firstBytes: lit[:1],
		lit:        lit,
		tokenKind:  kind,
		action:     SwapPush,
		target:     target,
		retState:   returnState,
		useSwapRet: true,
	}
}

// LineComment matches a line comment starting with prefix up to '\n' (excluding '\n').
func LineComment(prefix string, todo bool) StateRule {
	return StateRule{
		kind:       rkLineComment,
		firstBytes: prefix[:1],
		lit:        prefix,
		todo:       todo,
	}
}

// BlockComment matches a delimited comment from open to close.
func BlockComment(open, close string, nested, todo bool) StateRule {
	return StateRule{
		kind:       rkBlockComment,
		firstBytes: open[:1],
		lit:        open,
		close:      close,
		nested:     nested,
		todo:       todo,
	}
}

// QuotedString matches a quoted string delimited by quote.
func QuotedString(quote byte, multiline, raw, escapes bool) StateRule {
	q := string(quote)
	return StateRule{
		kind:       rkQuoted,
		firstBytes: q,
		lit:        q,
		multiline:  multiline,
		raw:        raw,
		escapes:    escapes,
	}
}

// WithTransition returns a copy of r with a custom state transition on match.
func (r StateRule) WithTransition(action Transition, target StateID) StateRule {
	r.action = action
	r.target = target
	return r
}

// TripleQuotedString matches a triple-delimited string (e.g. """...""" or ”'...”').
func TripleQuotedString(quote byte, raw, escapes bool) StateRule {
	d := string([]byte{quote, quote, quote})
	return StateRule{
		kind:       rkTripleQuoted,
		firstBytes: d[:1],
		lit:        d,
		raw:        raw,
		escapes:    escapes,
	}
}

// EscapeRule matches a backslash escape sequence at '\\' and emits kind.
func EscapeRule(kind TokenKind) StateRule {
	return StateRule{
		kind:       rkEscape,
		firstBytes: "\\",
		tokenKind:  kind,
	}
}

// PrefixIdent matches a prefixed identifier starting with prefix followed by an identifier start byte.
// Extra continuation bytes beyond standard ASCII/UTF-8 identifiers can be supplied in extraCont.
func PrefixIdent(prefix byte, extraCont string, kind TokenKind) StateRule {
	return StateRule{
		kind:       rkPrefixIdent,
		firstBytes: string(prefix),
		close:      extraCont,
		tokenKind:  kind,
	}
}

// CustomRule invokes fn whenever the current byte is in firstBytes.
func CustomRule(firstBytes string, fn StepFunc) StateRule {
	return StateRule{
		kind:       rkCustom,
		firstBytes: firstBytes,
		fn:         fn,
	}
}

// LineStartRule invokes fn whenever lineStart is true and the current byte is in firstBytes.
func LineStartRule(firstBytes string, fn StepFunc) StateRule {
	return StateRule{
		kind:       rkLineStart,
		firstBytes: firstBytes,
		fn:         fn,
	}
}

// State defines a single state of a byte-dispatched state machine.
type State struct {
	Default         TokenKind
	PopOnMiss       bool
	Whitespace      bool
	Numbers         bool
	LeadingDotNum   bool
	NumAction       Transition
	NumTarget       StateID
	Punct           bool
	PunctAction     Transition
	PunctTarget     StateID
	Operators       bool
	OperAction      Transition
	OperTarget      StateID
	IdentEnabled    bool
	Words           *WordTable
	ExtraIdentBytes string
	IdentCalls      bool
	IdentUpperTypes bool
	IdentAction     Transition
	IdentTarget     StateID
	IdentHook       IdentFunc
	Rules           []StateRule
}

const (
	opSkip uint8 = iota
	opSpace
	opIdent
	opNumber
	opPunct
	opOper

	opRuleBase uint8 = 16
)

const stateStackCap = 32

type ruleBucket struct {
	fallbackOp uint8
	rules      []compiledRule
}

type compiledRule struct {
	rule      StateRule
	extraCont [256]bool
	hasExtra  bool
	firstLitB byte
	litLen    int
	closeLen  int
}

type compiledState struct {
	id              StateID
	defaultKind     TokenKind
	popOnMiss       bool
	identCont       [256]bool
	words           *WordTable
	identCalls      bool
	identUpperTypes bool
	identAction     Transition
	identTarget     StateID
	identHook       IdentFunc
	numAction       Transition
	numTarget       StateID
	punctAction     Transition
	punctTarget     StateID
	operAction      Transition
	operTarget      StateID
	dispatch        [256]uint8
	buckets         []ruleBucket
}

type compiledMachine struct {
	states []compiledState
}

// NewStateGrammar compiles a byte-dispatched state machine into an immutable,
// goroutine-safe, zero-allocation *Grammar. State 0 is the entry state.
func NewStateGrammar(name string, states []State, aliases ...string) *Grammar {
	m := compileMachine(states)
	return NewGrammar(name, m.scan, aliases...)
}

func compileMachine(states []State) *compiledMachine {
	if len(states) == 0 {
		states = []State{{}}
	}
	m := &compiledMachine{
		states: make([]compiledState, len(states)),
	}
	for i := range states {
		m.states[i] = compileState(StateID(i), states[i])
	}
	return m
}

func compileState(id StateID, s State) compiledState {
	cs := compiledState{
		id:              id,
		defaultKind:     s.Default,
		popOnMiss:       s.PopOnMiss,
		words:           s.Words,
		identCalls:      s.IdentCalls,
		identUpperTypes: s.IdentUpperTypes,
		identAction:     s.IdentAction,
		identTarget:     s.IdentTarget,
		identHook:       s.IdentHook,
		numAction:       s.NumAction,
		numTarget:       s.NumTarget,
		punctAction:     s.PunctAction,
		punctTarget:     s.PunctTarget,
		operAction:      s.OperAction,
		operTarget:      s.OperTarget,
	}

	if s.IdentEnabled {
		for b := 0; b < 256; b++ {
			ch := byte(b)
			if isIdentStart(ch) {
				cs.identCont[b] = true
				cs.dispatch[b] = opIdent
			} else if isIdentCont(ch) {
				cs.identCont[b] = true
			}
		}
		for i := 0; i < len(s.ExtraIdentBytes); i++ {
			ch := s.ExtraIdentBytes[i]
			cs.identCont[ch] = true
			if ch == '$' {
				cs.dispatch[ch] = opIdent
			}
		}
	}

	if s.Numbers {
		for ch := byte('0'); ch <= '9'; ch++ {
			cs.dispatch[ch] = opNumber
		}
	}

	if s.Punct {
		for _, ch := range []byte{'{', '}', '(', ')', '[', ']', '.', ',', ';', ':'} {
			cs.dispatch[ch] = opPunct
		}
	}

	if s.Operators {
		for _, ch := range []byte{'+', '-', '*', '/', '%', '&', '|', '^', '~', '!', '=', '<', '>', '?'} {
			cs.dispatch[ch] = opOper
		}
	}

	if s.Whitespace {
		for _, ch := range []byte{' ', '\t', '\n', '\r'} {
			cs.dispatch[ch] = opSpace
		}
	}

	attachRule := func(r StateRule) {
		cr := compiledRule{
			rule:     r,
			litLen:   len(r.lit),
			closeLen: len(r.close),
		}
		if len(r.lit) > 0 {
			cr.firstLitB = r.lit[0]
		}
		if r.kind == rkPrefixIdent && r.close != "" {
			cr.hasExtra = true
			for i := 0; i < len(r.close); i++ {
				cr.extraCont[r.close[i]] = true
			}
		}
		for i := 0; i < len(r.firstBytes); i++ {
			b := r.firstBytes[i]
			code := cs.dispatch[b]
			if code < opRuleBase {
				idx := len(cs.buckets)
				if int(opRuleBase)+idx > 255 {
					continue
				}
				cs.buckets = append(cs.buckets, ruleBucket{fallbackOp: code})
				code = opRuleBase + uint8(idx)
				cs.dispatch[b] = code
			}
			bIdx := int(code - opRuleBase)
			cs.buckets[bIdx].rules = append(cs.buckets[bIdx].rules, cr)
		}
	}

	if s.LeadingDotNum {
		attachRule(StateRule{kind: rkLeadingDotNum, firstBytes: "."})
	}
	for _, r := range s.Rules {
		attachRule(r)
	}

	return cs
}

func (m *compiledMachine) scan(src string, e *Emitter) {
	n := len(src)
	if n == 0 || len(m.states) == 0 {
		return
	}

	var stack [stateStackCap]StateID
	sp := 0
	st := &m.states[0]
	i := 0
	lineStart := true
	checkStop := e.s.fnSeq != nil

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
				m.applyTransition(&stack, &sp, &st, act, tgt, ret, cr.rule.useSwapRet)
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
			if st.defaultKind != Plain {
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
				m.applyTransition(&stack, &sp, &st, act, tgt, st.id, false)
				continue
			}
			w := src[start:i]
			var kind TokenKind
			if st.words != nil {
				kind = st.words.Lookup(w)
			}
			if kind == Plain && st.identCalls && HasCallParen(src, i) {
				kind = Func
			}
			if kind == Plain && st.identUpperTypes && w[0] >= 'A' && w[0] <= 'Z' {
				kind = ClassifyUpper(w)
			}
			if kind != Plain {
				e.Emit(start, i, kind)
			}
			lineStart = false
			m.applyTransition(&stack, &sp, &st, st.identAction, st.identTarget, st.id, false)

		case opNumber:
			end := ScanNumber(src, i)
			e.Emit(i, end, Number)
			i = end
			lineStart = false
			m.applyTransition(&stack, &sp, &st, st.numAction, st.numTarget, st.id, false)

		case opPunct:
			start := i
			i++
			for i < n && st.dispatch[src[i]] == opPunct {
				i++
			}
			e.Emit(start, i, Punctuation)
			lineStart = false
			m.applyTransition(&stack, &sp, &st, st.punctAction, st.punctTarget, st.id, false)

		case opOper:
			start := i
			i++
			for i < n && st.dispatch[src[i]] == opOper {
				i++
			}
			e.Emit(start, i, Operator)
			lineStart = false
			m.applyTransition(&stack, &sp, &st, st.operAction, st.operTarget, st.id, false)
		}

		if i <= prev {
			i = prev + 1
		}
	}
}

func (m *compiledMachine) applyTransition(
	stack *[stateStackCap]StateID,
	sp *int,
	st **compiledState,
	action Transition,
	target StateID,
	retState StateID,
	useExplicitRet bool,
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
		if useExplicitRet && int(retState) < len(m.states) {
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

func execRule(cr *compiledRule, src string, pos int, lineStart bool, e *Emitter) (int, Transition, StateID, StateID, bool) {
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
			EmitCommentWithTodo(src, pos, end, e)
		} else {
			e.Emit(pos, end, Comment)
		}
		return end, Stay, 0, 0, true

	case rkBlockComment:
		if len(src)-pos < cr.litLen || src[pos:pos+cr.litLen] != r.lit {
			return pos, Stay, 0, 0, false
		}
		cur := Cursor{Src: src, Pos: pos + cr.litLen}
		if r.nested {
			cur.ScanNestedComment(r.lit, r.close)
		} else {
			cur.ScanUntil(r.close)
		}
		if r.todo {
			EmitCommentWithTodo(src, pos, cur.Pos, e)
		} else {
			e.Emit(pos, cur.Pos, Comment)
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
		escEnd := ScanEscape(src, pos)
		e.Emit(pos, escEnd, r.tokenKind)
		return escEnd, Stay, 0, 0, true

	case rkPrefixIdent:
		n := len(src)
		if pos+1 >= n || !isIdentStart(src[pos+1]) {
			return pos, Stay, 0, 0, false
		}
		end := pos + 2
		if cr.hasExtra {
			for end < n && (isIdentCont(src[end]) || cr.extraCont[src[end]]) {
				end++
			}
		} else {
			for end < n && isIdentCont(src[end]) {
				end++
			}
		}
		e.Emit(pos, end, r.tokenKind)
		return end, r.action, r.target, r.retState, true

	case rkLeadingDotNum:
		if pos+1 >= len(src) || !isDigit(src[pos+1]) {
			return pos, Stay, 0, 0, false
		}
		end := ScanNumber(src, pos)
		e.Emit(pos, end, Number)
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

func scanStringDelim(src string, start, bodyPos int, closeDelim string, multiline, raw, escapes bool, e *Emitter) int {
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
				e.Emit(start, end, String)
				return end
			}
		} else if idx := strings.Index(src[bodyPos:], closeDelim); idx >= 0 {
			end := bodyPos + idx + len(closeDelim)
			e.Emit(start, end, String)
			return end
		}
		end := n
		if !multiline {
			if nl := strings.IndexByte(src[bodyPos:], '\n'); nl >= 0 {
				end = bodyPos + nl
			}
		}
		e.Emit(start, end, String)
		return end
	}

	i := bodyPos
	segStart := start
	for i < n {
		ch := src[i]
		if ch == '\n' && !multiline {
			e.Emit(segStart, i, String)
			return i
		}
		if len(closeDelim) == 1 {
			if ch == closeDelim[0] {
				i++
				e.Emit(segStart, i, String)
				return i
			}
		} else if len(src)-i >= len(closeDelim) && src[i:i+len(closeDelim)] == closeDelim {
			i += len(closeDelim)
			e.Emit(segStart, i, String)
			return i
		}
		if ch == '\\' {
			escEnd := ScanEscape(src, i)
			if escapes {
				if i > segStart {
					e.Emit(segStart, i, String)
				}
				e.Emit(i, escEnd, Escape)
				segStart = escEnd
			}
			i = escEnd
			continue
		}
		i++
	}
	e.Emit(segStart, n, String)
	return n
}
