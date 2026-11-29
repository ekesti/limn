package lang

import (
	"github.com/ekesti/limn"
	"github.com/ekesti/limn/cursor"
	"github.com/ekesti/limn/internal/machine"
)

type interpolationKind uint8

const (
	interpNone interpolationKind = iota
	interpDollarBrace
	interpHashBrace
	interpBackslashParen
)

type stringInterpolation struct {
	kind   interpolationKind
	quotes string
}

type prefixIdentSpec struct {
	prefixes  string
	contExtra string
}

type codeConfig struct {
	name                string
	aliases             []string
	keywords            string
	types               string
	constants           string
	typeAfterKeywords   string
	caseInsensitive     bool
	lineComments        []string
	blockComment        [2]string
	nestedBlockComments bool
	quotes              string
	multilineQuotes     string
	rawQuotes           string
	tripleQuotes        bool
	stringEscapes       bool
	interpolation       stringInterpolation
	typeAfterArrow      bool
	bangMacros          bool
	identStartExtra     string
	identContExtra      string
	prefixIdent         prefixIdentSpec
}

func isIdentStartByte(c byte) bool {
	return (c >= 'a' && c <= 'z') || (c >= 'A' && c <= 'Z') || c == '_' || c >= 0x80
}

func isIdentByte(c byte) bool {
	return isIdentStartByte(c) || (c >= '0' && c <= '9')
}

func isDigit(c byte) bool {
	return c >= '0' && c <= '9'
}

func buildWordTable(keywords, types, constants string, caseInsensitive bool) limn.WordTable {
	groups := make([]limn.WordGroup, 0, 3)
	if keywords != "" {
		groups = append(groups, limn.WordGroup{Kind: limn.Keyword, Words: keywords})
	}
	if types != "" {
		groups = append(groups, limn.WordGroup{Kind: limn.Type, Words: types})
	}
	if constants != "" {
		groups = append(groups, limn.WordGroup{Kind: limn.Constant, Words: constants})
	}
	return limn.NewWordTable(caseInsensitive, groups...)
}

func buildCodeGrammar(cfg codeConfig, customRules ...machine.StateRule) *limn.Grammar {
	words := buildWordTable(cfg.keywords, cfg.types, cfg.constants, cfg.caseInsensitive)
	extraIdent := cfg.identStartExtra + cfg.identContExtra

	const (
		stRoot     machine.StateID = 0
		stAfterDot machine.StateID = 1
	)

	var isMulti, isRaw, isInterp [256]bool
	for i := 0; i < len(cfg.multilineQuotes); i++ {
		isMulti[cfg.multilineQuotes[i]] = true
	}
	for i := 0; i < len(cfg.rawQuotes); i++ {
		isRaw[cfg.rawQuotes[i]] = true
	}
	if cfg.interpolation.kind != interpNone {
		for i := 0; i < len(cfg.interpolation.quotes); i++ {
			q := cfg.interpolation.quotes[i]
			if !isRaw[q] {
				isInterp[q] = true
			}
		}
	}

	var states []machine.State
	// Placeholder for stRoot (0) and stAfterDot (1); appended below once interp states are allocated.
	states = append(states, machine.State{}, machine.State{})

	var interpExprState, interpNestedState machine.StateID
	hasInterp := false
	type interpTarget struct {
		quote       byte
		triple      bool
		strStateID  machine.StateID
		closeDelim  string
		isMultiline bool
	}
	var interpTargets []interpTarget

	for i := 0; i < len(cfg.quotes); i++ {
		q := cfg.quotes[i]
		if !isInterp[q] {
			continue
		}
		if !hasInterp {
			hasInterp = true
			interpExprState = machine.StateID(len(states))
			states = append(states, machine.State{})
			interpNestedState = machine.StateID(len(states))
			states = append(states, machine.State{})
		}
		if cfg.tripleQuotes {
			sid := machine.StateID(len(states))
			states = append(states, machine.State{})
			interpTargets = append(interpTargets, interpTarget{
				quote:       q,
				triple:      true,
				strStateID:  sid,
				closeDelim:  string([]byte{q, q, q}),
				isMultiline: true,
			})
		}
		sid := machine.StateID(len(states))
		states = append(states, machine.State{})
		interpTargets = append(interpTargets, interpTarget{
			quote:       q,
			triple:      false,
			strStateID:  sid,
			closeDelim:  string(q),
			isMultiline: isMulti[q],
		})
	}

	hasTypeAfterKeywords := cfg.typeAfterKeywords != ""
	var typeAfterWords limn.WordTable
	if hasTypeAfterKeywords {
		typeAfterWords = limn.NewWordTable(cfg.caseInsensitive, limn.WordGroup{
			Kind:  limn.Keyword,
			Words: cfg.typeAfterKeywords,
		})
	}

	hasTypeExpect := hasTypeAfterKeywords || cfg.typeAfterArrow
	var stTypeExpect machine.StateID
	if hasTypeExpect {
		stTypeExpect = machine.StateID(len(states))
		states = append(states, machine.State{})
	}

	buildBaseRules := func(extraLeading []machine.StateRule) []machine.StateRule {
		var rules []machine.StateRule
		rules = append(rules, extraLeading...)
		rules = append(rules, customRules...)
		for i := 0; i < len(cfg.prefixIdent.prefixes); i++ {
			rules = append(rules, machine.PrefixIdent(cfg.prefixIdent.prefixes[i], cfg.prefixIdent.contExtra, limn.Variable))
		}

		for _, lc := range cfg.lineComments {
			rules = append(rules, machine.LineComment(lc, true))
		}
		if cfg.blockComment[0] != "" {
			rules = append(rules, machine.BlockComment(cfg.blockComment[0], cfg.blockComment[1], cfg.nestedBlockComments, true))
		}

		// Match triple-quoted delimiters before single-char quotes.
		for i := 0; i < len(cfg.quotes); i++ {
			q := cfg.quotes[i]
			if !cfg.tripleQuotes {
				continue
			}
			if isInterp[q] {
				for _, it := range interpTargets {
					if it.quote == q && it.triple {
						rules = append(rules, machine.Literal(it.closeDelim, limn.String, machine.Push, it.strStateID))
					}
				}
			} else {
				rules = append(rules, machine.TripleQuotedString(q, isRaw[q], cfg.stringEscapes))
			}
		}
		for i := 0; i < len(cfg.quotes); i++ {
			q := cfg.quotes[i]
			if isInterp[q] {
				for _, it := range interpTargets {
					if it.quote == q && !it.triple {
						rules = append(rules, machine.Literal(it.closeDelim, limn.String, machine.Push, it.strStateID))
					}
				}
			} else {
				rules = append(rules, machine.QuotedString(q, isMulti[q], isRaw[q], cfg.stringEscapes))
			}
		}

		if cfg.typeAfterArrow {
			rules = append(rules, machine.Literal("->", limn.Operator, machine.Push, stTypeExpect))
		}

		rules = append(rules,
			machine.Literal("...", limn.Punctuation, machine.Stay, 0),
			machine.Literal("..", limn.Punctuation, machine.Stay, 0),
			machine.Literal(".", limn.Punctuation, machine.Push, stAfterDot),
		)
		return rules
	}

	dotIdentHook := func(src string, start, end int, _ *limn.WordTable, e *limn.Emitter) (int, machine.Transition, machine.StateID) {
		if cursor.HasCallParen(src, end) {
			e.Emit(start, end, limn.Func)
		}
		return end, machine.Pop, 0
	}

	var rootIdentHook machine.IdentFunc
	if hasTypeExpect || cfg.bangMacros {
		rootIdentHook = func(src string, start, end int, wt *limn.WordTable, e *limn.Emitter) (int, machine.Transition, machine.StateID) {
			if cfg.bangMacros && end < len(src) && src[end] == '!' && (end+1 >= len(src) || src[end+1] != '=') {
				e.Emit(start, end+1, limn.Func)
				return end + 1, machine.Stay, 0
			}
			w := src[start:end]
			kind := wt.Lookup(w)
			switch kind {
			case limn.Keyword:
				e.Emit(start, end, limn.Keyword)
				if hasTypeAfterKeywords && typeAfterWords.Lookup(w) == limn.Keyword {
					return end, machine.Push, stTypeExpect
				}
			case limn.Type, limn.Constant:
				e.Emit(start, end, kind)
			case limn.Plain:
				if cursor.HasCallParen(src, end) {
					e.Emit(start, end, limn.Func)
				}
			}
			return end, machine.Stay, 0
		}
	}

	states[stRoot] = machine.State{
		Whitespace:      true,
		Numbers:         true,
		LeadingDotNum:   true,
		Punct:           true,
		Operators:       true,
		IdentEnabled:    true,
		Words:           &words,
		ExtraIdentBytes: extraIdent,
		IdentCalls:      true,
		IdentHook:       rootIdentHook,
		Rules:           buildBaseRules(nil),
	}

	states[stAfterDot] = machine.State{
		PopOnMiss:       true,
		Whitespace:      true,
		IdentEnabled:    true,
		ExtraIdentBytes: extraIdent,
		IdentHook:       dotIdentHook,
	}

	if hasInterp {
		var exprBraceRules, nestedBraceRules []machine.StateRule
		if cfg.interpolation.kind == interpBackslashParen {
			exprBraceRules = []machine.StateRule{
				machine.Literal("(", limn.Punctuation, machine.Push, interpNestedState),
				machine.Literal(")", limn.Keyword, machine.Pop, 0),
			}
			nestedBraceRules = []machine.StateRule{
				machine.Literal("(", limn.Punctuation, machine.Push, interpNestedState),
				machine.Literal(")", limn.Punctuation, machine.Pop, 0),
			}
		} else {
			exprBraceRules = []machine.StateRule{
				machine.Literal("{", limn.Punctuation, machine.Push, interpNestedState),
				machine.Literal("}", limn.Keyword, machine.Pop, 0),
			}
			nestedBraceRules = []machine.StateRule{
				machine.Literal("{", limn.Punctuation, machine.Push, interpNestedState),
				machine.Literal("}", limn.Punctuation, machine.Pop, 0),
			}
		}

		states[interpExprState] = machine.State{
			Whitespace:      true,
			Numbers:         true,
			LeadingDotNum:   true,
			Punct:           true,
			Operators:       true,
			IdentEnabled:    true,
			Words:           &words,
			ExtraIdentBytes: extraIdent,
			IdentCalls:      true,
			IdentHook:       rootIdentHook,
			Rules:           buildBaseRules(exprBraceRules),
		}
		states[interpNestedState] = machine.State{
			Whitespace:      true,
			Numbers:         true,
			LeadingDotNum:   true,
			Punct:           true,
			Operators:       true,
			IdentEnabled:    true,
			Words:           &words,
			ExtraIdentBytes: extraIdent,
			IdentCalls:      true,
			IdentHook:       rootIdentHook,
			Rules:           buildBaseRules(nestedBraceRules),
		}

		for _, it := range interpTargets {
			var strRules []machine.StateRule
			strRules = append(strRules, machine.Literal(it.closeDelim, limn.String, machine.Pop, 0))
			if !it.isMultiline {
				strRules = append(strRules, machine.Literal("\n", limn.Plain, machine.Pop, 0))
			}
			switch cfg.interpolation.kind {
			case interpDollarBrace:
				strRules = append(strRules, machine.Literal("${", limn.Keyword, machine.Push, interpExprState))
			case interpHashBrace:
				strRules = append(strRules, machine.Literal("#{", limn.Keyword, machine.Push, interpExprState))
			case interpBackslashParen:
				strRules = append(strRules, machine.Literal("\\(", limn.Keyword, machine.Push, interpExprState))
			}
			if cfg.stringEscapes {
				strRules = append(strRules, machine.EscapeRule(limn.Escape))
			}
			states[it.strStateID] = machine.State{
				Default: limn.String,
				Rules:   strRules,
			}
		}
	}

	if hasTypeExpect {
		states[stTypeExpect] = machine.State{
			PopOnMiss:       true,
			Whitespace:      true,
			IdentEnabled:    true,
			Words:           &words,
			ExtraIdentBytes: extraIdent,
			IdentHook: func(src string, start, end int, wt *limn.WordTable, e *limn.Emitter) (int, machine.Transition, machine.StateID) {
				w := src[start:end]
				switch wt.Lookup(w) {
				case limn.Keyword:
					e.Emit(start, end, limn.Keyword)
				case limn.Constant:
					e.Emit(start, end, limn.Constant)
				default:
					e.Emit(start, end, limn.Type)
				}
				return end, machine.Pop, 0
			},
		}
	}

	return machine.NewStateGrammar(cfg.name, states, cfg.aliases...)
}
