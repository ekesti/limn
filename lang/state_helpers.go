package lang

import "github.com/ekesti/limn"

type interpKind uint8

const (
	interpNone interpKind = iota
	interpDollarBrace
	interpHashBrace
	interpBackslashParen
)

type codeConfig struct {
	lineComments      []string
	blockOpen         string
	blockClose        string
	nestedComments    bool
	todo              bool
	quotes            string
	multiLineQuotes   string
	rawQuotes         string
	tripleQuotes      bool
	escapes           bool
	interp            interpKind
	interpQuotes      string
	keywords          string
	types             string
	constants         string
	typeIntroKeywords string
	arrowReturnType   bool
	macroBang         bool
	extraWords        []limn.WordGroup
	foldCase          bool
	extraIdent        string
	extraRules        []limn.StateRule
}

func buildWordTable(keywords, types, constants string, extra []limn.WordGroup, foldCase bool) limn.WordTable {
	groups := make([]limn.WordGroup, 0, 3+len(extra))
	if keywords != "" {
		groups = append(groups, limn.WordGroup{Kind: limn.Keyword, Words: keywords})
	}
	if types != "" {
		groups = append(groups, limn.WordGroup{Kind: limn.Type, Words: types})
	}
	if constants != "" {
		groups = append(groups, limn.WordGroup{Kind: limn.Constant, Words: constants})
	}
	groups = append(groups, extra...)
	return limn.NewWordTable(foldCase, groups...)
}

func buildCodeGrammar(name string, cfg codeConfig, aliases ...string) *limn.Grammar {
	words := buildWordTable(cfg.keywords, cfg.types, cfg.constants, cfg.extraWords, cfg.foldCase)

	const (
		stRoot     limn.StateID = 0
		stAfterDot limn.StateID = 1
	)

	var isMulti, isRaw, isInterp [256]bool
	for i := 0; i < len(cfg.multiLineQuotes); i++ {
		isMulti[cfg.multiLineQuotes[i]] = true
	}
	for i := 0; i < len(cfg.rawQuotes); i++ {
		isRaw[cfg.rawQuotes[i]] = true
	}
	if cfg.interp != interpNone {
		iq := cfg.interpQuotes
		if iq == "" {
			iq = cfg.quotes
		}
		for i := 0; i < len(iq); i++ {
			if !isRaw[iq[i]] {
				isInterp[iq[i]] = true
			}
		}
	}

	var states []limn.State
	// Placeholder for stRoot (0) and stAfterDot (1); appended below once interp states are allocated.
	states = append(states, limn.State{}, limn.State{})

	var interpExprState, interpNestedState limn.StateID
	hasInterp := false
	type interpTarget struct {
		quote       byte
		triple      bool
		strStateID  limn.StateID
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
			interpExprState = limn.StateID(len(states))
			states = append(states, limn.State{})
			interpNestedState = limn.StateID(len(states))
			states = append(states, limn.State{})
		}
		if cfg.tripleQuotes {
			sid := limn.StateID(len(states))
			states = append(states, limn.State{})
			interpTargets = append(interpTargets, interpTarget{
				quote:       q,
				triple:      true,
				strStateID:  sid,
				closeDelim:  string([]byte{q, q, q}),
				isMultiline: true,
			})
		}
		sid := limn.StateID(len(states))
		states = append(states, limn.State{})
		interpTargets = append(interpTargets, interpTarget{
			quote:       q,
			triple:      false,
			strStateID:  sid,
			closeDelim:  string(q),
			isMultiline: isMulti[q],
		})
	}

	hasTypeIntro := cfg.typeIntroKeywords != ""
	var typeIntroWords limn.WordTable
	if hasTypeIntro {
		typeIntroWords = limn.NewWordTable(cfg.foldCase, limn.WordGroup{
			Kind:  limn.Keyword,
			Words: cfg.typeIntroKeywords,
		})
	}

	hasTypeExpect := hasTypeIntro || cfg.arrowReturnType
	var stTypeExpect limn.StateID
	if hasTypeExpect {
		stTypeExpect = limn.StateID(len(states))
		states = append(states, limn.State{})
	}

	buildBaseRules := func(extraLeading []limn.StateRule) []limn.StateRule {
		var rules []limn.StateRule
		rules = append(rules, extraLeading...)
		rules = append(rules, cfg.extraRules...)

		for _, lc := range cfg.lineComments {
			if lc != "" {
				rules = append(rules, limn.LineComment(lc, cfg.todo))
			}
		}
		if cfg.blockOpen != "" {
			rules = append(rules, limn.BlockComment(cfg.blockOpen, cfg.blockClose, cfg.nestedComments, cfg.todo))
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
						rules = append(rules, limn.Literal(it.closeDelim, limn.String, limn.Push, it.strStateID))
					}
				}
			} else {
				rules = append(rules, limn.TripleQuotedString(q, isRaw[q], cfg.escapes))
			}
		}
		for i := 0; i < len(cfg.quotes); i++ {
			q := cfg.quotes[i]
			if isInterp[q] {
				for _, it := range interpTargets {
					if it.quote == q && !it.triple {
						rules = append(rules, limn.Literal(it.closeDelim, limn.String, limn.Push, it.strStateID))
					}
				}
			} else {
				rules = append(rules, limn.QuotedString(q, isMulti[q], isRaw[q], cfg.escapes))
			}
		}

		if cfg.arrowReturnType {
			rules = append(rules, limn.Literal("->", limn.Operator, limn.Push, stTypeExpect))
		}

		rules = append(rules,
			limn.Literal("...", limn.Punctuation, limn.Stay, 0),
			limn.Literal("..", limn.Punctuation, limn.Stay, 0),
			limn.Literal(".", limn.Punctuation, limn.Push, stAfterDot),
		)
		return rules
	}

	dotIdentHook := func(src string, start, end int, _ *limn.WordTable, e *limn.Emitter) (int, limn.Transition, limn.StateID) {
		if limn.HasCallParen(src, end) {
			e.Emit(start, end, limn.Func)
		}
		return end, limn.Pop, 0
	}

	var rootIdentHook limn.IdentFunc
	if hasTypeExpect || cfg.macroBang {
		rootIdentHook = func(src string, start, end int, wt *limn.WordTable, e *limn.Emitter) (int, limn.Transition, limn.StateID) {
			if cfg.macroBang && end < len(src) && src[end] == '!' && (end+1 >= len(src) || src[end+1] != '=') {
				e.Emit(start, end+1, limn.Func)
				return end + 1, limn.Stay, 0
			}
			w := src[start:end]
			kind := wt.Lookup(w)
			switch kind {
			case limn.Keyword:
				e.Emit(start, end, limn.Keyword)
				if hasTypeIntro && typeIntroWords.Lookup(w) == limn.Keyword {
					return end, limn.Push, stTypeExpect
				}
			case limn.Type, limn.Constant:
				e.Emit(start, end, kind)
			case limn.Plain:
				if limn.HasCallParen(src, end) {
					e.Emit(start, end, limn.Func)
				}
			}
			return end, limn.Stay, 0
		}
	}

	states[stRoot] = limn.State{
		Whitespace:      true,
		Numbers:         true,
		LeadingDotNum:   true,
		Punct:           true,
		Operators:       true,
		IdentEnabled:    true,
		Words:           &words,
		ExtraIdentBytes: cfg.extraIdent,
		IdentCalls:      true,
		IdentHook:       rootIdentHook,
		Rules:           buildBaseRules(nil),
	}

	states[stAfterDot] = limn.State{
		PopOnMiss:       true,
		Whitespace:      true,
		IdentEnabled:    true,
		ExtraIdentBytes: cfg.extraIdent,
		IdentHook:       dotIdentHook,
	}

	if hasInterp {
		var exprBraceRules, nestedBraceRules []limn.StateRule
		if cfg.interp == interpBackslashParen {
			exprBraceRules = []limn.StateRule{
				limn.Literal("(", limn.Punctuation, limn.Push, interpNestedState),
				limn.Literal(")", limn.Keyword, limn.Pop, 0),
			}
			nestedBraceRules = []limn.StateRule{
				limn.Literal("(", limn.Punctuation, limn.Push, interpNestedState),
				limn.Literal(")", limn.Punctuation, limn.Pop, 0),
			}
		} else {
			exprBraceRules = []limn.StateRule{
				limn.Literal("{", limn.Punctuation, limn.Push, interpNestedState),
				limn.Literal("}", limn.Keyword, limn.Pop, 0),
			}
			nestedBraceRules = []limn.StateRule{
				limn.Literal("{", limn.Punctuation, limn.Push, interpNestedState),
				limn.Literal("}", limn.Punctuation, limn.Pop, 0),
			}
		}

		states[interpExprState] = limn.State{
			Whitespace:      true,
			Numbers:         true,
			LeadingDotNum:   true,
			Punct:           true,
			Operators:       true,
			IdentEnabled:    true,
			Words:           &words,
			ExtraIdentBytes: cfg.extraIdent,
			IdentCalls:      true,
			IdentHook:       rootIdentHook,
			Rules:           buildBaseRules(exprBraceRules),
		}
		states[interpNestedState] = limn.State{
			Whitespace:      true,
			Numbers:         true,
			LeadingDotNum:   true,
			Punct:           true,
			Operators:       true,
			IdentEnabled:    true,
			Words:           &words,
			ExtraIdentBytes: cfg.extraIdent,
			IdentCalls:      true,
			IdentHook:       rootIdentHook,
			Rules:           buildBaseRules(nestedBraceRules),
		}

		for _, it := range interpTargets {
			var strRules []limn.StateRule
			strRules = append(strRules, limn.Literal(it.closeDelim, limn.String, limn.Pop, 0))
			if !it.isMultiline {
				strRules = append(strRules, limn.Literal("\n", limn.Plain, limn.Pop, 0))
			}
			switch cfg.interp {
			case interpDollarBrace:
				strRules = append(strRules, limn.Literal("${", limn.Keyword, limn.Push, interpExprState))
			case interpHashBrace:
				strRules = append(strRules, limn.Literal("#{", limn.Keyword, limn.Push, interpExprState))
			case interpBackslashParen:
				strRules = append(strRules, limn.Literal("\\(", limn.Keyword, limn.Push, interpExprState))
			}
			if cfg.escapes {
				strRules = append(strRules, limn.EscapeRule(limn.Escape))
			}
			states[it.strStateID] = limn.State{
				Default: limn.String,
				Rules:   strRules,
			}
		}
	}

	if hasTypeExpect {
		states[stTypeExpect] = limn.State{
			PopOnMiss:       true,
			Whitespace:      true,
			IdentEnabled:    true,
			Words:           &words,
			ExtraIdentBytes: cfg.extraIdent,
			IdentHook: func(src string, start, end int, wt *limn.WordTable, e *limn.Emitter) (int, limn.Transition, limn.StateID) {
				w := src[start:end]
				switch wt.Lookup(w) {
				case limn.Keyword:
					e.Emit(start, end, limn.Keyword)
				case limn.Constant:
					e.Emit(start, end, limn.Constant)
				default:
					e.Emit(start, end, limn.Type)
				}
				return end, limn.Pop, 0
			},
		}
	}

	return limn.NewStateGrammar(name, states, aliases...)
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
