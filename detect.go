package limn

import "strings"

func isASCIIWS(c byte) bool {
	return c == ' ' || c == '\t' || c == '\n' || c == '\r'
}

func isASCIIAlpha(c byte) bool {
	return (c >= 'A' && c <= 'Z') || (c >= 'a' && c <= 'z')
}

func isASCIIDigit(c byte) bool {
	return c >= '0' && c <= '9'
}

func isDetectIdentStart(c byte) bool {
	return isASCIIAlpha(c) || c == '_'
}

func isDetectIdentCont(c byte) bool {
	return isASCIIAlpha(c) || isASCIIDigit(c) || c == '_'
}

func isDetectDelim(c byte) bool {
	return c == '(' || c == ')' || c == '[' || c == ']' || c == '{' || c == '}' || c == ';' || c == ','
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

func checkDetectFastPrefix(b string) string {
	ts := 0
	n := len(b)
	for ts < n && isASCIIWS(b[ts]) {
		ts++
	}
	te := n
	for te > ts && isASCIIWS(b[te-1]) {
		te--
	}
	if ts >= te {
		return "plain"
	}
	s := b[ts:te]
	if len(s) >= 2 && s[0] == '#' && s[1] == '!' {
		line := s
		if nl := strings.IndexByte(s, '\n'); nl >= 0 {
			line = s[:nl]
		}
		for i := range detectShebangs {
			if strings.Contains(line, detectShebangs[i].needle) {
				return detectShebangs[i].lang
			}
		}
	}
	for i := range detectPrefixes {
		r := &detectPrefixes[i]
		if r.fold {
			if hasPrefixFold(s, r.prefix) {
				return r.lang
			}
		} else if strings.HasPrefix(s, r.prefix) {
			return r.lang
		}
	}
	return ""
}

func detectISqrt64(x int64) int64 {
	if x <= 0 {
		return 0
	}
	r := int64(1)
	for r*r <= x {
		r <<= 1
	}
	lo, hi := r>>1, r
	for lo < hi {
		mid := (lo + hi + 1) >> 1
		if mid <= x/mid {
			lo = mid
		} else {
			hi = mid - 1
		}
	}
	return lo
}

const (
	fnv32Offset uint32 = 2166136261
	fnv32Prime  uint32 = 16777619
)

func fnv32Feed(h uint32, s string) uint32 {
	for i := 0; i < len(s); i++ {
		h ^= uint32(s[i])
		h *= fnv32Prime
	}
	return h
}

func lookupDetectHash(h uint32) int {
	lo, hi := 0, detectFeatCount
	for lo < hi {
		mid := int(uint(lo+hi) >> 1)
		v := detectFeatHash[mid]
		if v < h {
			lo = mid + 1
		} else if v > h {
			hi = mid
		} else {
			return mid
		}
	}
	return -1
}

type detectScorer struct {
	scores [detectLangCount]int32
	seen   [(detectFeatCount + 63) / 64]uint64
	hits   int
}

func (s *detectScorer) addHash(h uint32) {
	id := lookupDetectHash(h)
	if id < 0 {
		return
	}
	word := uint(id) >> 6
	bit := uint64(1) << (uint(id) & 63)
	if s.seen[word]&bit != 0 {
		return
	}
	s.seen[word] |= bit
	s.hits++
	off := uint32(detectFeatOff[id]) * 2
	end := uint32(detectFeatOff[id+1]) * 2
	for idx := off; idx < end; idx += 2 {
		s.scores[detectEntries[idx]] += int32(int8(detectEntries[idx+1]))
	}
}

func (s *detectScorer) addKey(k string) {
	s.addHash(fnv32Feed(fnv32Offset, k))
}

func (s *detectScorer) addPrefixed(pfx, val string) {
	s.addHash(fnv32Feed(fnv32Feed(fnv32Offset, pfx), val))
}

func (s *detectScorer) addPrefixedSuffix(pfx, val, suf string) {
	s.addHash(fnv32Feed(fnv32Feed(fnv32Feed(fnv32Offset, pfx), val), suf))
}

func (s *detectScorer) addLW2(w1, w2 string) {
	h := fnv32Feed(fnv32Offset, "LW2:")
	h = fnv32Feed(h, w1)
	h = (h ^ ' ') * fnv32Prime
	s.addHash(fnv32Feed(h, w2))
}

func scoreDetect(b string, s *detectScorer) {
	n := len(b)
	ts := 0
	for ts < n && isASCIIWS(b[ts]) {
		ts++
	}
	te := n
	for te > ts && isASCIIWS(b[te-1]) {
		te--
	}
	if ts >= te {
		return
	}

	firstB, lastB := b[ts], b[te-1]
	if firstB == '{' && lastB == '}' {
		s.addKey("F:wrap_brace")
	} else if firstB == '[' && lastB == ']' {
		s.addKey("F:wrap_bracket")
	} else if firstB == '<' && lastB == '>' {
		s.addKey("F:wrap_angle")
	}
	if ts+4 <= n && b[ts:ts+4] == "---\n" && strings.Contains(b[ts+4:], "\n---") {
		s.addKey("F:frontmatter")
	}

	i := 0
	nonEmptyLines := 0
	semiEOLLines := 0
	colonEOLLines := 0
	braceEOLLines := 0
	tabIndentLines := 0
	keyColonLines := 0
	keyEqLines := 0
	dotKeyEqLines := 0
	digitBOLLines := 0
	col0PMLines := 0
	bracketLines := 0
	quotedColonHits := 0
	braceCount := 0
	braceDepth := 0
	maxBraceDepth := 0
	punctChars := 0
	alphaChars := 0
	nonASCIIBytes := 0
	nonWSChars := 0
	wordCount := 0
	lowerWordCount := 0
	upperWordCount := 0
	camelWordCount := 0
	snakeWordCount := 0
	prosePunctHits := 0
	tsHits := 0
	dottedQuadHits := 0
	upperTags := 0
	closeTags := 0
	atLineStart := true

	for i < n {
		c := b[i]

		if atLineStart {
			lineStartPos := i
			if c == '\t' {
				tabIndentLines++
			}
			for i < n && (b[i] == ' ' || b[i] == '\t') {
				i++
			}
			if i >= n {
				break
			}
			if b[i] == '\n' || b[i] == '\r' {
				i++
				continue
			}
			atLineStart = false
			nonEmptyLines++

			le := n
			if nl := strings.IndexByte(b[i:], '\n'); nl >= 0 {
				le = i + nl
			}
			rle := le
			for rle > i && (b[rle-1] == ' ' || b[rle-1] == '\t' || b[rle-1] == '\r') {
				rle--
			}
			if rle > i {
				switch b[rle-1] {
				case ';':
					semiEOLLines++
				case ':':
					colonEOLLines++
				case '{', '}':
					braceEOLLines++
				}
			}

			c0 := b[i]
			if isASCIIDigit(c0) {
				digitBOLLines++
			} else if isDetectIdentStart(c0) {
				j := i + 1
				for j < le && isDetectIdentCont(b[j]) {
					j++
				}
				if j-i <= 24 {
					lw := b[i:j]
					s.addPrefixed("LW:", lw)
					k := j
					hasDot := false
					for k < le && (b[k] == '-' || b[k] == '.') {
						if b[k] == '.' {
							hasDot = true
						}
						k++
						for k < le && isDetectIdentCont(b[k]) {
							k++
						}
					}
					ks := k
					for ks < le && (b[ks] == ' ' || b[ks] == '\t') {
						ks++
					}
					if ks < le && b[ks] == ':' && (ks+1 == le || b[ks+1] == ' ' || b[ks+1] == '\t' || b[ks+1] == '\r') {
						keyColonLines++
					} else if ks < le && b[ks] == '=' && (ks+1 == le || b[ks+1] != '=') {
						keyEqLines++
						if hasDot {
							dotKeyEqLines++
						}
					}
					if j-i <= 14 {
						k2 := j
						for k2 < le && (b[k2] == ' ' || b[k2] == '\t') {
							k2++
						}
						if k2 > j && k2 < le {
							c2 := b[k2]
							if isDetectIdentStart(c2) {
								k3 := k2 + 1
								for k3 < le && isDetectIdentCont(b[k3]) {
									k3++
								}
								if k3-k2 <= 14 {
									s.addLW2(lw, b[k2:k3])
								}
							} else if c2 == '"' {
								s.addLW2(lw, `"`)
							} else if c2 == '{' {
								s.addLW2(lw, "{")
							}
						}
					}
				}
			} else if c0 >= 33 && c0 < 128 {
				if c0 == '[' && rle-i >= 3 && b[rle-1] == ']' {
					inner := b[i+1 : rle-1]
					if strings.IndexByte(inner, ',') < 0 && strings.IndexByte(inner, '"') < 0 && strings.IndexByte(inner, '{') < 0 {
						bracketLines++
					}
				}
				j := i
				for j < le && j-i < 3 && b[j] >= 33 && b[j] < 128 && !isDetectIdentCont(b[j]) {
					j++
				}
				if j > i {
					if j < rle && (b[j] == ' ' || b[j] == '\t') {
						s.addPrefixedSuffix("LP:", b[i:j], " ")
					} else {
						s.addPrefixed("LP:", b[i:j])
					}
					if i == lineStartPos && j-i == 1 &&
						(c0 == '+' || (c0 == '-' && (j >= rle || b[j] != ' ' || (j+1 < rle && b[j+1] == ' ')))) {
						col0PMLines++
					}
				}
			}
			c = b[i]
		}

		if c == '\n' {
			atLineStart = true
			i++
			continue
		}
		if c == ' ' || c == '\t' || c == '\r' {
			i++
			continue
		}

		nonWSChars++

		if c >= 128 {
			j := i + 1
			for j < n && b[j] >= 128 {
				j++
			}
			run := j - i
			nonASCIIBytes += run
			nonWSChars += run - 1
			i = j
			continue
		}

		if isDetectIdentStart(c) {
			j := i + 1
			hasUpper := c >= 'A' && c <= 'Z'
			hasLower := c >= 'a' && c <= 'z'
			hasUnder := c == '_'
			for j < n && isDetectIdentCont(b[j]) {
				cj := b[j]
				if cj >= 'A' && cj <= 'Z' {
					hasUpper = true
				} else if cj >= 'a' && cj <= 'z' {
					hasLower = true
				} else if cj == '_' {
					hasUnder = true
				}
				j++
			}
			wlen := j - i
			alphaChars += wlen
			nonWSChars += wlen - 1
			wordCount++
			if hasLower && !hasUpper && !hasUnder {
				lowerWordCount++
			}
			if hasUpper && hasLower {
				camelWordCount++
			}
			if hasUpper && !hasLower && wlen >= 2 {
				upperWordCount++
			}
			if hasUnder && wlen >= 3 {
				snakeWordCount++
			}

			if wlen <= 24 {
				w := b[i:j]
				s.addPrefixed("W:", w)
				if i > 0 {
					if b[i-1] == '.' && (i < 2 || b[i-2] != '.') {
						s.addPrefixed("WB:.", w)
					} else if i >= 2 && b[i-1] == ':' && b[i-2] == ':' {
						s.addPrefixed("WB:::", w)
					} else {
						p := i
						for p > 0 && (b[p-1] == ' ' || b[p-1] == '\t' || b[p-1] == '&' || b[p-1] == '*' || b[p-1] == '?') {
							p--
						}
						if p > 0 {
							if b[p-1] == ':' && (p < 2 || b[p-2] != ':') {
								q := p - 1
								for q > 0 && (b[q-1] == ' ' || b[q-1] == '\t') {
									q--
								}
								ok := true
								if q > 0 && isASCIIDigit(b[q-1]) {
									for q > 0 && isASCIIDigit(b[q-1]) {
										q--
									}
									if q == 0 || !isDetectIdentStart(b[q-1]) {
										ok = false
									}
								}
								if ok {
									s.addPrefixed("WB::", w)
								}
							} else if p >= 2 && b[p-1] == '>' && b[p-2] == '-' {
								s.addPrefixed("WB:->", w)
							}
						}
					}
				}
				if j < n {
					nx := b[j]
					if nx == '!' {
						s.addPrefixedSuffix("WA:", w, "!")
					} else if nx == ':' {
						if j+1 < n && b[j+1] == ':' {
							s.addPrefixedSuffix("WA:", w, "::")
						} else {
							s.addPrefixedSuffix("WA:", w, ":")
						}
					} else if nx == '(' {
						s.addPrefixedSuffix("WA:", w, "(")
					} else if nx == '.' && j+1 < n && isASCIIAlpha(b[j+1]) {
						s.addPrefixedSuffix("WA:", w, ".")
					} else if nx == '=' && (j+1 >= n || b[j+1] != '=') {
						s.addPrefixedSuffix("WA:", w, "=")
					} else if nx == '<' && j+1 < n && isASCIIAlpha(b[j+1]) {
						s.addPrefixedSuffix("WA:", w, "<")
					} else if (nx == '"' || nx == '\'') && wlen == 1 {
						s.addPrefixedSuffix("WA:", w, `"`)
					} else if nx == '-' && j+1 < n && b[j+1] == '>' {
						s.addPrefixedSuffix("WA:", w, "->")
					} else if nx == '-' && j+1 < n && isASCIIAlpha(b[j+1]) && wlen <= 6 {
						s.addPrefixedSuffix("WA:", w, "-")
					}
				}
			}
			i = j
			continue
		}

		if isASCIIDigit(c) {
			j := i + 1
			dots := 0
			for j < n && (isASCIIDigit(b[j]) || b[j] == '.' || b[j] == '_' || b[j] == 'x' || b[j] == 'X') {
				if b[j] == '.' {
					dots++
				}
				j++
			}
			if dots == 3 && j-i <= 15 {
				dottedQuadHits++
			}
			if j-i == 4 && i+9 < n && (b[i+4] == '-' || b[i+4] == '/' || b[i+4] == '.') && isASCIIDigit(b[i+5]) && isASCIIDigit(b[i+6]) && b[i+7] == b[i+4] {
				tsHits++
			} else if j-i == 2 && i+7 < n && b[i+2] == ':' && isASCIIDigit(b[i+3]) && isASCIIDigit(b[i+4]) && b[i+5] == ':' {
				tsHits++
			} else if j-i == 6 && i+12 < n && b[i+6] == ' ' && isASCIIDigit(b[i+7]) && isASCIIDigit(b[i+8]) && isASCIIDigit(b[i+12]) {
				tsHits++
			}
			nonWSChars += j - i - 1
			i = j
			continue
		}

		if c == '"' || c == '\'' {
			q := c
			punctChars++
			if i+2 < n && b[i+1] == q && b[i+2] == q {
				s.addPrefixed("S:", b[i:i+3])
				i += 3
				continue
			}
			s.addPrefixed("S:", b[i:i+1])
			if q == '\'' && i > 0 && (b[i-1] == '<' || b[i-1] == '&') && i+1 < n && isDetectIdentStart(b[i+1]) {
				k := i + 2
				for k < n && isDetectIdentCont(b[k]) {
					k++
				}
				if k >= n || b[k] != '\'' {
					i++
					continue
				}
			}
			j := i + 1
			for j < n && j-i < 80 && b[j] != q && b[j] != '\n' {
				if b[j] == '\\' && j+1 < n {
					j += 2
					continue
				}
				j++
			}
			if j < n && b[j] == q {
				k := j + 1
				for k < n && (b[k] == ' ' || b[k] == '\t') {
					k++
				}
				if k < n && b[k] == ':' {
					quotedColonHits++
				}
				i = j + 1
				continue
			}
			i++
			continue
		}

		punctChars++
		switch c {
		case '{':
			braceCount++
			braceDepth++
			if braceDepth > maxBraceDepth {
				maxBraceDepth = braceDepth
			}
		case '}':
			braceCount++
			if braceDepth > 0 {
				braceDepth--
			}
		}
		if (c == '.' || c == ',') && i+1 < n && b[i+1] == ' ' {
			prosePunctHits++
		}

		if (c == '@' || c == '$' || c == '#' || c == '\\' || c == ':' || c == '%') && i+1 < n {
			nx := b[i+1]
			if isASCIIAlpha(nx) || nx == '_' {
				j := i + 2
				for j < n && (isDetectIdentCont(b[j]) || ((c == '@' || c == '#' || c == '$') && b[j] == '-')) {
					j++
				}
				if j-i <= 24 {
					s.addPrefixed("P:", b[i:j])
					s.addPrefixed("S:", b[i:i+1])
					i = j
					continue
				}
			}
		}

		if c == '<' && i+1 < n {
			nx := b[i+1]
			if nx == '/' && i+2 < n && isASCIIAlpha(b[i+2]) {
				closeTags++
				s.addKey("S:</")
				i += 2
				continue
			} else if isASCIIAlpha(nx) {
				j := i + 1
				for j < n && (isDetectIdentCont(b[j]) || b[j] == '-' || b[j] == ':') {
					j++
				}
				if j < n && (b[j] == ' ' || b[j] == '\t' || b[j] == '\n' || b[j] == '\r' || b[j] == '>' || b[j] == '/') {
					tag := b[i+1 : j]
					if nx >= 'A' && nx <= 'Z' {
						upperTags++
					}
					if len(tag) <= 20 {
						s.addPrefixed("T:", tag)
						if col := strings.IndexByte(tag, ':'); col > 0 {
							s.addPrefixed("T:", tag[:col+1])
						}
					}
				}
			}
		}

		j := i + 1
		for j < n && j-i < 3 && b[j] >= 33 && b[j] < 128 && !isDetectIdentCont(b[j]) && b[j] != '"' && b[j] != '\'' {
			ch := b[j]
			if (ch == '@' || ch == '$' || ch == '#' || ch == '\\' || ch == '%') && ch != c && j+1 < n && (isASCIIAlpha(b[j+1]) || b[j+1] == '_') {
				break
			}
			j++
		}
		if c >= 33 && c < 128 {
			sym := b[i:j]
			if sym != "*/" {
				s.addPrefixed("S:", sym)
			}
			if len(sym) == 3 && (sym[0] != sym[1] || sym[1] != sym[2]) {
				s.addPrefixed("S:", sym[:2])
			}
			if len(sym) >= 2 && sym[0] != sym[1] && isDetectDelim(sym[0]) {
				s.addPrefixed("S:", sym[:1])
			}
		}
		nonWSChars += j - i - 1
		i = j
	}

	if nonEmptyLines <= 1 {
		s.addKey("F:single_line")
	} else if nonEmptyLines <= 4 {
		s.addKey("F:few_lines")
	}
	if nonEmptyLines > 0 {
		if semiEOLLines >= 2 || float64(semiEOLLines)/float64(nonEmptyLines) >= 0.35 {
			s.addKey("F:semi_eol")
		}
		if colonEOLLines >= 2 || float64(colonEOLLines)/float64(nonEmptyLines) >= 0.25 {
			s.addKey("F:colon_eol")
		}
		if braceEOLLines >= 2 {
			s.addKey("F:brace_eol")
		}
		if tabIndentLines >= 2 {
			s.addKey("F:tab_indent")
		}
		if col0PMLines >= 1 {
			s.addKey("F:col0_pm")
		}
		if col0PMLines >= 3 {
			s.addKey("F:col0_pm_many")
		}
		if keyColonLines >= 2 || (nonEmptyLines <= 5 && keyColonLines >= 1) {
			s.addKey("F:key_colon")
		}
		if keyEqLines >= 2 || (nonEmptyLines <= 5 && keyEqLines >= 1) {
			s.addKey("F:key_eq")
		}
		if dotKeyEqLines >= 2 || (nonEmptyLines <= 5 && dotKeyEqLines >= 1) {
			s.addKey("F:dot_key_eq")
		}
		if digitBOLLines >= 2 {
			s.addKey("F:digit_bol")
		}
		if digitBOLLines >= 2 && float64(digitBOLLines)/float64(nonEmptyLines) >= 0.5 {
			s.addKey("F:digit_bol_most")
		}
	}

	if bracketLines >= 1 {
		s.addKey("F:bracket_line")
	}
	if quotedColonHits >= 1 {
		s.addKey("F:quoted_colon")
	}
	if quotedColonHits >= 3 {
		s.addKey("F:quoted_colon_many")
	}
	if braceCount == 0 {
		s.addKey("F:no_braces")
	} else if braceCount >= 4 {
		s.addKey("F:many_braces")
	}
	if maxBraceDepth >= 2 {
		s.addKey("F:brace_depth_2")
	}
	if maxBraceDepth >= 3 {
		s.addKey("F:brace_depth_3")
	}
	if tsHits >= 1 {
		s.addKey("F:timestamp")
	}
	if tsHits >= 3 {
		s.addKey("F:timestamp_many")
	}
	if dottedQuadHits >= 1 {
		s.addKey("F:dotted_quad")
	}
	if upperTags >= 1 {
		s.addKey("F:upper_tag")
	}
	if closeTags >= 1 {
		s.addKey("F:close_tag")
	}

	if nonWSChars > 0 {
		punctRatio := float64(punctChars) / float64(nonWSChars)
		textRatio := float64(alphaChars+nonASCIIBytes) / float64(nonWSChars)
		if punctRatio < 0.06 {
			s.addKey("F:punct_very_low")
		} else if punctRatio < 0.14 {
			s.addKey("F:punct_low")
		} else if punctRatio > 0.30 {
			s.addKey("F:punct_high")
		}
		if textRatio > 0.78 && punctRatio < 0.08 && (prosePunctHits >= 2 || nonASCIIBytes >= 12) {
			s.addKey("F:prose_like")
		}
		if wordCount >= 4 && float64(lowerWordCount)/float64(wordCount) >= 0.65 && punctRatio < 0.08 && braceCount == 0 {
			s.addKey("F:prose_sentence")
		}
	}
	if wordCount >= 5 {
		if float64(camelWordCount)/float64(wordCount) >= 0.20 {
			s.addKey("F:camel_case")
		}
		if float64(snakeWordCount)/float64(wordCount) >= 0.20 {
			s.addKey("F:snake_case")
		}
		if float64(upperWordCount)/float64(wordCount) >= 0.25 {
			s.addKey("F:upper_words")
		}
	}
}

// Detect guesses the canonical language name for src using O(1) prefix inspection
// and a zero-allocation sparse int8 linear model. Returns "plain" for prose.
func Detect(src string) string {
	return detectImpl(src, nil)
}

// DetectIn guesses the canonical language name for src restricted to grammars
// registered in reg (plus "plain"). A nil or empty reg always returns "plain".
func DetectIn(src string, reg *Registry) string {
	if reg == nil {
		return "plain"
	}
	return detectImpl(src, reg)
}

func detectImpl(src string, reg *Registry) string {
	b := src
	if len(b) > detectMaxBytes {
		b = b[:detectMaxBytes]
	}
	if fast := checkDetectFastPrefix(b); fast != "" {
		if reg == nil || fast == "plain" || reg.Lookup(fast) != nil {
			return fast
		}
	}

	var scorer detectScorer
	scoreDetect(b, &scorer)

	mul := int64(16)
	if scorer.hits > 0 {
		mul = detectISqrt64(int64(scorer.hits) * 256)
	}

	bestIdx := -1
	var bestVal int64
	for c := 0; c < detectLangCount; c++ {
		if reg != nil && detectLangNames[c] != "plain" && reg.Lookup(detectLangNames[c]) == nil {
			continue
		}
		val := int64(scorer.scores[c])*256 + int64(detectLangBias[c])*mul
		if bestIdx < 0 || val > bestVal {
			bestIdx = c
			bestVal = val
		}
	}
	if bestIdx < 0 {
		return "plain"
	}
	return detectLangNames[bestIdx]
}
