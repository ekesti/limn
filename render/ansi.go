package render

import (
	"io"
	"strconv"

	"github.com/ekesti/limn"
	"github.com/ekesti/limn/theme"
)

func ansiBytes(reg *limn.Registry, src, lang string, th *theme.Theme) *renderBuf {
	rb := renderPool.Get().(*renderBuf)
	rb.b = rb.b[:0]
	rb.toks = rb.toks[:0]
	rb.toks = limn.TokenizeAppend(rb.toks, src, reg.Lookup(lang), reg)
	rb.b = appendANSITokens(rb.b, src, rb.toks, th)
	return rb
}

func ansiTokensBytes(src string, tokens []limn.Token, th *theme.Theme) *renderBuf {
	rb := renderPool.Get().(*renderBuf)
	rb.b = rb.b[:0]
	rb.b = appendANSITokens(rb.b, src, tokens, th)
	return rb
}

// ANSI tokenizes src using reg and highlights it with 24-bit ANSI truecolor escape sequences.
func ANSI(reg *limn.Registry, src, lang string, th *theme.Theme) string {
	rb := ansiBytes(reg, src, lang, th)
	out := string(rb.b)
	putRenderBuf(rb)
	return out
}

// WriteANSI tokenizes src using reg and writes 24-bit ANSI truecolor output to w.
// Non-hex colors leave tokens uncolored.
func WriteANSI(w io.Writer, reg *limn.Registry, src, lang string, th *theme.Theme) error {
	rb := ansiBytes(reg, src, lang, th)
	_, err := w.Write(rb.b)
	putRenderBuf(rb)
	return err
}

// ANSITokens renders pre-computed tokens for src with 24-bit ANSI escape sequences.
func ANSITokens(src string, tokens []limn.Token, th *theme.Theme) string {
	rb := ansiTokensBytes(src, tokens, th)
	out := string(rb.b)
	putRenderBuf(rb)
	return out
}

// WriteANSITokens writes pre-computed tokens for src with 24-bit ANSI escape sequences to w.
func WriteANSITokens(w io.Writer, src string, tokens []limn.Token, th *theme.Theme) error {
	rb := ansiTokensBytes(src, tokens, th)
	_, err := w.Write(rb.b)
	putRenderBuf(rb)
	return err
}

func appendANSITokens(b []byte, src string, toks []limn.Token, th *theme.Theme) []byte {
	need := len(src) + len(toks)*20
	if cap(b)-len(b) < need {
		nb := make([]byte, len(b), len(b)+need)
		copy(nb, b)
		b = nb
	}
	type ansiSeq struct {
		data [20]byte
		len  uint8
	}
	var seqs [limn.KindCount]ansiSeq
	if th != nil {
		for k := limn.TokenKind(1); k < limn.TokenKind(limn.KindCount); k++ {
			seqs[k].len = appendHexANSI(seqs[k].data[:0], th.Tokens[k])
		}
	}

	for _, tok := range toks {
		seq := &seqs[tok.Kind]
		if seq.len == 0 {
			b = append(b, tok.Text(src)...)
		} else {
			b = append(b, seq.data[:seq.len]...)
			b = append(b, tok.Text(src)...)
			b = append(b, "\x1b[0m"...)
		}
	}
	return b
}

func appendHexANSI(dst []byte, color string) uint8 {
	if len(color) == 0 || color[0] != '#' {
		return 0
	}
	hex := color[1:]
	var r, g, b uint8
	switch len(hex) {
	case 3, 4:
		r0, ok1 := parseHexNibble(hex[0])
		g0, ok2 := parseHexNibble(hex[1])
		b0, ok3 := parseHexNibble(hex[2])
		if !ok1 || !ok2 || !ok3 {
			return 0
		}
		r, g, b = r0*17, g0*17, b0*17
	case 6, 8:
		r0, ok1 := parseHexByte(hex[0], hex[1])
		g0, ok2 := parseHexByte(hex[2], hex[3])
		b0, ok3 := parseHexByte(hex[4], hex[5])
		if !ok1 || !ok2 || !ok3 {
			return 0
		}
		r, g, b = r0, g0, b0
	default:
		return 0
	}

	buf := append(dst, "\x1b[38;2;"...)
	buf = strconv.AppendUint(buf, uint64(r), 10)
	buf = append(buf, ';')
	buf = strconv.AppendUint(buf, uint64(g), 10)
	buf = append(buf, ';')
	buf = strconv.AppendUint(buf, uint64(b), 10)
	buf = append(buf, 'm')
	return uint8(len(buf))
}

func parseHexNibble(c byte) (uint8, bool) {
	switch {
	case c >= '0' && c <= '9':
		return c - '0', true
	case c >= 'a' && c <= 'f':
		return c - 'a' + 10, true
	case c >= 'A' && c <= 'F':
		return c - 'A' + 10, true
	}
	return 0, false
}

func parseHexByte(hi, lo byte) (uint8, bool) {
	a, ok1 := parseHexNibble(hi)
	b, ok2 := parseHexNibble(lo)
	if !ok1 || !ok2 {
		return 0, false
	}
	return a<<4 | b, true
}
