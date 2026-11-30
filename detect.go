package limn

import "strings"

func isIdentStart(c byte) bool {
	return (c >= 'a' && c <= 'z') || (c >= 'A' && c <= 'Z') || c == '_' || c >= 0x80
}

func isIdentCont(c byte) bool {
	return (c >= 'a' && c <= 'z') || (c >= 'A' && c <= 'Z') || (c >= '0' && c <= '9') || c == '_' || c >= 0x80
}

func hasPrefixFold(s, prefix string) bool {
	if len(s) < len(prefix) {
		return false
	}
	for i := 0; i < len(prefix); i++ {
		a := s[i]
		b := prefix[i]
		if a >= 'A' && a <= 'Z' {
			a += 'a' - 'A'
		}
		if b >= 'A' && b <= 'Z' {
			b += 'a' - 'A'
		}
		if a != b {
			return false
		}
	}
	return true
}

func containsAnyStr(s string, needles []string) bool {
	for _, needle := range needles {
		if strings.Contains(s, needle) {
			return true
		}
	}
	return false
}

func isSimpleKey(s string) bool {
	if s == "" {
		return false
	}
	for i := 0; i < len(s); i++ {
		ch := s[i]
		if isIdentCont(ch) || ch == '-' || ch == '.' {
			continue
		}
		return false
	}
	return true
}

func addDetectHits(scores *[detectLangCount]int, hits []detectHit) {
	for _, h := range hits {
		scores[h.lang] += int(h.pts)
	}
}

func evalDetectLine(scores *[detectLangCount]int, line string) {
	for i := range detectLineRules {
		r := &detectLineRules[i]
		switch r.kind {
		case detectLineWrap:
			if len(line) > 2 && line[0] == r.a[0] {
				tl := strings.TrimSpace(line)
				if len(tl) > 2 && tl[len(tl)-1] == r.b[0] && (r.forbid == "" || !strings.ContainsAny(tl, r.forbid)) {
					addDetectHits(scores, r.hits)
				}
			}
		case detectLineKeySep:
			if pos := strings.IndexByte(line, r.a[0]); pos > 0 {
				key := line[:pos]
				if r.flags&detectLRTrimKey != 0 {
					key = strings.TrimSpace(key)
				}
				if isSimpleKey(key) && (r.flags&detectLRSpaceOrEol == 0 || pos+1 == len(line) || line[pos+1] == ' ') {
					if r.b != "" && strings.ContainsAny(line, r.b) {
						addDetectHits(scores, r.altHits)
					} else {
						addDetectHits(scores, r.hits)
					}
				}
			}
		case detectLineContains:
			if strings.Contains(line, r.a) &&
				(r.b == "" || strings.Contains(line, r.b)) &&
				(r.forbid == "" || !strings.Contains(line, r.forbid)) {
				addDetectHits(scores, r.hits)
			}
		}
	}
}

// Detect guesses the canonical language name for src using O(1) prefix inspection
// and a single-pass table-driven scorer. Returns "plain" if confidence is low.
func Detect(src string) string {
	if len(src) > detectMaxBytes {
		src = src[:detectMaxBytes]
	}
	trimmed := strings.TrimSpace(src)
	if trimmed == "" {
		return "plain"
	}

	if strings.HasPrefix(trimmed, "#!") {
		shebang := trimmed[2:]
		if nl := strings.IndexByte(shebang, '\n'); nl >= 0 {
			shebang = shebang[:nl]
		}
		for _, r := range detectShebangs {
			if strings.Contains(shebang, r.needle) {
				return r.lang
			}
		}
	}
	for i := range detectPrefixes {
		r := &detectPrefixes[i]
		matched := false
		if r.fold {
			matched = hasPrefixFold(trimmed, r.prefix)
		} else {
			matched = strings.HasPrefix(trimmed, r.prefix)
		}
		if !matched {
			continue
		}
		if r.contains != "" && !strings.Contains(trimmed[len(r.prefix):], r.contains) {
			continue
		}
		if len(r.anyOf) > 0 && !containsAnyStr(trimmed, r.anyOf) {
			continue
		}
		return r.lang
	}

	var scores [detectLangCount]int
	first, last := trimmed[0], trimmed[len(trimmed)-1]
	for i := range detectWraps {
		r := &detectWraps[i]
		if first == r.open && last == r.close {
			addDetectHits(&scores, r.hits)
			break
		}
	}

	n := len(src)
	i := 0
	atLineStart := true
	var flags uint32

	for i < n {
		if atLineStart {
			lineStartPos := i
			for i < n && (src[i] == ' ' || src[i] == '\t') {
				i++
			}
			if i >= n {
				break
			}
			atLineStart = false
			rest := src[i:]
			line := rest
			if nl := strings.IndexByte(rest, '\n'); nl >= 0 {
				line = rest[:nl]
			}
			c0 := src[i]
			if c0 < 128 {
				for k := detectLinePrefixIdx[c0]; k < detectLinePrefixIdx[c0+1]; k++ {
					r := &detectLinePrefixes[k]
					if r.flags&detectLPAtCol0 != 0 && i != lineStartPos {
						continue
					}
					if !strings.HasPrefix(rest, r.prefix) {
						continue
					}
					if r.flags&detectLPNotRepeat != 0 && (len(rest) <= len(r.prefix) || rest[len(r.prefix)] == c0) {
						continue
					}
					addDetectHits(&scores, r.hits)
					break
				}
			}
			evalDetectLine(&scores, line)
		}

		ch := src[i]
		if ch == '\n' {
			atLineStart = true
			i++
			continue
		}

		if isIdentStart(ch) {
			start := i
			i++
			for i < n && isIdentCont(src[i]) {
				i++
			}
			if ch < 128 {
				w := src[start:i]
				for k := detectWordIdx[ch]; k < detectWordIdx[ch+1]; k++ {
					r := &detectWords[k]
					if len(r.word) == len(w) && r.word == w {
						if r.after != "" && !strings.HasPrefix(src[i:], r.after) {
							continue
						}
						if r.before != "" && (start < len(r.before) || src[start-len(r.before):start] != r.before) {
							continue
						}
						addDetectHits(&scores, r.hits)
						break
					}
				}
			}
			continue
		}

		step := 1
		if ch < 128 {
			for k := detectSymbolIdx[ch]; k < detectSymbolIdx[ch+1]; k++ {
				r := &detectSymbols[k]
				if strings.HasPrefix(src[i:], r.token) {
					flags |= r.flag
					addDetectHits(&scores, r.hits)
					step = int(r.advance)
					break
				}
			}
		}
		i += step
	}

	if flags != 0 {
		for i := range detectBoosts {
			r := &detectBoosts[i]
			if flags&r.reqFlag == 0 {
				continue
			}
			s := scores[r.src]
			rv := scores[r.rival]
			if s > 0 && (s > rv || (r.winTie && s == rv)) {
				scores[r.dst] += s + int(r.bonus)
			}
		}
	}

	bestIdx := -1
	bestScore := detectMinScore
	for idx, s := range scores {
		if s > bestScore {
			bestScore = s
			bestIdx = idx
		}
	}
	if bestIdx < 0 {
		return "plain"
	}
	return detectLangNames[bestIdx]
}
