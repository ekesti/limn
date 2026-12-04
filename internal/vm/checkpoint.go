package vm

import "github.com/ekesti/limn"

const (
	closeKindUntil     uint8 = 1
	closeKindFence     uint8 = 2
	closeKindLineDelim uint8 = 3

	targetKindDirect   uint8 = 1
	targetKindLookup   uint8 = 2
	targetKindSelfMode uint8 = 3
)

type closeCond struct {
	tag          uint8
	strIdx       uint8
	flags        uint8
	afterMaskIdx uint8
	ch           byte
	minLen       uint8
	maxLead      uint8
	closeKind    limn.TokenKind
	delim        string
}

type embedTarget struct {
	tag      uint8
	idx      uint8
	fallback limn.TokenKind
	lang     string
}

type embedFrame struct {
	outerMode  uint8
	outerStack []byte
	close      closeCond
	target     embedTarget
}

func encodeEmbedFrame(f embedFrame) string {
	var b []byte
	b = append(b, f.outerMode, uint8(len(f.outerStack)))
	b = append(b, f.outerStack...)
	b = append(b, f.close.tag)
	switch f.close.tag {
	case closeKindUntil:
		b = append(b, f.close.strIdx, f.close.flags, f.close.afterMaskIdx)
	case closeKindFence:
		b = append(b, f.close.ch, f.close.minLen, f.close.maxLead, uint8(f.close.closeKind))
	case closeKindLineDelim:
		b = append(b, f.close.flags, uint8(f.close.closeKind), uint8(len(f.close.delim)))
		b = append(b, f.close.delim...)
	}
	b = append(b, f.target.tag, uint8(f.target.fallback))
	switch f.target.tag {
	case targetKindDirect, targetKindSelfMode:
		b = append(b, f.target.idx)
	case targetKindLookup:
		b = append(b, uint8(len(f.target.lang)))
		b = append(b, f.target.lang...)
	}
	return string(b)
}

func decodeEmbedFrame(s string) embedFrame {
	f := embedFrame{outerMode: s[0]}
	sLen := int(s[1])
	p := 2
	if sLen > 0 {
		f.outerStack = []byte(s[p : p+sLen])
		p += sLen
	}
	f.close.tag = s[p]
	p++
	switch f.close.tag {
	case closeKindUntil:
		f.close.strIdx, f.close.flags, f.close.afterMaskIdx = s[p], s[p+1], s[p+2]
		p += 3
	case closeKindFence:
		f.close.ch, f.close.minLen, f.close.maxLead, f.close.closeKind = s[p], s[p+1], s[p+2], limn.TokenKind(s[p+3])
		p += 4
	case closeKindLineDelim:
		f.close.flags, f.close.closeKind = s[p], limn.TokenKind(s[p+1])
		dLen := int(s[p+2])
		p += 3
		f.close.delim = s[p : p+dLen]
		p += dLen
	}
	f.target.tag, f.target.fallback = s[p], limn.TokenKind(s[p+1])
	p += 2
	switch f.target.tag {
	case targetKindDirect, targetKindSelfMode:
		f.target.idx = s[p]
	case targetKindLookup:
		lLen := int(s[p])
		f.target.lang = s[p+1 : p+1+lLen]
	}
	return f
}
