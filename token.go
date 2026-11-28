package limn

// TokenKind identifies the semantic category of a highlighted token.
type TokenKind uint8

const (
	Plain TokenKind = iota
	Keyword
	Type
	Constant
	Number
	String
	Escape
	Comment
	Func
	Variable
	Property
	Operator
	Punctuation
	Section
	Inserted
	Deleted
	Error
	kindCount
)

// KindCount is the total number of built-in TokenKind values.
const KindCount = int(kindCount)

var kindNames = [kindCount]string{
	Plain:       "plain",
	Keyword:     "kwd",
	Type:        "type",
	Constant:    "const",
	Number:      "num",
	String:      "str",
	Escape:      "esc",
	Comment:     "cmnt",
	Func:        "func",
	Variable:    "var",
	Property:    "prop",
	Operator:    "oper",
	Punctuation: "punct",
	Section:     "section",
	Inserted:    "ins",
	Deleted:     "del",
	Error:       "err",
}

// String returns the short lowercase name of the token kind (e.g. "kwd", "str").
func (k TokenKind) String() string {
	if int(k) < len(kindNames) {
		return kindNames[k]
	}
	return "plain"
}

// Token represents a contiguous UTF-8 byte span [Start, End) with a TokenKind.
// It is packed into 12 bytes (zero pointers) for cache efficiency and zero GC scanning.
type Token struct {
	Start uint32
	End   uint32
	Kind  TokenKind
}

// Text returns the token's slice of src without allocation.
func (t Token) Text(src string) string {
	return src[t.Start:t.End]
}

// Len returns the byte length of the token.
func (t Token) Len() int {
	return int(t.End - t.Start)
}

// Span returns Start and End as int byte offsets.
func (t Token) Span() (start, end int) {
	return int(t.Start), int(t.End)
}

// SplitLines groups tokens by '\n' line boundaries, splitting tokens that span
// newlines and omitting the '\n' bytes while preserving exact UTF-8 byte offsets
// into src.
func SplitLines(src string, tokens []Token) [][]Token {
	if len(src) == 0 {
		return nil
	}
	lines := make([][]Token, 1, 8)
	for _, tok := range tokens {
		start := int(tok.Start)
		end := int(tok.End)
		if start < 0 {
			start = 0
		}
		if end > len(src) {
			end = len(src)
		}
		cur := start
		for cur < end {
			rel := -1
			for i := cur; i < end; i++ {
				if src[i] == '\n' {
					rel = i
					break
				}
			}
			if rel < 0 {
				lines[len(lines)-1] = append(lines[len(lines)-1], Token{
					Start: uint32(cur),
					End:   uint32(end),
					Kind:  tok.Kind,
				})
				break
			}
			if rel > cur {
				lines[len(lines)-1] = append(lines[len(lines)-1], Token{
					Start: uint32(cur),
					End:   uint32(rel),
					Kind:  tok.Kind,
				})
			}
			lines = append(lines, nil)
			cur = rel + 1
		}
	}
	return lines
}
