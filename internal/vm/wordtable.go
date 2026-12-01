package vm

import (
	"strings"

	"github.com/ekesti/limn"
)

type wordSlot struct {
	tag  uint32
	off  uint16
	kind limn.TokenKind
}

// wordTable is a compact, pointer-free (noscan) open-addressed lookup table for
// language keywords, types, and constants.
type wordTable struct {
	blob     string
	slots    []wordSlot
	mask     uint32
	lenMask  [256]uint32
	maxLen   uint
	minFirst byte
	maxFirst byte
	foldCase bool
}

func newWordTable(foldCase bool, groups ...WordGroupSpec) wordTable {
	type entry struct {
		word string
		kind limn.TokenKind
	}
	var entries []entry
	seen := make(map[string]int)

	for _, g := range groups {
		if g.Kind == limn.Plain || g.Words == "" {
			continue
		}
		for _, w := range strings.Fields(g.Words) {
			if foldCase {
				w = asciiToLowerString(w)
			}
			if idx, ok := seen[w]; ok {
				entries[idx].kind = g.Kind
				continue
			}
			seen[w] = len(entries)
			entries = append(entries, entry{word: w, kind: g.Kind})
		}
	}

	if len(entries) == 0 {
		return wordTable{minFirst: 255, foldCase: foldCase}
	}

	// Size power-of-two table at <= 40% load factor for short probe chains.
	size := 16
	for size < len(entries)*5/2 {
		size <<= 1
	}

	var sb strings.Builder
	slots := make([]wordSlot, size)
	mask := uint32(size - 1)
	var lenMask [256]uint32
	maxLen := uint(0)
	minFirst := byte(255)
	maxFirst := byte(0)

	for _, e := range entries {
		if len(e.word) > 255 || sb.Len()+len(e.word) > 65535 {
			continue
		}
		off := uint16(sb.Len())
		sb.WriteString(e.word)
		n := uint8(len(e.word))
		if uint(n) > maxLen {
			maxLen = uint(n)
		}
		c0 := e.word[0]
		bit := uint32(1)
		if n < 32 {
			bit = 1 << uint(n)
		}
		lenMask[c0] |= bit
		if c0 < minFirst {
			minFirst = c0
		}
		if c0 > maxFirst {
			maxFirst = c0
		}
		if foldCase && c0 >= 'a' && c0 <= 'z' {
			up := c0 - ('a' - 'A')
			lenMask[up] |= bit
			if up < minFirst {
				minFirst = up
			}
			if up > maxFirst {
				maxFirst = up
			}
		}

		tag := wordTag(e.word, false)
		idx := mixWordTag(tag) & mask
		for slots[idx].tag != 0 {
			idx = (idx + 1) & mask
		}
		slots[idx] = wordSlot{
			tag:  tag,
			off:  off,
			kind: e.kind,
		}
	}

	return wordTable{
		blob:     sb.String(),
		slots:    slots,
		mask:     mask,
		lenMask:  lenMask,
		maxLen:   maxLen,
		minFirst: minFirst,
		maxFirst: maxFirst,
		foldCase: foldCase,
	}
}

func (t *wordTable) lookup(w string) limn.TokenKind {
	n := len(w)
	if uint(n-1) >= t.maxLen || (n < 32 && t.lenMask[w[0]]&(1<<uint(n)) == 0) {
		return limn.Plain
	}
	return t.lookupSlow(w)
}

func (t *wordTable) lookupSlow(w string) limn.TokenKind {
	n := len(w)
	fold := t.foldCase
	c0, cm, cl := w[0], w[n>>1], w[n-1]
	if fold {
		if c0 >= 'A' && c0 <= 'Z' {
			c0 += 'a' - 'A'
		}
		if cm >= 'A' && cm <= 'Z' {
			cm += 'a' - 'A'
		}
		if cl >= 'A' && cl <= 'Z' {
			cl += 'a' - 'A'
		}
	}
	tag := uint32(c0) | uint32(cm)<<8 | uint32(cl)<<16 | uint32(n)<<24
	h := mixWordTag(tag)

	slots := t.slots
	mask := t.mask
	blob := t.blob
	idx := h & mask
	for {
		s := slots[idx]
		if s.tag == 0 {
			return limn.Plain
		}
		if s.tag == tag {
			if n <= 3 {
				return s.kind
			}
			cand := blob[s.off : int(s.off)+n]
			if !fold {
				if cand == w {
					return s.kind
				}
			} else if asciiEqualLower(cand, w) {
				return s.kind
			}
		}
		idx = (idx + 1) & mask
	}
}

func wordTag(w string, fold bool) uint32 {
	n := len(w)
	c0, cm, cl := w[0], w[n>>1], w[n-1]
	if fold {
		if c0 >= 'A' && c0 <= 'Z' {
			c0 += 'a' - 'A'
		}
		if cm >= 'A' && cm <= 'Z' {
			cm += 'a' - 'A'
		}
		if cl >= 'A' && cl <= 'Z' {
			cl += 'a' - 'A'
		}
	}
	return uint32(c0) | uint32(cm)<<8 | uint32(cl)<<16 | uint32(n)<<24
}

func mixWordTag(h uint32) uint32 {
	h ^= h >> 16
	h *= 0x7feb352d
	h ^= h >> 15
	return h
}

func asciiEqualLower(lower, mixed string) bool {
	if len(lower) != len(mixed) {
		return false
	}
	for i := 0; i < len(lower); i++ {
		c := mixed[i]
		if c >= 'A' && c <= 'Z' {
			c += 'a' - 'A'
		}
		if lower[i] != c {
			return false
		}
	}
	return true
}

func asciiToLowerString(s string) string {
	for i := 0; i < len(s); i++ {
		if s[i] >= 'A' && s[i] <= 'Z' {
			b := []byte(s)
			for j := i; j < len(b); j++ {
				if b[j] >= 'A' && b[j] <= 'Z' {
					b[j] += 'a' - 'A'
				}
			}
			return string(b)
		}
	}
	return s
}
