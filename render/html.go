// Package render provides HTML and 24-bit ANSI terminal output renderers for limn.
package render

import (
	"io"
	"strconv"
	"strings"
	"sync"

	"github.com/ekesti/limn"
	"github.com/ekesti/limn/theme"
)

// HTMLWrapper selects the outer element emitted by HTMLRenderer.
type HTMLWrapper uint8

const (
	// WrapperPre emits a semantic <pre><code>...</code></pre> block (default).
	WrapperPre HTMLWrapper = iota
	// WrapperCode emits an inline <code>...</code> element.
	WrapperCode
	// WrapperNone emits only inner <span> tokens with no outer wrapper.
	WrapperNone
)

// HTMLOptions configures an HTMLRenderer.
type HTMLOptions struct {
	Theme       *theme.Theme
	Classes     bool
	ClassPrefix string // defaults to "limn"
	Wrapper     HTMLWrapper
	LineNumbers bool // includes a line-number gutter in WrapperPre mode
}

const noMergeGroup uint8 = 0xff

// HTMLRenderer formats syntax tokens or source code as HTML.
// It precomputes per-token tags once and is safe for concurrent use.
type HTMLRenderer struct {
	prefix      string
	classes     bool
	wrapper     HTMLWrapper
	lineNumbers bool
	openTags    [limn.KindCount]string
	mergeGroups [limn.KindCount]uint8
	blockStyle  string
	gutterStyle string
}

// NewHTML constructs a reusable HTMLRenderer from opts.
func NewHTML(opts HTMLOptions) *HTMLRenderer {
	prefix := opts.ClassPrefix
	if prefix == "" {
		prefix = "limn"
	}
	r := &HTMLRenderer{
		prefix:      prefix,
		classes:     opts.Classes,
		wrapper:     opts.Wrapper,
		lineNumbers: opts.LineNumbers && opts.Wrapper == WrapperPre,
	}
	buildOpenTags(&r.openTags, &r.mergeGroups, prefix, opts.Classes, opts.Theme)
	if !opts.Classes && opts.Wrapper != WrapperNone {
		r.blockStyle = buildBlockStyle(opts.Theme, opts.Wrapper, r.lineNumbers)
		if r.lineNumbers {
			r.gutterStyle = buildGutterStyle(opts.Theme)
		}
	}
	return r
}

type renderBuf struct {
	b    []byte
	toks []limn.Token
}

var renderPool = sync.Pool{
	New: func() any {
		return &renderBuf{
			b:    make([]byte, 0, 4096),
			toks: make([]limn.Token, 0, 256),
		}
	},
}

func putRenderBuf(rb *renderBuf) {
	if cap(rb.b) > 256*1024 {
		rb.b = make([]byte, 0, 4096)
	}
	if cap(rb.toks) > 16384 {
		rb.toks = make([]limn.Token, 0, 256)
	}
	renderPool.Put(rb)
}

func (r *HTMLRenderer) highlightBuf(reg *limn.Registry, src, lang string) *renderBuf {
	rb := renderPool.Get().(*renderBuf)
	rb.toks = limn.TokenizeAppend(rb.toks[:0], src, reg.Lookup(lang), reg)
	rb.b = r.appendTokens(rb.b[:0], src, rb.toks, lang)
	return rb
}

func (r *HTMLRenderer) renderBuf(src string, tokens []limn.Token) *renderBuf {
	rb := renderPool.Get().(*renderBuf)
	rb.b = r.appendTokens(rb.b[:0], src, tokens, "")
	return rb
}

func (r *HTMLRenderer) appendTokens(b []byte, src string, tokens []limn.Token, lang string) []byte {
	b = ensureCap(b, len(src)*3+len(tokens)*36+256)
	b = r.appendBegin(b, src, lang)
	w := htmlWriter{r: r, src: src, esc: newHTMLEscaper(src)}
	for _, tok := range tokens {
		b = w.writeToken(b, tok)
	}
	b = w.flush(b)
	return r.appendEnd(b)
}

func ensureCap(b []byte, need int) []byte {
	if cap(b)-len(b) < need {
		nb := make([]byte, len(b), len(b)+need)
		copy(nb, b)
		return nb
	}
	return b
}

// Highlight tokenizes src using reg and returns HTML markup.
func (r *HTMLRenderer) Highlight(reg *limn.Registry, src, lang string) string {
	rb := r.highlightBuf(reg, src, lang)
	out := string(rb.b)
	putRenderBuf(rb)
	return out
}

// WriteHighlight tokenizes src using reg and writes HTML markup to w.
func (r *HTMLRenderer) WriteHighlight(w io.Writer, reg *limn.Registry, src, lang string) error {
	rb := r.highlightBuf(reg, src, lang)
	_, err := w.Write(rb.b)
	putRenderBuf(rb)
	return err
}

// Render formats pre-computed tokens for src as HTML markup.
func (r *HTMLRenderer) Render(src string, tokens []limn.Token) string {
	rb := r.renderBuf(src, tokens)
	out := string(rb.b)
	putRenderBuf(rb)
	return out
}

// Write formats pre-computed tokens for src and writes HTML markup to w.
func (r *HTMLRenderer) Write(w io.Writer, src string, tokens []limn.Token) error {
	rb := r.renderBuf(src, tokens)
	_, err := w.Write(rb.b)
	putRenderBuf(rb)
	return err
}

func (r *HTMLRenderer) appendBegin(b []byte, src, lang string) []byte {
	if r.wrapper == WrapperNone {
		return b
	}
	tag := "pre"
	if r.wrapper == WrapperCode {
		tag = "code"
	}
	b = append(b, '<')
	b = append(b, tag...)
	b = append(b, ` class="`...)
	b = append(b, r.prefix...)
	if lang != "" {
		b = append(b, ' ')
		b = append(b, r.prefix...)
		b = append(b, "-lang-"...)
		b = appendEscapedAttr(b, lang)
	}
	if r.lineNumbers {
		b = append(b, ' ')
		b = append(b, r.prefix...)
		b = append(b, "-numbered"...)
	}
	b = append(b, '"')
	if lang != "" {
		b = append(b, ` data-lang="`...)
		b = appendEscapedAttr(b, lang)
		b = append(b, '"')
	}
	if r.blockStyle != "" {
		b = append(b, ` style="`...)
		b = append(b, r.blockStyle...)
		b = append(b, '"')
	}
	b = append(b, '>')

	if r.wrapper == WrapperPre {
		if r.lineNumbers {
			lines := 1 + strings.Count(src, "\n")
			b = r.appendGutter(b, lines)
		}
		b = append(b, "<code>"...)
	}
	return b
}

type htmlWriter struct {
	r         *HTMLRenderer
	src       string
	esc       htmlEscaper
	openGroup uint8
	wsStart   int
	wsEnd     int
}

func (w *htmlWriter) writeToken(b []byte, tok limn.Token) []byte {
	start, end := int(tok.Start), int(tok.End)
	if start >= end {
		return b
	}
	group := w.r.mergeGroups[tok.Kind]
	if group == 0 {
		if w.openGroup != 0 && isHspace(w.src[start:end]) {
			if w.wsStart == w.wsEnd {
				w.wsStart, w.wsEnd = start, end
				return b
			}
			if w.wsEnd == start {
				w.wsEnd = end
				return b
			}
		}
		b = w.flush(b)
		return w.appendText(b, start, end)
	}
	if group == w.openGroup {
		if w.wsStart < w.wsEnd {
			b = append(b, w.src[w.wsStart:w.wsEnd]...)
			w.wsStart, w.wsEnd = 0, 0
		}
		return w.appendText(b, start, end)
	}
	b = w.flush(b)
	b = append(b, w.r.openTags[tok.Kind]...)
	b = w.appendText(b, start, end)
	if group == noMergeGroup {
		return append(b, "</span>"...)
	}
	w.openGroup = group
	return b
}

func (w *htmlWriter) flush(b []byte) []byte {
	if w.openGroup == 0 {
		return b
	}
	b = append(b, "</span>"...)
	if w.wsStart < w.wsEnd {
		b = append(b, w.src[w.wsStart:w.wsEnd]...)
		w.wsStart, w.wsEnd = 0, 0
	}
	w.openGroup = 0
	return b
}

func (w *htmlWriter) appendText(b []byte, start, end int) []byte {
	text := w.src[start:end]
	if w.esc.isClean(start, end) {
		return append(b, text...)
	}
	b = appendEscapedHTML(b, text)
	w.esc.advancePast(w.src, start, end)
	return b
}

func isHspace(s string) bool {
	if len(s) == 0 {
		return false
	}
	for i := 0; i < len(s); i++ {
		if s[i] != ' ' && s[i] != '\t' {
			return false
		}
	}
	return true
}

func (r *HTMLRenderer) appendEnd(b []byte) []byte {
	switch r.wrapper {
	case WrapperPre:
		return append(b, "</code></pre>"...)
	case WrapperCode:
		return append(b, "</code>"...)
	case WrapperNone:
		return b
	}
	return b
}

func (r *HTMLRenderer) appendGutter(b []byte, lines int) []byte {
	b = append(b, `<span class="`...)
	b = append(b, r.prefix...)
	b = append(b, `-numbers" aria-hidden="true"`...)
	if r.gutterStyle != "" {
		b = append(b, ` style="`...)
		b = append(b, r.gutterStyle...)
		b = append(b, '"')
	}
	b = append(b, '>')
	for i := 1; i <= lines; i++ {
		if i > 1 {
			b = append(b, '\n')
		}
		b = strconv.AppendInt(b, int64(i), 10)
	}
	return append(b, "</span>"...)
}

func buildOpenTags(dst *[limn.KindCount]string, groups *[limn.KindCount]uint8, prefix string, classes bool, th *theme.Theme) {
	for k := limn.TokenKind(1); k < limn.TokenKind(limn.KindCount); k++ {
		if classes {
			dst[k] = `<span class="` + prefix + `-` + k.String() + `">`
			groups[k] = uint8(k)
			continue
		}
		var col string
		var style theme.Style
		if th != nil {
			col = th.Tokens[k]
			style = th.Styles[k]
		}
		if col == "" && style == 0 {
			continue
		}
		var b strings.Builder
		b.WriteString(`<span style="`)
		first := true
		add := func(decl string) {
			if !first {
				b.WriteByte(';')
			}
			b.WriteString(decl)
			first = false
		}
		if col != "" {
			add("color:" + col)
		}
		if style&theme.StyleBold != 0 {
			add("font-weight:bold")
		}
		if style&theme.StyleItalic != 0 {
			add("font-style:italic")
		}
		if style&theme.StyleUnderline != 0 {
			add("text-decoration:underline")
		}
		b.WriteString(`">`)
		tag := b.String()
		dst[k] = tag
		if style&theme.StyleUnderline != 0 {
			groups[k] = noMergeGroup
			continue
		}
		grp := uint8(k)
		for j := limn.TokenKind(1); j < k; j++ {
			if groups[j] != 0 && groups[j] != noMergeGroup && dst[j] == tag {
				grp = groups[j]
				break
			}
		}
		groups[k] = grp
	}
}

func buildBlockStyle(th *theme.Theme, wrapper HTMLWrapper, lineNumbers bool) string {
	var b strings.Builder
	add := func(decl string) {
		if b.Len() > 0 {
			b.WriteByte(';')
		}
		b.WriteString(decl)
	}
	if wrapper == WrapperPre {
		if lineNumbers {
			add("display:flex")
		}
		add("white-space:pre")
		add("overflow:auto")
	}
	if th != nil {
		if th.Scheme != "" {
			add("color-scheme:" + string(th.Scheme))
		}
		if th.Bg != "" {
			add("background:" + th.Bg)
		}
		if th.Fg != "" {
			add("color:" + th.Fg)
		}
	}
	return b.String()
}

func buildGutterStyle(th *theme.Theme) string {
	s := "padding-right:1em;text-align:right;user-select:none"
	if th != nil {
		if col := themeNumColor(th); col != "" {
			s += ";color:" + col
		}
	}
	return s
}

// CSS generates stylesheet rules for th matching HTML rendered with Classes: true.
// If prefix is empty, it defaults to "limn".
func CSS(th *theme.Theme, prefix string) string {
	if th == nil {
		return ""
	}
	if prefix == "" {
		prefix = "limn"
	}
	var b strings.Builder
	b.Grow(768)

	if th.Scheme != "" || th.Bg != "" || th.Fg != "" {
		b.WriteByte('.')
		b.WriteString(prefix)
		b.WriteString(" {")
		if th.Scheme != "" {
			b.WriteString(" color-scheme: ")
			b.WriteString(string(th.Scheme))
			b.WriteByte(';')
		}
		if th.Bg != "" {
			b.WriteString(" background: ")
			b.WriteString(th.Bg)
			b.WriteByte(';')
		}
		if th.Fg != "" {
			b.WriteString(" color: ")
			b.WriteString(th.Fg)
			b.WriteByte(';')
		}
		b.WriteString(" }\n")
	}

	if num := themeNumColor(th); num != "" {
		b.WriteByte('.')
		b.WriteString(prefix)
		b.WriteString("-numbers { color: ")
		b.WriteString(num)
		b.WriteString("; }\n")
	}

	for k := limn.TokenKind(1); k < limn.TokenKind(limn.KindCount); k++ {
		col := th.Tokens[k]
		style := th.Styles[k]
		if col == "" && style == 0 {
			continue
		}
		b.WriteByte('.')
		b.WriteString(prefix)
		b.WriteByte('-')
		b.WriteString(k.String())
		b.WriteString(" {")
		if col != "" {
			b.WriteString(" color: ")
			b.WriteString(col)
			b.WriteByte(';')
		}
		if style&theme.StyleBold != 0 {
			b.WriteString(" font-weight: bold;")
		}
		if style&theme.StyleItalic != 0 {
			b.WriteString(" font-style: italic;")
		}
		if style&theme.StyleUnderline != 0 {
			b.WriteString(" text-decoration: underline;")
		}
		b.WriteString(" }\n")
	}

	return b.String()
}

// CSSVars generates --<prefix>-* CSS custom property declarations for th,
// suitable for embedding inside :root { ... } or a theme scope selector such as .dark { ... }.
// If prefix is empty, it defaults to "limn".
func CSSVars(th *theme.Theme, prefix string) string {
	if th == nil {
		return ""
	}
	if prefix == "" {
		prefix = "limn"
	}
	var b strings.Builder
	b.Grow(512)

	if th.Bg != "" {
		b.WriteString("--")
		b.WriteString(prefix)
		b.WriteString("-bg: ")
		b.WriteString(th.Bg)
		b.WriteString(";\n")
	}
	if th.Fg != "" {
		b.WriteString("--")
		b.WriteString(prefix)
		b.WriteString("-fg: ")
		b.WriteString(th.Fg)
		b.WriteString(";\n")
	}
	if num := themeNumColor(th); num != "" {
		b.WriteString("--")
		b.WriteString(prefix)
		b.WriteString("-numbers: ")
		b.WriteString(num)
		b.WriteString(";\n")
	}
	for k := limn.TokenKind(1); k < limn.TokenKind(limn.KindCount); k++ {
		col := th.Tokens[k]
		if col == "" {
			continue
		}
		b.WriteString("--")
		b.WriteString(prefix)
		b.WriteByte('-')
		b.WriteString(k.String())
		b.WriteString(": ")
		b.WriteString(col)
		b.WriteString(";\n")
	}
	return b.String()
}

// CSSVarRules generates stylesheet rules referencing --<prefix>-* CSS custom
// properties emitted by CSSVars, matching HTML rendered with Classes: true.
// If prefix is empty, it defaults to "limn".
func CSSVarRules(prefix string) string {
	if prefix == "" {
		prefix = "limn"
	}
	var b strings.Builder
	b.Grow(1024)
	b.WriteByte('.')
	b.WriteString(prefix)
	b.WriteString(" { background: var(--")
	b.WriteString(prefix)
	b.WriteString("-bg); color: var(--")
	b.WriteString(prefix)
	b.WriteString("-fg); }\n.")
	b.WriteString(prefix)
	b.WriteString("-numbers { color: var(--")
	b.WriteString(prefix)
	b.WriteString("-numbers); }\n")
	for k := limn.TokenKind(1); k < limn.TokenKind(limn.KindCount); k++ {
		name := k.String()
		b.WriteByte('.')
		b.WriteString(prefix)
		b.WriteByte('-')
		b.WriteString(name)
		b.WriteString(" { color: var(--")
		b.WriteString(prefix)
		b.WriteByte('-')
		b.WriteString(name)
		if k == limn.Comment {
			b.WriteString("); font-style: italic; }\n")
		} else {
			b.WriteString("); }\n")
		}
	}
	return b.String()
}

func themeNumColor(t *theme.Theme) string {
	if t.Numbers != "" {
		return t.Numbers
	}
	return t.Tokens[limn.Comment]
}

type htmlEscaper struct {
	pos  int
	amp  int
	lt   int
	gt   int
	next int
}

func indexByteFrom(s string, from int, b byte) int {
	if from >= len(s) {
		return len(s)
	}
	if i := strings.IndexByte(s[from:], b); i >= 0 {
		return from + i
	}
	return len(s)
}

func newHTMLEscaper(src string) htmlEscaper {
	amp := indexByteFrom(src, 0, '&')
	lt := indexByteFrom(src, 0, '<')
	gt := indexByteFrom(src, 0, '>')
	return htmlEscaper{
		amp:  amp,
		lt:   lt,
		gt:   gt,
		next: min(amp, min(lt, gt)),
	}
}

func (e *htmlEscaper) isClean(start, end int) bool {
	return start >= e.pos && end <= e.next
}

func (e *htmlEscaper) advancePast(src string, start, end int) {
	if start < e.pos {
		return
	}
	e.pos = end
	if e.amp < end {
		e.amp = indexByteFrom(src, end, '&')
	}
	if e.lt < end {
		e.lt = indexByteFrom(src, end, '<')
	}
	if e.gt < end {
		e.gt = indexByteFrom(src, end, '>')
	}
	e.next = min(e.amp, min(e.lt, e.gt))
}

func appendEscapedHTML(dst []byte, s string) []byte {
	last := 0
	for i := 0; i < len(s); i++ {
		c := s[i]
		if c > '>' {
			continue
		}
		var rep string
		switch c {
		case '&':
			rep = "&amp;"
		case '<':
			rep = "&lt;"
		case '>':
			rep = "&gt;"
		default:
			continue
		}
		dst = append(dst, s[last:i]...)
		dst = append(dst, rep...)
		last = i + 1
	}
	return append(dst, s[last:]...)
}

func appendEscapedAttr(dst []byte, s string) []byte {
	for i := 0; i < len(s); i++ {
		switch s[i] {
		case '&':
			dst = append(dst, "&amp;"...)
		case '<':
			dst = append(dst, "&lt;"...)
		case '>':
			dst = append(dst, "&gt;"...)
		case '"':
			dst = append(dst, "&#34;"...)
		default:
			dst = append(dst, s[i])
		}
	}
	return dst
}
