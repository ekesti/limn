package limn

import (
	"regexp"
	"strings"
)

// Matcher locates the next match in src starting at or after pos.
// Implementations must be stateless and safe for concurrent use.
type Matcher interface {
	Find(src string, pos int) (start, end int, ok bool)
}

// MatcherFunc adapts a function into a Matcher.
type MatcherFunc func(src string, pos int) (start, end int, ok bool)

// Find implements Matcher.
func (f MatcherFunc) Find(src string, pos int) (start, end int, ok bool) {
	return f(src, pos)
}

// Rule defines a single pattern rule in a RuleSet grammar.
type Rule struct {
	Match      Matcher
	Kind       TokenKind
	Sub        string
	SubGrammar *Grammar
	SubFunc    func(match string) *Grammar
}

// Regex compiles an RE2 regular expression as a stateless Matcher.
func Regex(pattern string) Matcher {
	re := regexp.MustCompile(pattern)
	return regexMatcher{re: re, group: 0}
}

// RegexGroup compiles an RE2 regular expression and returns the span of capture
// group (useful for emulating positive lookahead/lookbehind in RE2).
func RegexGroup(pattern string, group int) Matcher {
	re := regexp.MustCompile(pattern)
	return regexMatcher{re: re, group: group}
}

type regexMatcher struct {
	re    *regexp.Regexp
	group int
}

func (m regexMatcher) Find(src string, pos int) (int, int, bool) {
	if pos >= len(src) {
		return 0, 0, false
	}
	loc := m.re.FindStringSubmatchIndex(src[pos:])
	if loc == nil {
		return 0, 0, false
	}
	gi := m.group * 2
	if gi+1 >= len(loc) || loc[gi] < 0 || loc[gi+1] < 0 {
		return 0, 0, false
	}
	return pos + loc[gi], pos + loc[gi+1], true
}

// NotAfter wraps m so matches preceded immediately by prev are skipped.
func NotAfter(prev byte, m Matcher) Matcher {
	return MatcherFunc(func(src string, pos int) (int, int, bool) {
		cur := pos
		for cur < len(src) {
			start, end, ok := m.Find(src, cur)
			if !ok {
				return 0, 0, false
			}
			if start > 0 && src[start-1] == prev {
				if end > start {
					cur = start + 1
				} else {
					cur++
				}
				continue
			}
			return start, end, true
		}
		return 0, 0, false
	})
}

// NotBefore wraps m so matches followed immediately by next are skipped.
func NotBefore(next byte, m Matcher) Matcher {
	return MatcherFunc(func(src string, pos int) (int, int, bool) {
		cur := pos
		for cur < len(src) {
			start, end, ok := m.Find(src, cur)
			if !ok {
				return 0, 0, false
			}
			if end < len(src) && src[end] == next {
				if end > start {
					cur = start + 1
				} else {
					cur++
				}
				continue
			}
			return start, end, true
		}
		return 0, 0, false
	})
}

// Delimited matches spans from open to close (or EOF if allowEOF is true).
func Delimited(open, close string, allowEOF bool) Matcher {
	return MatcherFunc(func(src string, pos int) (int, int, bool) {
		if pos >= len(src) || open == "" {
			return 0, 0, false
		}
		idx := strings.Index(src[pos:], open)
		if idx < 0 {
			return 0, 0, false
		}
		start := pos + idx
		afterOpen := start + len(open)
		if close == "" {
			return start, len(src), true
		}
		cidx := strings.Index(src[afterOpen:], close)
		if cidx >= 0 {
			return start, afterOpen + cidx + len(close), true
		}
		if allowEOF {
			return start, len(src), true
		}
		return 0, 0, false
	})
}

// NestedDelimited matches possibly-nested open..close spans.
func NestedDelimited(open, close string, allowEOF bool) Matcher {
	return MatcherFunc(func(src string, pos int) (int, int, bool) {
		if pos >= len(src) || open == "" || close == "" {
			return 0, 0, false
		}
		idx := strings.Index(src[pos:], open)
		if idx < 0 {
			return 0, 0, false
		}
		start := pos + idx
		cur := Cursor{Src: src, Pos: start + len(open)}
		depth := 1
		for cur.Pos < len(src) && depth > 0 {
			if cur.HasPrefix(open) {
				depth++
				cur.Pos += len(open)
				continue
			}
			if cur.HasPrefix(close) {
				depth--
				cur.Pos += len(close)
				continue
			}
			cur.Pos++
		}
		if depth == 0 || allowEOF {
			return start, cur.Pos, true
		}
		return 0, 0, false
	})
}

// Quoted matches a quoted string starting with quote.
func Quoted(quote byte, multiline, raw bool) Matcher {
	return MatcherFunc(func(src string, pos int) (int, int, bool) {
		if pos >= len(src) {
			return 0, 0, false
		}
		idx := strings.IndexByte(src[pos:], quote)
		if idx < 0 {
			return 0, 0, false
		}
		start := pos + idx
		cur := Cursor{Src: src, Pos: start}
		cur.ScanQuoted(quote, multiline, raw)
		return start, cur.Pos, true
	})
}

// NewRuleGrammar builds a Grammar evaluated with cached earliest-match scanning over rules.
func NewRuleGrammar(name string, rules []Rule, aliases ...string) *Grammar {
	copied := append([]Rule(nil), rules...)
	return NewGrammar(name, func(src string, e *Emitter) {
		scanRuleSet(src, copied, e)
	}, aliases...)
}

type ruleCache struct {
	rule  Rule
	start int
	end   int
	has   bool
	dead  bool
}

func scanRuleSet(src string, rules []Rule, e *Emitter) {
	if len(rules) == 0 || len(src) == 0 {
		return
	}
	var stackBuf [16]ruleCache
	active := stackBuf[:0]
	if len(rules) > len(stackBuf) {
		active = make([]ruleCache, 0, len(rules))
	}
	for _, r := range rules {
		if r.Match != nil {
			active = append(active, ruleCache{rule: r})
		}
	}

	pos := 0
	n := len(src)
	for pos < n && !e.Stopped() {
		bestIdx := -1
		bestStart := n + 1
		bestEnd := 0

		for idx := 0; idx < len(active); idx++ {
			rc := &active[idx]
			if rc.dead {
				continue
			}
			if !rc.has || rc.start < pos {
				s, end, ok := rc.rule.Match.Find(src, pos)
				if !ok {
					rc.dead = true
					continue
				}
				rc.start = s
				rc.end = end
				rc.has = true
			}
			if rc.end <= rc.start {
				continue
			}
			if rc.start < bestStart {
				bestStart = rc.start
				bestEnd = rc.end
				bestIdx = idx
				if bestStart == pos {
					break
				}
			}
		}

		if bestIdx < 0 {
			break
		}

		chosen := active[bestIdx].rule
		switch {
		case chosen.SubFunc != nil:
			subG := chosen.SubFunc(src[bestStart:bestEnd])
			e.EmbedGrammar(src, bestStart, bestEnd, subG, chosen.Kind)
		case chosen.SubGrammar != nil:
			e.EmbedGrammar(src, bestStart, bestEnd, chosen.SubGrammar, chosen.Kind)
		case chosen.Sub != "":
			e.Embed(src, bestStart, bestEnd, chosen.Sub, chosen.Kind)
		default:
			e.Emit(bestStart, bestEnd, chosen.Kind)
		}

		if bestEnd <= pos {
			pos++
		} else {
			pos = bestEnd
		}
	}
}
