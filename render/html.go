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

const defaultFont = "normal 15px ui-monospace,SFMono-Regular,Menlo,Monaco,Consolas,monospace"

// HTMLOptions configures HTML rendering in HTML, WriteHTML, HTMLTokens, and WriteHTMLTokens.
type HTMLOptions struct {
	Lang            string
	Theme           *theme.Theme
	Classes         bool
	ClassPrefix     string // defaults to "limn"
	Inline          bool
	HideLineNumbers bool // omits line numbers in multiline blocks when true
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

func htmlBytes(reg *limn.Registry, src string, opts HTMLOptions) *renderBuf {
	rb := renderPool.Get().(*renderBuf)
	rb.b = rb.b[:0]
	rb.toks = rb.toks[:0]
	rb.toks = limn.TokenizeAppend(rb.toks, src, reg.Lookup(opts.Lang), reg)
	rb.b = appendHTMLTokens(rb.b, src, rb.toks, opts)
	return rb
}

func htmlTokensBytes(src string, tokens []limn.Token, opts HTMLOptions) *renderBuf {
	rb := renderPool.Get().(*renderBuf)
	rb.b = rb.b[:0]
	rb.b = appendHTMLTokens(rb.b, src, tokens, opts)
	return rb
}

// HTML tokenizes src using reg and returns self-contained HTML markup.
func HTML(reg *limn.Registry, src string, opts HTMLOptions) string {
	rb := htmlBytes(reg, src, opts)
	out := string(rb.b)
	putRenderBuf(rb)
	return out
}

// WriteHTML tokenizes src using reg and writes HTML markup to w.
func WriteHTML(w io.Writer, reg *limn.Registry, src string, opts HTMLOptions) error {
	rb := htmlBytes(reg, src, opts)
	_, err := w.Write(rb.b)
	putRenderBuf(rb)
	return err
}

// HTMLTokens renders pre-computed tokens for src as self-contained HTML markup.
func HTMLTokens(src string, tokens []limn.Token, opts HTMLOptions) string {
	rb := htmlTokensBytes(src, tokens, opts)
	out := string(rb.b)
	putRenderBuf(rb)
	return out
}

// WriteHTMLTokens writes pre-computed tokens for src as HTML markup to w.
func WriteHTMLTokens(w io.Writer, src string, tokens []limn.Token, opts HTMLOptions) error {
	rb := htmlTokensBytes(src, tokens, opts)
	_, err := w.Write(rb.b)
	putRenderBuf(rb)
	return err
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

type htmlOpenTag struct {
	data [128]byte
	len  uint8
}

func appendHTMLTokens(b []byte, src string, toks []limn.Token, opts HTMLOptions) []byte {
	need := len(src)*3 + len(toks)*36 + 512
	if cap(b)-len(b) < need {
		nb := make([]byte, len(b), len(b)+need)
		copy(nb, b)
		b = nb
	}
	lang := opts.Lang
	if lang == "" {
		lang = "plain"
	}
	prefix := opts.ClassPrefix
	if prefix == "" {
		prefix = "limn"
	}
	multiline := !opts.Inline && strings.IndexByte(src, '\n') >= 0
	lineNumbers := !opts.HideLineNumbers

	mode := "oneline"
	tag := "div"
	if opts.Inline {
		mode = "inline"
		tag = "code"
	} else if multiline {
		mode = "multiline"
	}

	var openTags [limn.KindCount]htmlOpenTag
	var overflowTags [limn.KindCount]string
	buildOpenTags(prefix, opts, &openTags, &overflowTags)

	b = append(b, '<')
	b = append(b, tag...)
	b = append(b, ` class="`...)
	b = append(b, prefix...)
	b = append(b, ' ')
	b = append(b, prefix...)
	b = append(b, `-lang-`...)
	b = appendEscapedAttr(b, lang)
	b = append(b, ' ')
	b = append(b, prefix...)
	b = append(b, '-')
	b = append(b, mode...)
	b = append(b, `" data-lang="`...)
	b = appendEscapedAttr(b, lang)
	b = append(b, '"')
	if !opts.Classes {
		b = append(b, ` style="`...)
		b = appendBlockStyle(b, opts, mode)
		b = append(b, '"')
	}
	b = append(b, '>')

	if multiline {
		if opts.Classes {
			b = append(b, `<div class="`...)
			b = append(b, prefix...)
			b = append(b, `-scroll">`...)
		} else {
			b = append(b, `<div style="display:flex;overflow:auto">`...)
		}
		if lineNumbers {
			lineCount := strings.Count(src, "\n") + 1
			b = appendGutter(b, lineCount, prefix, opts)
		}
		if opts.Classes {
			b = append(b, `<div class="`...)
			b = append(b, prefix...)
			b = append(b, `-code">`...)
		} else {
			b = append(b, `<div style="flex:1;outline:none">`...)
		}
	}

	for _, tok := range toks {
		text := tok.Text(src)
		if tok.Kind == limn.Plain {
			b = appendEscapedHTML(b, text)
			continue
		}
		ot := &openTags[tok.Kind]
		if ot.len > 0 {
			b = append(b, ot.data[:ot.len]...)
			b = appendEscapedHTML(b, text)
			b = append(b, `</span>`...)
			continue
		}
		if ov := overflowTags[tok.Kind]; ov != "" {
			b = append(b, ov...)
			b = appendEscapedHTML(b, text)
			b = append(b, `</span>`...)
			continue
		}
		b = appendEscapedHTML(b, text)
	}

	if multiline {
		b = append(b, `</div></div>`...)
	}
	b = append(b, `</`...)
	b = append(b, tag...)
	b = append(b, '>')
	return b
}

func buildOpenTags(prefix string, opts HTMLOptions, out *[limn.KindCount]htmlOpenTag, overflow *[limn.KindCount]string) {
	var cols theme.Palette
	if !opts.Classes && opts.Theme != nil {
		cols = opts.Theme.Tokens
	}

	var tmp [160]byte
	for k := limn.TokenKind(1); k < limn.TokenKind(limn.KindCount); k++ {
		buf := tmp[:0]
		if opts.Classes {
			buf = append(buf, `<span class="`...)
			buf = append(buf, prefix...)
			buf = append(buf, '-')
			buf = append(buf, k.String()...)
			buf = append(buf, `">`...)
		} else {
			col := cols[k]
			if col == "" && k != limn.Comment {
				continue
			}
			buf = append(buf, `<span style="`...)
			if col != "" {
				buf = append(buf, `color:`...)
				buf = append(buf, col...)
				if k == limn.Comment {
					buf = append(buf, `;font-style:italic`...)
				}
			} else {
				buf = append(buf, `font-style:italic`...)
			}
			buf = append(buf, `">`...)
		}
		if len(buf) <= len(out[k].data) {
			copy(out[k].data[:], buf)
			out[k].len = uint8(len(buf))
		} else {
			overflow[k] = string(buf)
		}
	}
}

func appendBlockStyle(b []byte, opts HTMLOptions, mode string) []byte {
	b = append(b, `white-space:pre;box-sizing:border-box;max-width:min(100%,100vw);font:`...)
	b = append(b, defaultFont...)
	b = append(b, `;line-height:1.5;`...)

	if opts.Theme != nil {
		if opts.Theme.Scheme != "" {
			b = append(b, `color-scheme:`...)
			b = append(b, string(opts.Theme.Scheme)...)
			b = append(b, ';')
		}
		if opts.Theme.Bg != "" {
			b = append(b, `background:`...)
			b = append(b, opts.Theme.Bg...)
			b = append(b, ';')
		}
		if opts.Theme.Fg != "" {
			b = append(b, `color:`...)
			b = append(b, opts.Theme.Fg...)
			b = append(b, ';')
		}
	}

	switch mode {
	case "inline":
		b = append(b, `display:inline-block;margin:0;padding:2px 5px;border-radius:5px`...)
	case "oneline":
		b = append(b, `margin:10px 0;padding:12px 10px;border-radius:10px`...)
	default:
		b = append(b, `margin:10px 0;padding:20px 16px;border-radius:10px`...)
	}
	return b
}

func appendGutter(b []byte, lines int, prefix string, opts HTMLOptions) []byte {
	b = append(b, `<div class="`...)
	b = append(b, prefix...)
	b = append(b, `-numbers"`...)
	if !opts.Classes {
		b = append(b, ` style="padding-left:5px;padding-right:12px;text-align:right;opacity:0.5;user-select:none;color:`...)
		var col string
		if opts.Theme != nil {
			col = themeNumColor(opts.Theme)
		}
		if col != "" {
			b = append(b, col...)
		} else {
			b = append(b, `inherit`...)
		}
		b = append(b, '"')
	}
	b = append(b, '>')
	for i := 1; i <= lines; i++ {
		b = append(b, `<div>`...)
		b = strconv.AppendInt(b, int64(i), 10)
		b = append(b, `</div>`...)
	}
	b = append(b, `</div>`...)
	return b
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
		if col == "" && k != limn.Comment {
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
		if k == limn.Comment {
			b.WriteString(" font-style: italic;")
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

func themeNumColor(t *theme.Theme) string {
	if t.Numbers != "" {
		return t.Numbers
	}
	return t.Tokens[limn.Comment]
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
