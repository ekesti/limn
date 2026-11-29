package lang

import (
	"strings"
	"sync"

	"github.com/ekesti/limn"
	"github.com/ekesti/limn/cursor"
)

var (
	htmlOnce, xmlOnce, vueOnce, svelteOnce, astroOnce sync.Once
	htmlGram, xmlGram, vueGram, svelteGram, astroGram *limn.Grammar
)

type markupConfig struct {
	htmlMode     bool
	xmlMode      bool
	mustacheJS   bool
	braceExprJS  bool
	svelteBlocks bool
	frontmatter  bool
	directives   bool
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

func scanHTMLTag(src string, pos int, cfg markupConfig, e *limn.Emitter) int {
	n := len(src)
	if pos+1 >= n {
		return pos + 1
	}
	cur := cursor.Cursor{Src: src, Pos: pos}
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
			cur := cursor.Cursor{Src: src, Pos: i + 1}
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
				cursor.EmitCommentWithTodo(src, i, end, e)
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
