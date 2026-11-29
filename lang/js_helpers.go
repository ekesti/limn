package lang

import (
	"github.com/ekesti/limn"
	"github.com/ekesti/limn/cursor"
	"github.com/ekesti/limn/internal/machine"
)

func isJSControlFlowWithParen(w string) bool {
	switch w {
	case "if", "for", "while", "switch", "catch", "with", "return", "throw", "typeof", "await", "yield", "new", "super", "import", "case":
		return true
	}
	return false
}

func canJSKeywordPrecedeRegex(w string) bool {
	switch w {
	case "this", "super", "debugger":
		return false
	}
	return true
}

func hasJSCallParen(src string, pos int) bool {
	for pos < len(src) && (src[pos] == ' ' || src[pos] == '\t') {
		pos++
	}
	if pos+1 < len(src) && src[pos] == '?' && src[pos+1] == '.' {
		pos += 2
		for pos < len(src) && (src[pos] == ' ' || src[pos] == '\t') {
			pos++
		}
	}
	return pos < len(src) && src[pos] == '('
}

func hasJSPropColon(src string, pos int) bool {
	for pos < len(src) && (src[pos] == ' ' || src[pos] == '\t') {
		pos++
	}
	if pos+1 < len(src) && src[pos] == '?' && src[pos+1] == ':' {
		return true
	}
	return pos < len(src) && src[pos] == ':' && (pos+1 >= len(src) || src[pos+1] != ':')
}

// skipJSNonCode advances past string literals and comments inside bounded JS lookahead.
func skipJSNonCode(src string, pos, limit int) int {
	ch := src[pos]
	switch ch {
	case '"', '\'', '`':
		pos++
		for pos < limit {
			if src[pos] == '\\' {
				pos += 2
				continue
			}
			if src[pos] == ch {
				return pos + 1
			}
			if src[pos] == '\n' && ch != '`' {
				return pos
			}
			pos++
		}
		return limit
	case '/':
		if pos+1 >= limit {
			return pos
		}
		if src[pos+1] == '/' {
			pos += 2
			for pos < limit && src[pos] != '\n' {
				pos++
			}
			return pos
		}
		if src[pos+1] == '*' {
			pos += 2
			for pos+1 < limit && (src[pos] != '*' || src[pos+1] != '/') {
				pos++
			}
			if pos+1 < limit {
				return pos + 2
			}
			return limit
		}
	}
	return pos
}

// isJSFuncRHS reports whether src[pos:] starts an assignment (`=`) to a function
// expression or arrow function, skipping strings and comments inside parameter/generic lists.
func isJSFuncRHS(src string, pos int) bool {
	limit := len(src)
	if pos+256 < limit {
		limit = pos + 256
	}
	for pos < limit && (src[pos] == ' ' || src[pos] == '\t') {
		pos++
	}
	if pos+1 >= limit || src[pos] != '=' || src[pos+1] == '=' || src[pos+1] == '>' {
		return false
	}
	pos++
	for pos < limit && (src[pos] == ' ' || src[pos] == '\t') {
		pos++
	}
	if pos+6 <= limit && src[pos:pos+5] == "async" && (src[pos+5] == ' ' || src[pos+5] == '\t') {
		pos += 5
		for pos < limit && (src[pos] == ' ' || src[pos] == '\t') {
			pos++
		}
	}
	if pos+8 <= limit && src[pos:pos+8] == "function" && (pos+8 == len(src) || (!isIdentByte(src[pos+8]) && src[pos+8] != '$')) {
		return true
	}
	// Optional TypeScript generic parameters: <T, U = () => void>
	if pos < limit && src[pos] == '<' {
		pos++
		depth := 1
		for pos < limit && depth > 0 {
			next := skipJSNonCode(src, pos, limit)
			if next != pos {
				pos = next
				continue
			}
			switch src[pos] {
			case '\n', ';', '{':
				return false
			case '<':
				depth++
			case '>':
				if src[pos-1] != '=' {
					depth--
				}
			}
			pos++
		}
		if depth != 0 {
			return false
		}
		for pos < limit && (src[pos] == ' ' || src[pos] == '\t') {
			pos++
		}
	}
	if pos < limit && src[pos] == '(' {
		pos++
		depth := 1
		for pos < limit && depth > 0 {
			next := skipJSNonCode(src, pos, limit)
			if next != pos {
				pos = next
				continue
			}
			switch src[pos] {
			case ';':
				return false
			case '(':
				depth++
			case ')':
				depth--
			}
			pos++
		}
		if depth != 0 {
			return false
		}
		for pos < limit && (src[pos] == ' ' || src[pos] == '\t') {
			pos++
		}
		if pos+1 < limit && src[pos] == '=' && src[pos+1] == '>' {
			return true
		}
		// Optional TypeScript return type annotation: (x: T): R => ...
		if pos < limit && src[pos] == ':' {
			pos++
			retDepth := 0
			for pos < limit {
				next := skipJSNonCode(src, pos, limit)
				if next != pos {
					pos = next
					continue
				}
				switch src[pos] {
				case '\n', ';':
					return false
				case ',', ')':
					if retDepth == 0 {
						return false
					}
					if src[pos] == ')' {
						retDepth--
					}
				case '(', '[', '{', '<':
					retDepth++
				case ']', '}':
					if retDepth > 0 {
						retDepth--
					}
				case '>':
					if retDepth > 0 && src[pos-1] != '=' {
						retDepth--
					}
				case '=':
					if pos+1 < limit && src[pos+1] == '>' {
						return true
					}
				}
				pos++
			}
		}
		return false
	}
	// Single-parameter arrow without parens: x => ...
	if pos < limit && (isIdentStartByte(src[pos]) || src[pos] == '$') {
		pos++
		for pos < limit && (isIdentByte(src[pos]) || src[pos] == '$') {
			pos++
		}
		for pos < limit && (src[pos] == ' ' || src[pos] == '\t') {
			pos++
		}
		return pos+1 < limit && src[pos] == '=' && src[pos+1] == '>'
	}
	return false
}

func isRegexFlagByte(ch byte) bool {
	switch ch {
	case 'd', 'g', 'i', 'm', 's', 'u', 'v', 'y':
		return true
	}
	return false
}

func tryJSSlashRegex(src string, pos int, valState machine.StateID, e *limn.Emitter) machine.StepResult {
	n := len(src)
	i := pos + 1
	if i >= n || src[i] == '/' || src[i] == '*' || src[i] == '\n' {
		return machine.StepResult{}
	}
	inClass := false
	for i < n {
		ch := src[i]
		if ch == '\n' {
			return machine.StepResult{}
		}
		if ch == '\\' {
			i += 2
			continue
		}
		if ch == '[' {
			inClass = true
			i++
			continue
		}
		if ch == ']' {
			inClass = false
			i++
			continue
		}
		if ch == '/' && !inClass {
			i++
			for i < n && isRegexFlagByte(src[i]) {
				i++
			}
			e.Embed(src, pos, i, "regex", limn.String)
			return machine.StepResult{End: i, Action: machine.Swap, Target: valState, OK: true}
		}
		i++
	}
	return machine.StepResult{}
}

func tryJSXTag(src string, pos int, valState machine.StateID, exprLang *limn.Grammar, e *limn.Emitter) machine.StepResult {
	n := len(src)
	if pos+1 >= n {
		return machine.StepResult{}
	}
	next := src[pos+1]
	// Opening `<Tag`, closing `</Tag>`, or fragment `<>` / `</>`.
	if next != '>' && next != '/' && !isIdentStartByte(next) && next != '$' {
		return machine.StepResult{}
	}
	cur := cursor.Cursor{Src: src, Pos: pos}
	if cur.HasPrefix("<>") {
		e.Emit(pos, pos+2, limn.Punctuation)
		return machine.StepResult{End: pos + 2, Action: machine.Swap, Target: valState, OK: true}
	}
	if cur.HasPrefix("</>") {
		e.Emit(pos, pos+3, limn.Punctuation)
		return machine.StepResult{End: pos + 3, Action: machine.Swap, Target: valState, OK: true}
	}
	isClose := false
	if next == '/' {
		isClose = true
		cur.Pos += 2
		e.Emit(pos, pos+2, limn.Punctuation)
	} else {
		cur.Pos++
		e.Emit(pos, pos+1, limn.Punctuation)
	}
	nameStart := cur.Pos
	for cur.Pos < n && (isIdentByte(src[cur.Pos]) || src[cur.Pos] == '.' || src[cur.Pos] == '-') {
		cur.Pos++
	}
	if cur.Pos == nameStart {
		return machine.StepResult{}
	}
	name := src[nameStart:cur.Pos]
	if name[0] >= 'A' && name[0] <= 'Z' {
		e.Emit(nameStart, cur.Pos, limn.Type)
	} else {
		e.Emit(nameStart, cur.Pos, limn.Variable)
	}
	if isClose {
		cur.SkipWhitespace()
		if cur.Peek() == '>' {
			e.Emit(cur.Pos, cur.Pos+1, limn.Punctuation)
			return machine.StepResult{End: cur.Pos + 1, Action: machine.Swap, Target: valState, OK: true}
		}
		return machine.StepResult{End: cur.Pos, Action: machine.Swap, Target: valState, OK: true}
	}

	for cur.Pos < n {
		cur.SkipWhitespace()
		if cur.EOF() {
			return machine.StepResult{End: cur.Pos, Action: machine.Swap, Target: valState, OK: true}
		}
		if cur.HasPrefix("/>") {
			e.Emit(cur.Pos, cur.Pos+2, limn.Punctuation)
			return machine.StepResult{End: cur.Pos + 2, Action: machine.Swap, Target: valState, OK: true}
		}
		if cur.Peek() == '>' {
			e.Emit(cur.Pos, cur.Pos+1, limn.Punctuation)
			return machine.StepResult{End: cur.Pos + 1, Action: machine.Swap, Target: valState, OK: true}
		}
		if cur.Peek() == '{' {
			openPos := cur.Pos
			e.Emit(openPos, openPos+1, limn.Punctuation)
			cur.Pos++
			closed := cur.ScanBalanced('{', '}', true)
			exprEnd := cur.Pos
			if closed {
				exprEnd--
			}
			e.EmbedGrammar(src, openPos+1, exprEnd, exprLang, limn.Plain)
			if closed {
				e.Emit(exprEnd, cur.Pos, limn.Punctuation)
			}
			continue
		}
		attrStart := cur.Pos
		for cur.Pos < n && (isIdentByte(src[cur.Pos]) || src[cur.Pos] == '-' || src[cur.Pos] == ':') {
			cur.Pos++
		}
		if cur.Pos == attrStart {
			cur.Pos++
			continue
		}
		e.Emit(attrStart, cur.Pos, limn.Property)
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
		case '{':
			openPos := cur.Pos
			e.Emit(openPos, openPos+1, limn.Punctuation)
			cur.Pos++
			closed := cur.ScanBalanced('{', '}', true)
			exprEnd := cur.Pos
			if closed {
				exprEnd--
			}
			e.EmbedGrammar(src, openPos+1, exprEnd, exprLang, limn.Plain)
			if closed {
				e.Emit(exprEnd, cur.Pos, limn.Punctuation)
			}
		}
	}
	return machine.StepResult{End: cur.Pos, Action: machine.Swap, Target: valState, OK: true}
}
