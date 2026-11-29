package lang

import (
	"strings"

	"github.com/ekesti/limn"
	"github.com/ekesti/limn/cursor"
)

var htmlGram, xmlGram, vueGram, svelteGram, astroGram onceGrammar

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

type markupCache struct {
	js   *limn.Grammar
	ts   *limn.Grammar
	css  *limn.Grammar
	scss *limn.Grammar
	done uint8
}

func (c *markupCache) get(e *limn.Emitter, bit uint8, name string, slot **limn.Grammar) *limn.Grammar {
	if c.done&bit == 0 {
		*slot = e.Lookup(name)
		c.done |= bit
	}
	return *slot
}

func (c *markupCache) lookup(e *limn.Emitter, name string) *limn.Grammar {
	switch name {
	case "js":
		return c.get(e, 1<<0, "js", &c.js)
	case "ts":
		return c.get(e, 1<<1, "ts", &c.ts)
	case "css":
		return c.get(e, 1<<2, "css", &c.css)
	case "scss":
		return c.get(e, 1<<3, "scss", &c.scss)
	default:
		return e.Lookup(name)
	}
}

func findClosingTagFold(src string, start int, closePrefix string) int {
	n := len(src)
	pLen := len(closePrefix)
	if n <= pLen {
		return -1
	}
	limit := n - pLen
	i := start
	for i < limit {
		rel := strings.IndexByte(src[i:limit], '<')
		if rel < 0 {
			return -1
		}
		i += rel
		if src[i+1] == '/' && hasFoldPrefix(src[i:], closePrefix) {
			c := src[i+pLen]
			if c == '>' || c == ' ' || c == '\t' || c == '\n' {
				return i
			}
		}
		i++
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

func scanHTMLTag(src string, pos int, cfg markupConfig, cache *markupCache, e *limn.Emitter) int {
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
			e.Embed(src, openPos+1, exprEnd, cache.lookup(e, "js"), limn.Plain)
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
				e.Embed(src, openPos+1, exprEnd, cache.lookup(e, "js"), limn.Plain)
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
		var closeTag, subLang string
		switch {
		case strings.EqualFold(tagName, "script"):
			closeTag = "</script"
			if strings.EqualFold(langAttr, "ts") || strings.EqualFold(langAttr, "typescript") {
				subLang = "ts"
			} else {
				subLang = "js"
			}
		case strings.EqualFold(tagName, "style"):
			closeTag = "</style"
			if strings.EqualFold(langAttr, "scss") || strings.EqualFold(langAttr, "sass") || strings.EqualFold(langAttr, "less") {
				subLang = "scss"
			} else {
				subLang = "css"
			}
		}
		if closeTag != "" {
			sub := cache.lookup(e, subLang)
			bodyStart := cur.Pos
			closeStart := findClosingTagFold(src, bodyStart, closeTag)
			if closeStart >= bodyStart {
				e.Embed(src, bodyStart, closeStart, sub, limn.Plain)
				return closeStart
			}
			e.Embed(src, bodyStart, n, sub, limn.Plain)
			return n
		}
	}

	return cur.Pos
}

func scanMarkup(src string, cfg markupConfig, e *limn.Emitter) {
	n := len(src)
	i := 0
	var cache markupCache

	if cfg.frontmatter && strings.HasPrefix(src, "---") && (n == 3 || src[3] == '\n' || src[3] == '\r') {
		e.Emit(0, 3, limn.Section)
		bodyStart := 3
		if bodyStart < n && src[bodyStart] == '\r' {
			bodyStart++
		}
		if bodyStart < n && src[bodyStart] == '\n' {
			bodyStart++
		}
		ts := cache.lookup(e, "ts")
		if closeIdx := strings.Index(src[bodyStart:], "\n---"); closeIdx >= 0 {
			bodyEnd := bodyStart + closeIdx + 1
			e.Embed(src, bodyStart, bodyEnd, ts, limn.Plain)
			e.Emit(bodyEnd, bodyEnd+3, limn.Section)
			i = bodyEnd + 3
		} else {
			e.Embed(src, bodyStart, n, ts, limn.Plain)
			return
		}
	}

	for i < n && !e.Stopped() {
		ch := src[i]
		switch {
		case cfg.mustacheJS && ch == '{' && i+1 < n && src[i+1] == '{':
			e.Emit(i, i+2, limn.Punctuation)
			exprStart := i + 2
			if closeIdx := strings.Index(src[exprStart:], "}}"); closeIdx >= 0 {
				exprEnd := exprStart + closeIdx
				e.Embed(src, exprStart, exprEnd, cache.lookup(e, "js"), limn.Plain)
				e.Emit(exprEnd, exprEnd+2, limn.Punctuation)
				i = exprEnd + 2
				continue
			}
			exprEnd := n
			if tagIdx := strings.Index(src[exprStart:], "</"); tagIdx >= 0 {
				exprEnd = exprStart + tagIdx
			}
			e.Embed(src, exprStart, exprEnd, cache.lookup(e, "js"), limn.Plain)
			i = exprEnd
			continue

		case cfg.braceExprJS && ch == '{':
			cur := cursor.Cursor{Src: src, Pos: i + 1}
			closed := cur.ScanBalanced('{', '}', true)
			exprEnd := cur.Pos
			if closed {
				exprEnd--
			}
			js := cache.lookup(e, "js")
			if cfg.svelteBlocks && i+1 < exprEnd && (src[i+1] == '#' || src[i+1] == ':' || src[i+1] == '/' || src[i+1] == '@') {
				e.Emit(i, i+1, limn.Punctuation)
				kwStart := i + 1
				kwEnd := kwStart + 1
				for kwEnd < exprEnd && cursor.IsIdentCont(src[kwEnd]) {
					kwEnd++
				}
				e.Emit(kwStart, kwEnd, limn.Keyword)
				e.Embed(src, kwEnd, exprEnd, js, limn.Plain)
				if closed {
					e.Emit(exprEnd, cur.Pos, limn.Punctuation)
				}
			} else {
				e.Emit(i, i+1, limn.Punctuation)
				e.Embed(src, i+1, exprEnd, js, limn.Plain)
				if closed {
					e.Emit(exprEnd, cur.Pos, limn.Punctuation)
				}
			}
			i = cur.Pos

		case ch == '&':
			end := i + 1
			for end < n && end < i+12 && (cursor.IsIdentCont(src[end]) || src[end] == '#') {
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
			i = scanHTMLTag(src, i, cfg, &cache, e)

		default:
			i++
			if !cfg.mustacheJS && !cfg.braceExprJS {
				for i < n && src[i] != '<' && src[i] != '&' {
					i++
				}
			} else {
				for i < n && src[i] != '<' && src[i] != '&' && src[i] != '{' {
					i++
				}
			}
		}
	}
}

// HTML returns the HTML grammar.
func HTML() *limn.Grammar {
	return htmlGram.get(func() *limn.Grammar {
		return limn.NewGrammar("html", func(src string, e *limn.Emitter) {
			scanMarkup(src, markupConfig{htmlMode: true}, e)
		}, "htm")
	})
}

// XML returns the XML / SVG grammar.
func XML() *limn.Grammar {
	return xmlGram.get(func() *limn.Grammar {
		return limn.NewGrammar("xml", func(src string, e *limn.Emitter) {
			scanMarkup(src, markupConfig{xmlMode: true}, e)
		}, "svg", "plist")
	})
}

// Vue returns the Vue Single File Component grammar.
func Vue() *limn.Grammar {
	return vueGram.get(func() *limn.Grammar {
		return limn.NewGrammar("vue", func(src string, e *limn.Emitter) {
			scanMarkup(src, markupConfig{htmlMode: true, mustacheJS: true, directives: true}, e)
		})
	})
}

// Svelte returns the Svelte component grammar.
func Svelte() *limn.Grammar {
	return svelteGram.get(func() *limn.Grammar {
		return limn.NewGrammar("svelte", func(src string, e *limn.Emitter) {
			scanMarkup(src, markupConfig{htmlMode: true, braceExprJS: true, svelteBlocks: true, directives: true}, e)
		})
	})
}

// Astro returns the Astro component grammar.
func Astro() *limn.Grammar {
	return astroGram.get(func() *limn.Grammar {
		return limn.NewGrammar("astro", func(src string, e *limn.Emitter) {
			scanMarkup(src, markupConfig{htmlMode: true, braceExprJS: true, frontmatter: true, directives: true}, e)
		})
	})
}
