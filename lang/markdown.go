package lang

import (
	"strings"

	"github.com/ekesti/limn"
	"github.com/ekesti/limn/cursor"
)

var mdGram onceGrammar

func firstWord(s string) string {
	i := 0
	for i < len(s) && (s[i] == ' ' || s[i] == '\t') {
		i++
	}
	start := i
	for i < len(s) && s[i] != ' ' && s[i] != '\t' && s[i] != '\r' {
		i++
	}
	return s[start:i]
}

func matchFenceOpen(src string, pos int) (fenceChar byte, fenceLen, infoStart, infoEnd, lineEnd int) {
	n := len(src)
	i := pos
	for i < n && i < pos+3 && src[i] == ' ' {
		i++
	}
	if i >= n || (src[i] != '`' && src[i] != '~') {
		return 0, 0, 0, 0, 0
	}
	fc := src[i]
	start := i
	for i < n && src[i] == fc {
		i++
	}
	if i-start < 3 {
		return 0, 0, 0, 0, 0
	}
	le := n
	if nl := strings.IndexByte(src[i:], '\n'); nl >= 0 {
		le = i + nl
	}
	// Backtick fences cannot have backticks in the info string.
	if fc == '`' && strings.IndexByte(src[i:le], '`') >= 0 {
		return 0, 0, 0, 0, 0
	}
	return fc, i - start, i, le, le
}

func findFenceClose(src string, start int, fenceChar byte, minLen int) (bodyEnd, closeStart, closeEnd int) {
	n := len(src)
	pos := start
	for pos < n {
		le := n
		if nl := strings.IndexByte(src[pos:], '\n'); nl >= 0 {
			le = pos + nl
		}
		i := pos
		for i < le && i < pos+3 && src[i] == ' ' {
			i++
		}
		cnt := 0
		for i+cnt < le && src[i+cnt] == fenceChar {
			cnt++
		}
		if cnt >= minLen && strings.TrimSpace(src[i+cnt:le]) == "" {
			return pos, pos, le
		}
		if le == n {
			break
		}
		pos = le + 1
	}
	return n, n, n
}

func isThematicBreak(line string) bool {
	if len(line) < 3 {
		return false
	}
	ch := line[0]
	if ch != '-' && ch != '*' && ch != '_' {
		return false
	}
	count := 0
	for i := 0; i < len(line); i++ {
		if line[i] == ch {
			count++
		} else if line[i] != ' ' && line[i] != '\t' {
			return false
		}
	}
	return count >= 3
}

func scanMarkdownLine(src string, start, end int, e *limn.Emitter) {
	i := start
	for i < end && i < start+3 && src[i] == ' ' {
		i++
	}
	if i >= end {
		return
	}

	// ATX Heading: # ... ######
	if src[i] == '#' {
		h := i
		for h < end && h < i+6 && src[h] == '#' {
			h++
		}
		if h == end || src[h] == ' ' || src[h] == '\t' {
			e.Emit(i, end, limn.Section)
			return
		}
	}

	// Horizontal rule: ---, ***, ___
	if isThematicBreak(src[i:end]) {
		e.Emit(i, end, limn.Comment)
		return
	}

	// Blockquote: > ...
	if src[i] == '>' {
		e.Emit(i, end, limn.Comment)
		return
	}

	// List item prefix: `- `, `* `, `+ `, `1. `
	if (src[i] == '-' || src[i] == '*' || src[i] == '+') && i+1 < end && src[i+1] == ' ' {
		e.Emit(i, i+1, limn.Operator)
		i += 2
	} else if cursor.IsDigit(src[i]) {
		d := i
		for d < end && cursor.IsDigit(src[d]) {
			d++
		}
		if d+1 < end && (src[d] == '.' || src[d] == ')') && src[d+1] == ' ' {
			e.Emit(i, d+1, limn.Operator)
			i = d + 2
		}
	}

	// Inline formatting within the line.
	for i < end && !e.Stopped() {
		ch := src[i]
		switch ch {
		case '\\':
			if i+1 < end {
				e.Emit(i, i+2, limn.Escape)
				i += 2
			} else {
				i++
			}
		case '`':
			ticks := 0
			for i+ticks < end && src[i+ticks] == '`' {
				ticks++
			}
			closeSeq := src[i : i+ticks]
			if idx := strings.Index(src[i+ticks:end], closeSeq); idx >= 0 {
				ce := i + ticks + idx + ticks
				e.Emit(i, ce, limn.String)
				i = ce
			} else if i+ticks < end {
				e.Emit(i, end, limn.String)
				i = end
			} else {
				i += ticks
			}
		case '*':
			if i+1 < end && src[i+1] == '*' {
				if idx := strings.Index(src[i+2:end], "**"); idx > 0 {
					e.Emit(i, i+2+idx+2, limn.Keyword)
					i += 2 + idx + 2
					continue
				}
				if i+2 < end && src[i+2] != ' ' && src[i+2] != '\t' && src[i+2] != '*' {
					e.Emit(i, end, limn.Keyword)
					i = end
					continue
				}
			}
			if idx := strings.IndexByte(src[i+1:end], '*'); idx > 0 {
				e.Emit(i, i+1+idx+1, limn.Type)
				i += 1 + idx + 1
				continue
			}
			i++
		case '~':
			if i+1 < end && src[i+1] == '~' {
				if idx := strings.Index(src[i+2:end], "~~"); idx > 0 {
					e.Emit(i, i+2+idx+2, limn.Deleted)
					i += 2 + idx + 2
					continue
				}
				if i+2 < end && src[i+2] != ' ' && src[i+2] != '\t' && src[i+2] != '~' {
					e.Emit(i, end, limn.Deleted)
					i = end
					continue
				}
			}
			i++
		case '[':
			if rb := strings.IndexByte(src[i+1:end], ']'); rb >= 0 {
				closeBracket := i + 1 + rb
				if closeBracket+1 < end && src[closeBracket+1] == '(' {
					if rp := strings.IndexByte(src[closeBracket+2:end], ')'); rp >= 0 {
						e.Emit(i, closeBracket+1, limn.Func)
						e.Emit(closeBracket+1, closeBracket+2, limn.Punctuation)
						e.Emit(closeBracket+2, closeBracket+2+rp, limn.String)
						e.Emit(closeBracket+2+rp, closeBracket+2+rp+1, limn.Punctuation)
						i = closeBracket + 2 + rp + 1
						continue
					}
					e.Emit(i, closeBracket+1, limn.Func)
					e.Emit(closeBracket+1, closeBracket+2, limn.Punctuation)
					if closeBracket+2 < end {
						e.Emit(closeBracket+2, end, limn.String)
					}
					i = end
					continue
				}
			}
			i++
		default:
			i++
		}
	}
}

func scanMarkdown(src string, e *limn.Emitter) {
	n := len(src)
	pos := 0
	for pos < n && !e.Stopped() {
		// Fenced code block: ```lang or ~~~lang
		if fenceChar, fenceLen, infoStart, infoEnd, lineEnd := matchFenceOpen(src, pos); fenceLen >= 3 {
			e.Emit(pos, infoStart, limn.Keyword)
			langName := firstWord(src[infoStart:infoEnd])
			if infoEnd > infoStart {
				e.Emit(infoStart, infoEnd, limn.Type)
			}

			bodyStart := lineEnd
			if bodyStart < n && src[bodyStart] == '\n' {
				bodyStart++
			}
			bodyEnd, closeStart, closeEnd := findFenceClose(src, bodyStart, fenceChar, fenceLen)
			if bodyEnd > bodyStart {
				if langName != "" {
					e.Embed(src, bodyStart, bodyEnd, e.Lookup(langName), limn.Plain)
				} else {
					e.Emit(bodyStart, bodyEnd, limn.Plain)
				}
			}
			if closeEnd > closeStart {
				e.Emit(closeStart, closeEnd, limn.Keyword)
				pos = closeEnd
			} else {
				pos = n
			}
			if pos < n && src[pos] == '\n' {
				pos++
			}
			continue
		}

		nl := strings.IndexByte(src[pos:], '\n')
		lineEnd := n
		if nl >= 0 {
			lineEnd = pos + nl
		}
		scanMarkdownLine(src, pos, lineEnd, e)
		if nl < 0 {
			break
		}
		pos = lineEnd + 1
	}
}

// MD returns the Markdown grammar (including fenced code block embedding).
func MD() *limn.Grammar {
	return mdGram.get(func() *limn.Grammar {
		return limn.NewGrammar("md", scanMarkdown, "markdown")
	})
}
