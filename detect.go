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

func lookupDetectFeat(key string) int {
	lo, hi := 0, detectFeatCount
	for lo < hi {
		mid := int(uint(lo+hi) >> 1)
		k := detectFeats[mid].key
		if k < key {
			lo = mid + 1
		} else if k > key {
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
	buf    [48]byte
	hits   int
}

func (s *detectScorer) addKey(k string) {
	id := lookupDetectFeat(k)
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
	f := &detectFeats[id]
	end := f.off + uint32(f.cnt)
	for idx := f.off; idx < end; idx++ {
		e := detectEntries[idx]
		s.scores[e.lang] += int32(e.weight)
	}
}

func (s *detectScorer) addPrefixed(pfx, val string) {
	lp, lv := len(pfx), len(val)
	if lp+lv > len(s.buf) {
		return
	}
	copy(s.buf[:lp], pfx)
	copy(s.buf[lp:lp+lv], val)
	s.addKey(string(s.buf[:lp+lv]))
}

func (s *detectScorer) addPrefixedLower(pfx, val string) {
	lp, lv := len(pfx), len(val)
	if lp+lv > len(s.buf) {
		return
	}
	copy(s.buf[:lp], pfx)
	for idx := 0; idx < lv; idx++ {
		c := val[idx]
		if c >= 'A' && c <= 'Z' {
			c += 32
		}
		s.buf[lp+idx] = c
	}
	s.addKey(string(s.buf[:lp+lv]))
}

func (s *detectScorer) addPrefixedSuffix(pfx, val, suf string) {
	lp, lv, ls := len(pfx), len(val), len(suf)
	if lp+lv+ls > len(s.buf) {
		return
	}
	copy(s.buf[:lp], pfx)
	copy(s.buf[lp:lp+lv], val)
	copy(s.buf[lp+lv:lp+lv+ls], suf)
	s.addKey(string(s.buf[:lp+lv+ls]))
}

func (s *detectScorer) addLW2(w1, w2 string) {
	l1, l2 := len(w1), len(w2)
	if 5+l1+l2 > len(s.buf) {
		return
	}
	copy(s.buf[:4], "LW2:")
	copy(s.buf[4:4+l1], w1)
	s.buf[4+l1] = ' '
	copy(s.buf[5+l1:5+l1+l2], w2)
	s.addKey(string(s.buf[:5+l1+l2]))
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
	space2IndentLines := 0
	space4IndentLines := 0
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
			indentSpaces := 0
			if c == '\t' {
				tabIndentLines++
			}
			for i < n && (b[i] == ' ' || b[i] == '\t') {
				if b[i] == ' ' {
					indentSpaces++
				}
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
			switch indentSpaces {
			case 2:
				space2IndentLines++
			case 4:
				space4IndentLines++
			}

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
				hasUp := c0 >= 'A' && c0 <= 'Z'
				hasLo := c0 >= 'a' && c0 <= 'z'
				for j < le && isDetectIdentCont(b[j]) {
					if b[j] >= 'A' && b[j] <= 'Z' {
						hasUp = true
					} else if b[j] >= 'a' && b[j] <= 'z' {
						hasLo = true
					}
					j++
				}
				if j-i <= 24 {
					lw := b[i:j]
					s.addPrefixed("LW:", lw)
					if hasUp && !hasLo {
						s.addPrefixedLower("LWL:", lw)
					}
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
					lp := b[i:j]
					s.addPrefixed("LP:", lp)
					if len(lp) >= 2 {
						s.addPrefixed("LP:", lp[:1])
					}
					if i == lineStartPos && (c0 == '+' || c0 == '-') && j-i == 1 {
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
				if hasUpper && !hasLower {
					s.addPrefixedLower("WL:", w)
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
							t0 := j + 1
							for t0 < n && (b[t0] == ' ' || b[t0] == '\t') {
								t0++
							}
							if t0 < n && isDetectIdentStart(b[t0]) {
								t1 := t0 + 1
								for t1 < n && isDetectIdentCont(b[t1]) {
									t1++
								}
								if t1-t0 <= 16 {
									s.addPrefixed("TCOL:", b[t0:t1])
								}
							}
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
					} else if nx == '-' && j+1 < n && isASCIIAlpha(b[j+1]) {
						k := j + 1
						for k < n && (isDetectIdentCont(b[k]) || b[k] == '-') {
							k++
						}
						if k-i <= 24 {
							s.addPrefixed("WH:", b[i:k])
							if wlen <= 6 {
								s.addPrefixedSuffix("WA:", w, "-")
							}
						}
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
			if j-i == 4 && i+9 < n && (b[i+4] == '-' || b[i+4] == '/') && isASCIIDigit(b[i+5]) && isASCIIDigit(b[i+6]) && b[i+7] == b[i+4] {
				tsHits++
			} else if j-i == 2 && i+7 < n && b[i+2] == ':' && isASCIIDigit(b[i+3]) && isASCIIDigit(b[i+4]) && b[i+5] == ':' {
				tsHits++
			} else if j-i == 6 && i+12 < n && b[i+6] == ' ' && isASCIIDigit(b[i+7]) && isASCIIDigit(b[i+8]) && isASCIIDigit(b[i+12]) {
				tsHits++
			}
			if j < n && (isASCIIAlpha(b[j]) || b[j] == '%') {
				u := j
				for u < n && (isASCIIAlpha(b[u]) || b[u] == '%') && u-j < 5 {
					u++
				}
				if u >= n || !isDetectIdentCont(b[u]) {
					s.addPrefixed("U:", b[j:u])
				}
			}
			nonWSChars += j - i - 1
			i = j
			continue
		}

		if c == '"' || c == '\'' {
			q := c
			punctChars++
			s.addPrefixed("S:", b[i:i+1])
			if i+2 < n && b[i+1] == q && b[i+2] == q {
				s.addPrefixed("S:", b[i:i+3])
				i += 3
				continue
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
					s.addPrefixed("PFX:", b[i:i+1])
					if j < n && b[j] == ':' {
						s.addPrefixedSuffix("PFX:", b[i:i+1], ":")
					}
					i = j
					continue
				}
			}
		}

		if c == '<' && i+1 < n {
			nx := b[i+1]
			if nx == '/' && i+2 < n && isASCIIAlpha(b[i+2]) {
				closeTags++
				j := i + 2
				for j < n && (isDetectIdentCont(b[j]) || b[j] == '-' || b[j] == ':') {
					j++
				}
				if j-i <= 24 {
					s.addPrefixedLower("TC:", b[i+2:j])
				}
				s.addKey("S:</")
				i = j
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
						s.addPrefixedLower("T:", tag)
						if col := strings.IndexByte(tag, ':'); col > 0 {
							s.addPrefixedLower("T:", tag[:col+1])
						}
					}
				}
			}
		}

		j := i + 1
		for j < n && j-i < 3 && b[j] >= 33 && b[j] < 128 && !isDetectIdentCont(b[j]) && b[j] != '"' && b[j] != '\'' {
			j++
		}
		if c >= 33 && c < 128 {
			sym := b[i:j]
			s.addPrefixed("S:", sym)
			if len(sym) == 3 {
				s.addPrefixed("S:", sym[:2])
			}
			if len(sym) >= 2 {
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
		if space2IndentLines >= 2 || (nonEmptyLines <= 5 && space2IndentLines >= 1) {
			s.addKey("F:space2_indent")
		}
		if space4IndentLines >= 2 || (nonEmptyLines <= 5 && space4IndentLines >= 1) {
			s.addKey("F:space4_indent")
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
