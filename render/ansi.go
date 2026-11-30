package render

import (
	"io"
	"strconv"

	"github.com/ekesti/limn"
	"github.com/ekesti/limn/theme"
)

// ANSIOptions configures an ANSIRenderer.
type ANSIOptions struct {
	Theme          *theme.Theme
	ItalicComments bool
}

// ANSIRenderer formats syntax tokens or source code with 24-bit ANSI truecolor escapes.
// It precomputes per-token escape sequences once and is safe for concurrent use.
type ANSIRenderer struct {
	seqs [limn.KindCount]string
}

// NewANSI constructs a reusable ANSIRenderer from opts.
func NewANSI(opts ANSIOptions) *ANSIRenderer {
	r := &ANSIRenderer{}
	var buf [32]byte
	for k := limn.TokenKind(1); k < limn.TokenKind(limn.KindCount); k++ {
		italic := opts.ItalicComments && k == limn.Comment
		var col string
		if opts.Theme != nil {
			col = opts.Theme.Tokens[k]
		}
		n := formatANSI(buf[:0], col, italic)
		if n > 0 {
			r.seqs[k] = string(buf[:n])
		}
	}
	return r
}

func (r *ANSIRenderer) highlightBuf(reg *limn.Registry, src, lang string) *renderBuf {
	rb := renderPool.Get().(*renderBuf)
	rb.b = rb.b[:0]
	rb.toks = rb.toks[:0]
	rb.toks = limn.TokenizeAppend(rb.toks, src, reg.Lookup(lang), reg)
	rb.b = r.appendTokens(rb.b, src, rb.toks)
	return rb
}

func (r *ANSIRenderer) renderBuf(src string, tokens []limn.Token) *renderBuf {
	rb := renderPool.Get().(*renderBuf)
	rb.b = rb.b[:0]
	rb.b = r.appendTokens(rb.b, src, tokens)
	return rb
}

// Highlight tokenizes src using reg and returns 24-bit ANSI truecolor output.
func (r *ANSIRenderer) Highlight(reg *limn.Registry, src, lang string) string {
	rb := r.highlightBuf(reg, src, lang)
	out := string(rb.b)
	putRenderBuf(rb)
	return out
}

// WriteHighlight tokenizes src using reg and writes 24-bit ANSI truecolor output to w.
func (r *ANSIRenderer) WriteHighlight(w io.Writer, reg *limn.Registry, src, lang string) error {
	rb := r.highlightBuf(reg, src, lang)
	_, err := w.Write(rb.b)
	putRenderBuf(rb)
	return err
}

// Render formats pre-computed tokens for src with 24-bit ANSI escape sequences.
func (r *ANSIRenderer) Render(src string, tokens []limn.Token) string {
	rb := r.renderBuf(src, tokens)
	out := string(rb.b)
	putRenderBuf(rb)
	return out
}

// Write formats pre-computed tokens for src and writes 24-bit ANSI output to w.
func (r *ANSIRenderer) Write(w io.Writer, src string, tokens []limn.Token) error {
	rb := r.renderBuf(src, tokens)
	_, err := w.Write(rb.b)
	putRenderBuf(rb)
	return err
}

func (r *ANSIRenderer) appendTokens(b []byte, src string, toks []limn.Token) []byte {
	need := len(src) + len(toks)*20
	if cap(b)-len(b) < need {
		nb := make([]byte, len(b), len(b)+need)
		copy(nb, b)
		b = nb
	}
	for _, tok := range toks {
		seq := r.seqs[tok.Kind]
		if seq == "" {
			b = append(b, tok.Text(src)...)
		} else {
			b = append(b, seq...)
			b = append(b, tok.Text(src)...)
			b = append(b, "\x1b[0m"...)
		}
	}
	return b
}

func formatANSI(dst []byte, color string, italic bool) int {
	r, g, b, ok := parseHexRGB(color)
	if !ok {
		if italic {
			buf := append(dst, "\x1b[3m"...)
			return len(buf)
		}
		return 0
	}
	var buf []byte
	if italic {
		buf = append(dst, "\x1b[3;38;2;"...)
	} else {
		buf = append(dst, "\x1b[38;2;"...)
	}
	buf = strconv.AppendUint(buf, uint64(r), 10)
	buf = append(buf, ';')
	buf = strconv.AppendUint(buf, uint64(g), 10)
	buf = append(buf, ';')
	buf = strconv.AppendUint(buf, uint64(b), 10)
	buf = append(buf, 'm')
	return len(buf)
}

func parseHexRGB(color string) (r, g, b uint8, ok bool) {
	if len(color) == 0 || color[0] != '#' {
		return 0, 0, 0, false
	}
	hex := color[1:]
	switch len(hex) {
	case 3, 4:
		r0, ok1 := parseHexNibble(hex[0])
		g0, ok2 := parseHexNibble(hex[1])
		b0, ok3 := parseHexNibble(hex[2])
		if !ok1 || !ok2 || !ok3 {
			return 0, 0, 0, false
		}
		return r0 * 17, g0 * 17, b0 * 17, true
	case 6, 8:
		r0, ok1 := parseHexByte(hex[0], hex[1])
		g0, ok2 := parseHexByte(hex[2], hex[3])
		b0, ok3 := parseHexByte(hex[4], hex[5])
		if !ok1 || !ok2 || !ok3 {
			return 0, 0, 0, false
		}
		return r0, g0, b0, true
	default:
		return 0, 0, 0, false
	}
}

func parseHexNibble(c byte) (uint8, bool) {
	switch {
	case c >= '0' && c <= '9':
		return c - '0', true
	case c >= 'a' && c <= 'f':
		return c - 'a' + 10, true
	case c >= 'A' && c <= 'F':
		return c - 'A' + 10, true
	default:
		return 0, false
	}
}

func parseHexByte(hi, lo byte) (uint8, bool) {
	a, ok1 := parseHexNibble(hi)
	b, ok2 := parseHexNibble(lo)
	if !ok1 || !ok2 {
		return 0, false
	}
	return a<<4 | b, true
}
