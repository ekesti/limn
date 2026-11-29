package machine

import (
	"github.com/ekesti/limn"
	"github.com/ekesti/limn/cursor"
)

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
type StepFunc func(src string, pos int, lineStart bool, e *limn.Emitter) StepResult

// IdentFunc handles identifier classification and emission for src[start:end].
// It returns the consumed end offset (typically end, or larger if trailing characters
// were consumed) and the state transition to apply.
type IdentFunc func(src string, start, end int, words *limn.WordTable, e *limn.Emitter) (newEnd int, action Transition, target StateID)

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
	tokenKind  limn.TokenKind
	action     Transition
	target     StateID
	retState   StateID
	multiline  bool
	raw        bool
	escapes    bool
	nested     bool
	todo       bool
	fn         StepFunc
}

// Literal matches an exact non-empty literal string and emits kind (if != Plain).
func Literal(lit string, kind limn.TokenKind, action Transition, target StateID) StateRule {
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
func LiteralSwapPush(lit string, kind limn.TokenKind, returnState, target StateID) StateRule {
	return StateRule{
		kind:       rkLiteral,
		firstBytes: lit[:1],
		lit:        lit,
		tokenKind:  kind,
		action:     SwapPush,
		target:     target,
		retState:   returnState,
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
func EscapeRule(kind limn.TokenKind) StateRule {
	return StateRule{
		kind:       rkEscape,
		firstBytes: "\\",
		tokenKind:  kind,
	}
}

// PrefixIdent matches a prefixed identifier starting with prefix followed by an identifier start byte.
// Extra continuation bytes beyond standard ASCII/UTF-8 identifiers can be supplied in extraCont.
func PrefixIdent(prefix byte, extraCont string, kind limn.TokenKind) StateRule {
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
	Default         limn.TokenKind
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
	Words           *limn.WordTable
	ExtraIdentBytes string
	IdentCalls      bool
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
	id          StateID
	defaultKind limn.TokenKind
	popOnMiss   bool
	identCont   [256]bool
	words       *limn.WordTable
	identCalls  bool
	identAction Transition
	identTarget StateID
	identHook   IdentFunc
	numAction   Transition
	numTarget   StateID
	punctAction Transition
	punctTarget StateID
	operAction  Transition
	operTarget  StateID
	dispatch    [256]uint8
	buckets     []ruleBucket
}

type compiledMachine struct {
	states []compiledState
}

func compileState(id StateID, s State) compiledState {
	cs := compiledState{
		id:          id,
		defaultKind: s.Default,
		popOnMiss:   s.PopOnMiss,
		words:       s.Words,
		identCalls:  s.IdentCalls,
		identAction: s.IdentAction,
		identTarget: s.IdentTarget,
		identHook:   s.IdentHook,
		numAction:   s.NumAction,
		numTarget:   s.NumTarget,
		punctAction: s.PunctAction,
		punctTarget: s.PunctTarget,
		operAction:  s.OperAction,
		operTarget:  s.OperTarget,
	}

	if s.IdentEnabled {
		for b := 0; b < 256; b++ {
			ch := byte(b)
			if cursor.IsIdentStart(ch) {
				cs.identCont[b] = true
				cs.dispatch[b] = opIdent
			} else if cursor.IsIdentCont(ch) {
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

// NewStateGrammar compiles a byte-dispatched state machine into an immutable,
// goroutine-safe, zero-allocation *limn.Grammar. State 0 is the entry state.
func NewStateGrammar(name string, states []State, aliases ...string) *limn.Grammar {
	m := compileMachine(states)
	return limn.NewGrammar(name, m.scan, aliases...)
}
