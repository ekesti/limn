package lang

import (
	"strings"
	"sync"

	"github.com/ekesti/limn"
)

var (
	htmlOnce, xmlOnce, cssOnce, scssOnce   sync.Once
	vueOnce, svelteOnce, astroOnce, mdOnce sync.Once
	htmlGram, xmlGram, cssGram, scssGram   *limn.Grammar
	vueGram, svelteGram, astroGram, mdGram *limn.Grammar
)

// HTML returns the HTML grammar.
func HTML() *limn.Grammar {
	htmlOnce.Do(func() {
		htmlGram = limn.NewGrammar("html", func(src string, e *limn.Emitter) {
			scanMarkup(src, markupConfig{htmlMode: true}, e)
		}, "htm")
	})
	return htmlGram
}

// XML returns the XML / SVG grammar.
func XML() *limn.Grammar {
	xmlOnce.Do(func() {
		xmlGram = limn.NewGrammar("xml", func(src string, e *limn.Emitter) {
			scanMarkup(src, markupConfig{xmlMode: true}, e)
		}, "svg", "plist")
	})
	return xmlGram
}

// Vue returns the Vue Single File Component grammar.
func Vue() *limn.Grammar {
	vueOnce.Do(func() {
		vueGram = limn.NewGrammar("vue", func(src string, e *limn.Emitter) {
			scanMarkup(src, markupConfig{htmlMode: true, mustacheJS: true, directives: true}, e)
		})
	})
	return vueGram
}

// Svelte returns the Svelte component grammar.
func Svelte() *limn.Grammar {
	svelteOnce.Do(func() {
		svelteGram = limn.NewGrammar("svelte", func(src string, e *limn.Emitter) {
			scanMarkup(src, markupConfig{htmlMode: true, braceExprJS: true, svelteBlocks: true, directives: true}, e)
		})
	})
	return svelteGram
}

// Astro returns the Astro component grammar.
func Astro() *limn.Grammar {
	astroOnce.Do(func() {
		astroGram = limn.NewGrammar("astro", func(src string, e *limn.Emitter) {
			scanMarkup(src, markupConfig{htmlMode: true, braceExprJS: true, frontmatter: true, directives: true}, e)
		})
	})
	return astroGram
}

type markupConfig struct {
	htmlMode     bool
	xmlMode      bool
	mustacheJS   bool
	braceExprJS  bool
	svelteBlocks bool
	frontmatter  bool
	directives   bool
}

func scanMarkup(src string, cfg markupConfig, e *limn.Emitter) {
	n := len(src)
	i := 0

	if cfg.frontmatter && strings.HasPrefix(src, "---") && (n == 3 || src[3] == '\n' || src[3] == '\r') {
		e.Emit(0, 3, limn.Section)
		bodyStart := 3
		if bodyStart < n && src[bodyStart] == '\r' {
			bodyStart++
		}
		if bodyStart < n && src[bodyStart] == '\n' {
			bodyStart++
		}
		if closeIdx := strings.Index(src[bodyStart:], "\n---"); closeIdx >= 0 {
			bodyEnd := bodyStart + closeIdx + 1
			e.EmbedGrammar(src, bodyStart, bodyEnd, TS(), limn.Plain)
			e.Emit(bodyEnd, bodyEnd+3, limn.Section)
			i = bodyEnd + 3
		} else {
			e.EmbedGrammar(src, bodyStart, n, TS(), limn.Plain)
			return
		}
	}

	for i < n && !e.Stopped() {
		ch := src[i]
		switch {
		case cfg.mustacheJS && ch == '{' && i+1 < n && src[i+1] == '{':
			if closeIdx := strings.Index(src[i+2:], "}}"); closeIdx >= 0 {
				e.Emit(i, i+2, limn.Punctuation)
				exprStart := i + 2
				exprEnd := exprStart + closeIdx
				e.EmbedGrammar(src, exprStart, exprEnd, JS(), limn.Plain)
				e.Emit(exprEnd, exprEnd+2, limn.Punctuation)
				i = exprEnd + 2
				continue
			}
			i += 2

		case cfg.braceExprJS && ch == '{':
			cur := limn.Cursor{Src: src, Pos: i + 1}
			closed := cur.ScanBalanced('{', '}', true)
			exprEnd := cur.Pos
			if closed {
				exprEnd--
			}
			if cfg.svelteBlocks && i+1 < exprEnd && (src[i+1] == '#' || src[i+1] == ':' || src[i+1] == '/' || src[i+1] == '@') {
				e.Emit(i, i+1, limn.Punctuation)
				kwStart := i + 1
				kwEnd := kwStart + 1
				for kwEnd < exprEnd && isIdentByte(src[kwEnd]) {
					kwEnd++
				}
				e.Emit(kwStart, kwEnd, limn.Keyword)
				e.EmbedGrammar(src, kwEnd, exprEnd, JS(), limn.Plain)
				if closed {
					e.Emit(exprEnd, cur.Pos, limn.Punctuation)
				}
			} else {
				e.Emit(i, i+1, limn.Punctuation)
				e.EmbedGrammar(src, i+1, exprEnd, JS(), limn.Plain)
				if closed {
					e.Emit(exprEnd, cur.Pos, limn.Punctuation)
				}
			}
			i = cur.Pos

		case ch == '&':
			end := i + 1
			for end < n && end < i+12 && (isIdentByte(src[end]) || src[end] == '#') {
				end++
			}
			if end > i+1 && end < n && src[end] == ';' {
				e.Emit(i, end+1, limn.Escape)
				i = end + 1
			} else {
				i++
			}

		case ch == '<':
			if strings.HasPrefix(src[i:], "<!--") {
				end := n
				if idx := strings.Index(src[i+4:], "-->"); idx >= 0 {
					end = i + 4 + idx + 3
				}
				limn.EmitCommentWithTodo(src, i, end, e)
				i = end
				continue
			}
			if cfg.xmlMode && strings.HasPrefix(src[i:], "<![CDATA[") {
				e.Emit(i, i+9, limn.Keyword)
				if idx := strings.Index(src[i+9:], "]]>"); idx >= 0 {
					e.Emit(i+9+idx, i+9+idx+3, limn.Keyword)
					i = i + 9 + idx + 3
				} else {
					i = n
				}
				continue
			}
			if strings.HasPrefix(src[i:], "<!") || strings.HasPrefix(src[i:], "<?") {
				end := i + 2
				for end < n && src[end] != '>' {
					end++
				}
				if end < n {
					end++
				}
				e.Emit(i, end, limn.Section)
				i = end
				continue
			}
			i = scanHTMLTag(src, i, cfg, e)

		default:
			i++
		}
	}
}

func scanHTMLTag(src string, pos int, cfg markupConfig, e *limn.Emitter) int {
	n := len(src)
	if pos+1 >= n {
		return pos + 1
	}
	cur := limn.Cursor{Src: src, Pos: pos}
	isClose := src[pos+1] == '/'
	if isClose {
		if pos+2 >= n || !isMarkupNameStart(src[pos+2]) {
			return pos + 1
		}
		e.Emit(pos, pos+2, limn.Punctuation)
		cur.Pos += 2
	} else {
		if !isMarkupNameStart(src[pos+1]) {
			return pos + 1
		}
		e.Emit(pos, pos+1, limn.Punctuation)
		cur.Pos++
	}

	tagStart := cur.Pos
	for cur.Pos < n && isMarkupNameCont(src[cur.Pos]) {
		cur.Pos++
	}
	tagName := src[tagStart:cur.Pos]
	if tagName[0] >= 'A' && tagName[0] <= 'Z' {
		e.Emit(tagStart, cur.Pos, limn.Type)
	} else {
		e.Emit(tagStart, cur.Pos, limn.Keyword)
	}

	var langAttr string
	selfClosing := false

	for cur.Pos < n {
		cur.SkipWhitespace()
		if cur.EOF() {
			return cur.Pos
		}
		if cur.HasPrefix("/>") {
			e.Emit(cur.Pos, cur.Pos+2, limn.Punctuation)
			cur.Pos += 2
			selfClosing = true
			break
		}
		if cur.Peek() == '>' {
			e.Emit(cur.Pos, cur.Pos+1, limn.Punctuation)
			cur.Pos++
			break
		}
		if cfg.braceExprJS && cur.Peek() == '{' {
			openPos := cur.Pos
			e.Emit(openPos, openPos+1, limn.Punctuation)
			cur.Pos++
			closed := cur.ScanBalanced('{', '}', true)
			exprEnd := cur.Pos
			if closed {
				exprEnd--
			}
			e.EmbedGrammar(src, openPos+1, exprEnd, JS(), limn.Plain)
			if closed {
				e.Emit(exprEnd, cur.Pos, limn.Punctuation)
			}
			continue
		}

		attrStart := cur.Pos
		for cur.Pos < n && !isAttrStop(src[cur.Pos]) {
			cur.Pos++
		}
		if cur.Pos == attrStart {
			cur.Pos++
			continue
		}
		attrName := src[attrStart:cur.Pos]
		if cfg.directives && isDirectiveAttr(attrName) {
			e.Emit(attrStart, cur.Pos, limn.Keyword)
		} else {
			e.Emit(attrStart, cur.Pos, limn.Property)
		}

		cur.SkipWhitespace()
		if cur.Peek() != '=' {
			continue
		}
		e.Emit(cur.Pos, cur.Pos+1, limn.Operator)
		cur.Pos++
		cur.SkipWhitespace()

		switch cur.Peek() {
		case '"', '\'':
			q := cur.Peek()
			vs := cur.Pos
			cur.ScanQuoted(q, false, false)
			e.Emit(vs, cur.Pos, limn.String)
			if strings.EqualFold(attrName, "lang") && cur.Pos-vs >= 2 {
				langAttr = strings.Trim(src[vs+1:cur.Pos-1], " \t")
			}
		case '{':
			if cfg.braceExprJS || cfg.directives {
				openPos := cur.Pos
				e.Emit(openPos, openPos+1, limn.Punctuation)
				cur.Pos++
				closed := cur.ScanBalanced('{', '}', true)
				exprEnd := cur.Pos
				if closed {
					exprEnd--
				}
				e.EmbedGrammar(src, openPos+1, exprEnd, JS(), limn.Plain)
				if closed {
					e.Emit(exprEnd, cur.Pos, limn.Punctuation)
				}
			}
		default:
			vs := cur.Pos
			for cur.Pos < n && src[cur.Pos] != ' ' && src[cur.Pos] != '\t' && src[cur.Pos] != '\n' && src[cur.Pos] != '>' {
				cur.Pos++
			}
			if cur.Pos > vs {
				e.Emit(vs, cur.Pos, limn.String)
			}
		}
	}

	if cfg.htmlMode && !isClose && !selfClosing {
		var closeTag string
		var sub *limn.Grammar
		switch {
		case strings.EqualFold(tagName, "script"):
			closeTag = "</script"
			if strings.EqualFold(langAttr, "ts") || strings.EqualFold(langAttr, "typescript") {
				sub = TS()
			} else {
				sub = JS()
			}
		case strings.EqualFold(tagName, "style"):
			closeTag = "</style"
			if strings.EqualFold(langAttr, "scss") || strings.EqualFold(langAttr, "sass") || strings.EqualFold(langAttr, "less") {
				sub = SCSS()
			} else {
				sub = CSS()
			}
		}
		if sub != nil {
			bodyStart := cur.Pos
			closeStart := findClosingTagFold(src, bodyStart, closeTag)
			if closeStart >= bodyStart {
				e.EmbedGrammar(src, bodyStart, closeStart, sub, limn.Plain)
				return closeStart
			}
			e.EmbedGrammar(src, bodyStart, n, sub, limn.Plain)
			return n
		}
	}

	return cur.Pos
}

func findClosingTagFold(src string, start int, closePrefix string) int {
	for i := start; i+len(closePrefix) < len(src); i++ {
		if src[i] == '<' && src[i+1] == '/' && hasFoldPrefix(src[i:], closePrefix) {
			after := i + len(closePrefix)
			if after < len(src) && (src[after] == '>' || src[after] == ' ' || src[after] == '\t' || src[after] == '\n') {
				return i
			}
		}
	}
	return -1
}

func hasFoldPrefix(s, p string) bool {
	if len(s) < len(p) {
		return false
	}
	for i := 0; i < len(p); i++ {
		a := s[i]
		b := p[i]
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

func isMarkupNameStart(c byte) bool {
	return (c >= 'a' && c <= 'z') || (c >= 'A' && c <= 'Z') || c == '_'
}

func isMarkupNameCont(c byte) bool {
	return isMarkupNameStart(c) || (c >= '0' && c <= '9') || c == '-' || c == ':' || c == '.'
}

func isAttrStop(c byte) bool {
	return c == ' ' || c == '\t' || c == '\n' || c == '\r' || c == '=' || c == '>' || c == '/' || c == '{'
}

func isDirectiveAttr(name string) bool {
	if strings.HasPrefix(name, "v-") || strings.HasPrefix(name, "on:") || strings.HasPrefix(name, "bind:") ||
		strings.HasPrefix(name, "use:") || strings.HasPrefix(name, "class:") || strings.HasPrefix(name, "client:") ||
		strings.HasPrefix(name, "set:") || strings.HasPrefix(name, "is:") {
		return true
	}
	switch name[0] {
	case ':', '@', '#':
		return true
	}
	return false
}

// CSS returns the CSS grammar.
func CSS() *limn.Grammar {
	cssOnce.Do(func() {
		cssGram = limn.NewGrammar("css", func(src string, e *limn.Emitter) {
			scanStylesheet(src, false, e)
		})
	})
	return cssGram
}

// SCSS returns the SCSS / Sass / Less grammar.
func SCSS() *limn.Grammar {
	scssOnce.Do(func() {
		scssGram = limn.NewGrammar("scss", func(src string, e *limn.Emitter) {
			scanStylesheet(src, true, e)
		}, "sass", "less")
	})
	return scssGram
}

func scanStylesheet(src string, scss bool, e *limn.Emitter) {
	n := len(src)
	i := 0
	braceDepth := 0

	for i < n && !e.Stopped() {
		ch := src[i]
		switch {
		case ch == ' ' || ch == '\t' || ch == '\n' || ch == '\r':
			i++
		case ch == '/' && i+1 < n && src[i+1] == '*':
			cur := limn.Cursor{Src: src, Pos: i + 2}
			cur.ScanUntil("*/")
			e.Emit(i, cur.Pos, limn.Comment)
			i = cur.Pos
		case scss && ch == '/' && i+1 < n && src[i+1] == '/':
			end := i + 2
			if nl := strings.IndexByte(src[end:], '\n'); nl >= 0 {
				end += nl
			} else {
				end = n
			}
			e.Emit(i, end, limn.Comment)
			i = end
		case ch == '"' || ch == '\'':
			cur := limn.Cursor{Src: src, Pos: i}
			cur.ScanQuoted(ch, false, false)
			e.Emit(i, cur.Pos, limn.String)
			i = cur.Pos
		case ch == '@':
			s := i
			i++
			for i < n && (isIdentByte(src[i]) || src[i] == '-') {
				i++
			}
			e.Emit(s, i, limn.Keyword)
		case scss && ch == '$':
			s := i
			i++
			for i < n && (isIdentByte(src[i]) || src[i] == '-') {
				i++
			}
			e.Emit(s, i, limn.Variable)
		case ch == '#':
			s := i
			i++
			for i < n && (isIdentByte(src[i]) || src[i] == '-') {
				i++
			}
			if braceDepth > 0 && isHexColor(src[s+1:i]) {
				e.Emit(s, i, limn.Number)
			} else {
				e.Emit(s, i, limn.Type)
			}
		case ch == '{':
			braceDepth++
			e.Emit(i, i+1, limn.Punctuation)
			i++
		case ch == '}':
			if braceDepth > 0 {
				braceDepth--
			}
			e.Emit(i, i+1, limn.Punctuation)
			i++
		case ch == '(' || ch == ')' || ch == '[' || ch == ']' || ch == ',' || ch == ';' || ch == ':':
			e.Emit(i, i+1, limn.Punctuation)
			i++
		case isDigit(ch) || (ch == '.' && i+1 < n && isDigit(src[i+1])):
			s := i
			if src[i] == '.' {
				i++
			}
			for i < n && (isDigit(src[i]) || src[i] == '.') {
				i++
			}
			for i < n && ((src[i] >= 'a' && src[i] <= 'z') || src[i] == '%') {
				i++
			}
			e.Emit(s, i, limn.Number)
		case ch == '!' && strings.HasPrefix(src[i:], "!important"):
			e.Emit(i, i+10, limn.Keyword)
			i += 10
		case ch == '.' && i+1 < n && (isIdentStartByte(src[i+1]) || src[i+1] == '-'):
			s := i
			i++
			for i < n && (isIdentByte(src[i]) || src[i] == '-') {
				i++
			}
			e.Emit(s, i, limn.Type)
		case isIdentStartByte(ch) || ch == '-':
			s := i
			i++
			for i < n && (isIdentByte(src[i]) || src[i] == '-') {
				i++
			}
			if i < n && src[i] == '(' {
				e.Emit(s, i, limn.Func)
			} else if braceDepth > 0 && lookaheadCSSColon(src, i) {
				e.Emit(s, i, limn.Property)
			} else {
				w := src[s:i]
				if w == "inherit" || w == "initial" || w == "unset" || w == "none" || w == "auto" {
					e.Emit(s, i, limn.Constant)
				}
			}
		default:
			i++
		}
	}
}

func isHexColor(s string) bool {
	switch len(s) {
	case 3, 4, 6, 8:
		for i := 0; i < len(s); i++ {
			c := s[i]
			if (c < '0' || c > '9') && (c < 'a' || c > 'f') && (c < 'A' || c > 'F') {
				return false
			}
		}
		return true
	}
	return false
}

func lookaheadCSSColon(src string, pos int) bool {
	for pos < len(src) && (src[pos] == ' ' || src[pos] == '\t') {
		pos++
	}
	return pos < len(src) && src[pos] == ':' && (pos+1 >= len(src) || src[pos+1] != ':')
}

// Markdown returns the Markdown grammar (including fenced code block embedding).
func Markdown() *limn.Grammar {
	mdOnce.Do(func() {
		mdGram = limn.NewGrammar("md", scanMarkdown, "markdown")
	})
	return mdGram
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
					e.Embed(src, bodyStart, bodyEnd, langName, limn.Plain)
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
	} else if isDigit(src[i]) {
		d := i
		for d < end && isDigit(src[d]) {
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
				}
			}
			i++
		default:
			i++
		}
	}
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
