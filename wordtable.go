package limn

import "strings"

// WordGroup associates a whitespace-separated list of words with a TokenKind.
type WordGroup struct {
	Kind  TokenKind
	Words string
}

type wordSlot struct {
	tag  uint32
	off  uint16
	kind TokenKind
}

// WordTable is a compact, pointer-free (noscan) open-addressed lookup table for
// language keywords, types, and constants.
type WordTable struct {
	blob     string
	slots    []wordSlot
	mask     uint32
	lenMask  [256]uint32
	maxLen   uint
	foldCase bool
}

// NewWordTable compiles word groups into an open-addressed WordTable.
// Later groups override earlier ones if the same word appears in multiple groups.
func NewWordTable(foldCase bool, groups ...WordGroup) WordTable {
	type entry struct {
		word string
		kind TokenKind
	}
	var entries []entry
	seen := make(map[string]int)

	for _, g := range groups {
		if g.Kind == Plain || g.Words == "" {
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
		return WordTable{foldCase: foldCase}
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
		if n < 32 {
			lenMask[e.word[0]] |= 1 << uint(n)
			if foldCase && e.word[0] >= 'a' && e.word[0] <= 'z' {
				lenMask[e.word[0]-('a'-'A')] |= 1 << uint(n)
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

	return WordTable{
		blob:     sb.String(),
		slots:    slots,
		mask:     mask,
		lenMask:  lenMask,
		maxLen:   maxLen,
		foldCase: foldCase,
	}
}

// Empty reports whether the table contains no words.
func (t *WordTable) Empty() bool {
	return len(t.slots) == 0
}

// Lookup returns the TokenKind for w, or Plain if w is not in the table.
func (t *WordTable) Lookup(w string) TokenKind {
	n := len(w)
	if uint(n-1) >= t.maxLen || (n < 32 && t.lenMask[w[0]]&(1<<uint(n)) == 0) {
		return Plain
	}
	return t.lookupSlow(w)
}

func (t *WordTable) lookupSlow(w string) TokenKind {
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
			return Plain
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
