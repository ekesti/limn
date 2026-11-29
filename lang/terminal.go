package lang

import (
	"strings"

	"github.com/ekesti/limn"
	"github.com/ekesti/limn/cursor"
)

var psGram, batGram, asmGram, logGram onceGrammar

var logUnits = [...]string{"ms", "us", "ns", "kb", "mb", "gb", "s", "m", "h"}

func isASCIIAlnum(c byte) bool {
	return isASCIIAlpha(c) || cursor.IsDigit(c)
}

func isPSVarCont(c byte) bool {
	return isASCIIAlnum(c) || c == '_' || c == ':'
}

func isPSDashParamBoundary(c byte) bool {
	return c == ' ' || c == '\t' || c == '\n' || c == '\r' || c == '(' || c == '{' || c == '|' || c == ';' || c == ',' || c == '='
}

func scanPSDoubleString(src string, pos int, e *limn.Emitter) int {
	n := len(src)
	i := pos + 1
	seg := pos
	for i < n {
		ch := src[i]
		if ch == '"' {
			i++
			e.Emit(seg, i, limn.String)
			return i
		}
		if ch == '`' && i+1 < n {
			if i > seg {
				e.Emit(seg, i, limn.String)
			}
			escEnd := nextRuneEnd(src, i+1)
			e.Emit(i, escEnd, limn.Escape)
			i = escEnd
			seg = i
			continue
		}
		if ch == '$' && i+1 < n {
			if src[i+1] == '{' {
				if i > seg {
					e.Emit(seg, i, limn.String)
				}
				cur := cursor.Cursor{Src: src, Pos: i + 2}
				cur.ScanBalanced('{', '}', false)
				e.Emit(i, cur.Pos, limn.Variable)
				i = cur.Pos
				seg = i
				continue
			}
			if cursor.IsIdentStart(src[i+1]) {
				if i > seg {
					e.Emit(seg, i, limn.String)
				}
				end := i + 2
				for end < n && isPSVarCont(src[end]) {
					end++
				}
				e.Emit(i, end, limn.Variable)
				i = end
				seg = i
				continue
			}
		}
		i++
	}
	if n > seg {
		e.Emit(seg, n, limn.String)
	}
	return n
}

func scanPSSingleString(src string, pos int, e *limn.Emitter) int {
	n := len(src)
	i := pos + 1
	for i < n {
		if src[i] == '\'' {
			if i+1 < n && src[i+1] == '\'' {
				i += 2
				continue
			}
			i++
			e.Emit(pos, i, limn.String)
			return i
		}
		i++
	}
	e.Emit(pos, n, limn.String)
	return n
}

func isPSKeepCmdKeyword(w string) bool {
	return strings.EqualFold(w, "else") || strings.EqualFold(w, "do") || strings.EqualFold(w, "try") ||
		strings.EqualFold(w, "finally") || strings.EqualFold(w, "begin") || strings.EqualFold(w, "process") || strings.EqualFold(w, "end")
}

func scanPowerShell(src string, words, ops, consts *limn.WordTable, e *limn.Emitter) {
	n := len(src)
	i := 0
	cmdPos := true
	expectIn := false
	for i < n && !e.Stopped() {
		ch := src[i]
		switch {
		case ch == '<' && i+1 < n && src[i+1] == '#':
			cur := cursor.Cursor{Src: src, Pos: i + 2}
			cur.ScanUntil("#>")
			cursor.EmitCommentWithTodo(src, i, cur.Pos, e)
			i = cur.Pos
		case ch == '#':
			i = emitCommentEOL(src, i, e)
		case ch == '"':
			i = scanPSDoubleString(src, i, e)
			cmdPos = false
		case ch == '\'':
			i = scanPSSingleString(src, i, e)
			cmdPos = false
		case ch == '$':
			if i+1 < n && src[i+1] == '{' {
				cur := cursor.Cursor{Src: src, Pos: i + 2}
				cur.ScanBalanced('{', '}', false)
				e.Emit(i, cur.Pos, limn.Variable)
				i = cur.Pos
			} else if i+1 < n && isPSVarCont(src[i+1]) {
				end := i + 2
				for end < n && isPSVarCont(src[end]) {
					end++
				}
				kind := consts.Lookup(src[i+1 : end])
				if kind == limn.Plain {
					kind = limn.Variable
				}
				e.Emit(i, end, kind)
				i = end
			} else {
				i++
			}
			cmdPos = false
		case ch == '-' && (i == 0 || isPSDashParamBoundary(src[i-1])) && i+1 < n && isASCIIAlpha(src[i+1]):
			end := i + 2
			for end < n && isHyphenIdentCont(src[end]) {
				end++
			}
			kind := ops.Lookup(src[i+1 : end])
			if kind == limn.Plain {
				kind = limn.Property
			}
			e.Emit(i, end, kind)
			i = end
			cmdPos = false
		case cursor.IsIdentStart(ch) && (i == 0 || !isHyphenIdentCont(src[i-1])):
			end := i + 1
			for end < n && isHyphenIdentCont(src[end]) {
				end++
			}
			w := src[i:end]
			if cmdPos {
				if kind := words.Lookup(w); kind == limn.Keyword {
					e.Emit(i, end, kind)
					if strings.EqualFold(w, "foreach") {
						cmdPos = false
						expectIn = true
					} else if !isPSKeepCmdKeyword(w) {
						cmdPos = false
					}
				} else {
					e.Emit(i, end, limn.Func)
					cmdPos = false
				}
			} else {
				if expectIn && strings.EqualFold(w, "in") {
					e.Emit(i, end, limn.Keyword)
					expectIn = false
				} else if cursor.HasCallParen(src, end) {
					e.Emit(i, end, limn.Func)
				}
			}
			i = end
		case cursor.IsDigit(ch) && (i == 0 || !isHyphenIdentCont(src[i-1])):
			end := cursor.ScanNumber(src, i)
			e.Emit(i, end, limn.Number)
			i = end
			cmdPos = false
		case ch == ';' || ch == '{' || ch == '}':
			e.Emit(i, i+1, limn.Punctuation)
			i++
			cmdPos = true
			expectIn = false
		case ch == '(' || ch == ')' || ch == '[' || ch == ']' || ch == '.' || ch == ',' || ch == ':':
			e.Emit(i, i+1, limn.Punctuation)
			i++
			cmdPos = false
		case ch == '&' || ch == '|':
			if i+1 < n && src[i+1] == ch {
				e.Emit(i, i+2, limn.Operator)
				i += 2
			} else {
				e.Emit(i, i+1, limn.Operator)
				i++
			}
			cmdPos = true
		case ch == '=':
			if i+1 < n && src[i+1] == '=' {
				e.Emit(i, i+2, limn.Operator)
				i += 2
				cmdPos = false
			} else {
				e.Emit(i, i+1, limn.Operator)
				i++
				cmdPos = true
			}
		case ch == '+' || ch == '-' || ch == '*' || ch == '/' || ch == '%' || ch == '<' || ch == '>' || ch == '!':
			e.Emit(i, i+1, limn.Operator)
			i++
			cmdPos = false
		case ch == '\n':
			cmdPos = true
			expectIn = false
			i++
		default:
			i++
		}
	}
}

func isBatSpace(c byte) bool {
	return c == ' ' || c == '\t' || c == '\r' || c == '\n'
}

func isBatEchoEnd(src string, pos int) bool {
	for pos < len(src) && (src[pos] == ' ' || src[pos] == '\t') {
		pos++
	}
	return pos == len(src) || src[pos] == '\n' || src[pos] == '\r' || src[pos] == '&' || src[pos] == '|'
}

func scanBat(src string, cmdWords, condWords *limn.WordTable, e *limn.Emitter) {
	n := len(src)
	i := 0
	lineStart := true
	cmdPos := true
	afterEcho := false
	inIf := false
	expectIn := false
	expectDo := false
	for i < n && !e.Stopped() {
		ch := src[i]
		if ch == '\n' {
			lineStart = true
			cmdPos = true
			afterEcho = false
			inIf = false
			expectIn = false
			expectDo = false
			i++
			continue
		}
		if ch == ' ' || ch == '\t' || ch == '\r' {
			i++
			continue
		}
		if lineStart && ch == ':' {
			if i+1 < n && src[i+1] == ':' {
				i = emitCommentEOL(src, i, e)
				lineStart = false
				cmdPos = false
				continue
			}
			if i+1 < n && !isBatSpace(src[i+1]) {
				end := i + 2
				for end < n && !isBatSpace(src[end]) {
					end++
				}
				e.Emit(i, end, limn.Section)
				i = end
				lineStart = false
				cmdPos = false
				continue
			}
		}
		if lineStart && i+3 <= n && strings.EqualFold(src[i:i+3], "rem") && (i+3 == n || isBatSpace(src[i+3])) {
			i = emitCommentEOL(src, i, e)
			lineStart = false
			cmdPos = false
			continue
		}
		switch {
		case ch == '"':
			end := i + 1
			for end < n && src[end] != '"' && src[end] != '\n' {
				end++
			}
			if end < n && src[end] == '"' {
				end++
			}
			e.Emit(i, end, limn.String)
			i = end
			cmdPos = false
			afterEcho = false
		case ch == '%':
			switch {
			case i+2 < n && src[i+1] == '%' && isASCIIAlpha(src[i+2]):
				e.Emit(i, i+3, limn.Variable)
				i += 3
			case i+2 < n && src[i+1] == '~' && isASCIIAlnum(src[i+2]):
				end := i + 3
				for end < n && isASCIIAlnum(src[end]) {
					end++
				}
				e.Emit(i, end, limn.Variable)
				i = end
			case i+1 < n && (cursor.IsDigit(src[i+1]) || src[i+1] == '*'):
				e.Emit(i, i+2, limn.Variable)
				i += 2
			case i+1 < n && cursor.IsIdentStart(src[i+1]):
				end := i + 2
				for end < n && cursor.IsIdentCont(src[end]) {
					end++
				}
				if end < n && src[end] == '%' {
					end++
					e.Emit(i, end, limn.Variable)
					i = end
				} else {
					i++
				}
			default:
				i++
			}
			cmdPos = false
			afterEcho = false
		case ch == '!' && i+1 < n && cursor.IsIdentStart(src[i+1]):
			end := i + 2
			for end < n && cursor.IsIdentCont(src[end]) {
				end++
			}
			if end < n && src[end] == '!' {
				end++
				e.Emit(i, end, limn.Variable)
				i = end
			} else {
				i++
			}
			cmdPos = false
			afterEcho = false
		case cursor.IsIdentStart(ch):
			end := i + 1
			for end < n && cursor.IsIdentCont(src[end]) {
				end++
			}
			w := src[i:end]
			if cmdPos {
				if cmdWords.Lookup(w) == limn.Keyword {
					e.Emit(i, end, limn.Keyword)
					switch {
					case strings.EqualFold(w, "echo"):
						cmdPos = false
						afterEcho = true
					case strings.EqualFold(w, "if"):
						cmdPos = false
						inIf = true
					case strings.EqualFold(w, "for"):
						cmdPos = false
						expectIn = true
					case strings.EqualFold(w, "else"), strings.EqualFold(w, "call"), strings.EqualFold(w, "start"):
						cmdPos = true
					default:
						cmdPos = false
					}
				} else {
					e.Emit(i, end, limn.Func)
					cmdPos = false
				}
			} else if afterEcho {
				afterEcho = false
				if (strings.EqualFold(w, "on") || strings.EqualFold(w, "off")) && isBatEchoEnd(src, end) {
					e.Emit(i, end, limn.Keyword)
				}
			} else if inIf && condWords.Lookup(w) == limn.Keyword {
				e.Emit(i, end, limn.Keyword)
			} else if expectIn && strings.EqualFold(w, "in") {
				e.Emit(i, end, limn.Keyword)
				expectIn = false
				expectDo = true
			} else if expectDo && strings.EqualFold(w, "do") {
				e.Emit(i, end, limn.Keyword)
				expectDo = false
				cmdPos = true
			}
			i = end
		case cursor.IsDigit(ch):
			end := cursor.ScanNumber(src, i)
			e.Emit(i, end, limn.Number)
			i = end
			cmdPos = false
			afterEcho = false
		case ch == '&' || ch == '|':
			e.Emit(i, i+1, limn.Operator)
			i++
			cmdPos = true
			afterEcho = false
			inIf = false
			expectIn = false
			expectDo = false
		case ch == '@':
			e.Emit(i, i+1, limn.Operator)
			i++
			afterEcho = false
		case ch == '>' || ch == '<' || ch == '=':
			e.Emit(i, i+1, limn.Operator)
			i++
			cmdPos = false
			afterEcho = false
		case ch == '(':
			e.Emit(i, i+1, limn.Punctuation)
			i++
			if expectDo {
				cmdPos = false
			} else {
				cmdPos = true
			}
			inIf = false
			afterEcho = false
		case ch == ')':
			e.Emit(i, i+1, limn.Punctuation)
			i++
			cmdPos = false
			afterEcho = false
		case ch == '.' || ch == ',':
			e.Emit(i, i+1, limn.Punctuation)
			i++
			afterEcho = false
		default:
			i++
			afterEcho = false
		}
		lineStart = false
	}
}

func scanAsm(src string, words *limn.WordTable, e *limn.Emitter) {
	n := len(src)
	i := 0
	lineStart := true
	expectInstr := true
	for i < n && !e.Stopped() {
		ch := src[i]
		if ch == '\n' {
			lineStart = true
			expectInstr = true
			i++
			continue
		}
		if ch == ' ' || ch == '\t' || ch == '\r' {
			i++
			continue
		}
		switch {
		case ch == ';':
			i = emitCommentEOL(src, i, e)
		case ch == '/' && i+1 < n && src[i+1] == '/':
			i = emitCommentEOL(src, i, e)
		case ch == '/' && i+1 < n && src[i+1] == '*':
			cur := cursor.Cursor{Src: src, Pos: i + 2}
			cur.ScanUntil("*/")
			cursor.EmitCommentWithTodo(src, i, cur.Pos, e)
			i = cur.Pos
			if i > 0 && src[i-1] == '\n' {
				lineStart = true
				expectInstr = true
			} else {
				lineStart = false
			}
			continue
		case ch == '#':
			if lineStart || i+1 >= n || isBatSpace(src[i+1]) {
				i = emitCommentEOL(src, i, e)
			} else {
				e.Emit(i, i+1, limn.Operator)
				i++
			}
		case ch == '"' || ch == '\'':
			i = scanQuotedEscaped(src, i, ch, false, e)
			expectInstr = false
		case ch == '%':
			if i+1 < n && isASCIIAlnum(src[i+1]) {
				end := i + 2
				for end < n && isASCIIAlnum(src[end]) {
					end++
				}
				e.Emit(i, end, limn.Variable)
				i = end
			} else {
				i++
			}
			expectInstr = false
		case ch == '.':
			if i+1 < n && cursor.IsIdentStart(src[i+1]) {
				end := i + 2
				for end < n && (cursor.IsIdentCont(src[end]) || src[end] == '.') {
					end++
				}
				if end < n && src[end] == ':' {
					end++
					e.Emit(i, end, limn.Section)
					expectInstr = true
				} else {
					e.Emit(i, end, limn.Keyword)
					expectInstr = false
				}
				i = end
			} else {
				e.Emit(i, i+1, limn.Punctuation)
				i++
				expectInstr = false
			}
		case cursor.IsIdentStart(ch):
			end := i + 1
			for end < n && cursor.IsIdentCont(src[end]) {
				end++
			}
			if end < n && src[end] == ':' {
				end++
				e.Emit(i, end, limn.Section)
				expectInstr = true
			} else {
				kind := words.Lookup(src[i:end])
				if expectInstr {
					if kind == limn.Keyword || kind == limn.Variable {
						e.Emit(i, end, kind)
					}
					expectInstr = false
				} else if kind == limn.Variable {
					e.Emit(i, end, kind)
				}
			}
			i = end
		case cursor.IsDigit(ch):
			end := cursor.ScanNumber(src, i)
			e.Emit(i, end, limn.Number)
			i = end
		case ch == '$':
			if i+1 < n && cursor.IsDigit(src[i+1]) {
				end := cursor.ScanNumber(src, i+1)
				e.Emit(i, end, limn.Number)
				i = end
			} else if i+1 < n && cursor.IsHexDigit(src[i+1]) {
				end := i + 2
				for end < n && cursor.IsHexDigit(src[end]) {
					end++
				}
				e.Emit(i, end, limn.Number)
				i = end
			} else {
				e.Emit(i, i+1, limn.Operator)
				i++
			}
		case ch == '(' || ch == ')' || ch == '[' || ch == ']' || ch == ',' || ch == ':':
			e.Emit(i, i+1, limn.Punctuation)
			i++
		case ch == '+' || ch == '-' || ch == '*' || ch == '/':
			e.Emit(i, i+1, limn.Operator)
			i++
		default:
			i++
		}
		lineStart = false
	}
}

func isTwoDigits(src string, pos int) bool {
	return pos+2 <= len(src) && cursor.IsDigit(src[pos]) && cursor.IsDigit(src[pos+1])
}

func matchLogTime(src string, pos int) int {
	if pos+8 > len(src) || !isTwoDigits(src, pos) || src[pos+2] != ':' || !isTwoDigits(src, pos+3) || src[pos+5] != ':' || !isTwoDigits(src, pos+6) {
		return 0
	}
	end := pos + 8
	if end < len(src) && (cursor.IsDigit(src[end]) || src[end] == ':') {
		return 0
	}
	if end+1 < len(src) && src[end] == '.' && cursor.IsDigit(src[end+1]) {
		end += 2
		for end < len(src) && cursor.IsDigit(src[end]) {
			end++
		}
	}
	return end
}

func matchLogTimestamp(src string, pos int) int {
	if pos > 0 && cursor.IsDigit(src[pos-1]) {
		return 0
	}
	n := len(src)
	if pos+10 <= n &&
		isTwoDigits(src, pos) && isTwoDigits(src, pos+2) && src[pos+4] == '-' &&
		isTwoDigits(src, pos+5) && src[pos+7] == '-' && isTwoDigits(src, pos+8) &&
		(pos+10 == n || (src[pos+10] != '-' && !cursor.IsDigit(src[pos+10]))) {
		end := pos + 10
		if end+9 <= n && (src[end] == 'T' || src[end] == ' ') {
			if tEnd := matchLogTime(src, end+1); tEnd > 0 {
				end = tEnd
				if end < n && src[end] == 'Z' {
					end++
				} else if end+6 <= n && (src[end] == '+' || src[end] == '-') && isTwoDigits(src, end+1) && src[end+3] == ':' && isTwoDigits(src, end+4) {
					end += 6
				}
			}
		}
		return end
	}
	return matchLogTime(src, pos)
}

func isLogIdentCont(c byte) bool {
	return cursor.IsIdentCont(c) || c == '.' || c == '-'
}

func scanLog(src string, words *limn.WordTable, e *limn.Emitter) {
	n := len(src)
	i := 0
	for i < n && !e.Stopped() {
		ch := src[i]
		switch {
		case ch == 'h' && (strings.HasPrefix(src[i:], "http://") || strings.HasPrefix(src[i:], "https://")):
			end := i
			for end < n {
				c := src[end]
				if isBatSpace(c) || c == '"' || c == '\'' || c == '<' || c == '>' || c == ')' || c == ']' || c == '}' || c == ',' {
					break
				}
				end++
			}
			e.Emit(i, end, limn.String)
			i = end
		case ch == '"' || ch == '\'':
			i = scanQuotedEscaped(src, i, ch, false, e)
		case cursor.IsDigit(ch):
			if tsEnd := matchLogTimestamp(src, i); tsEnd > 0 {
				e.Emit(i, tsEnd, limn.Comment)
				i = tsEnd
				continue
			}
			if i+1 < n && (src[i+1] == 'x' || src[i+1] == 'X') {
				end := cursor.ScanNumber(src, i)
				e.Emit(i, end, limn.Number)
				i = end
				continue
			}
			end := i + 1
			for end < n && (cursor.IsDigit(src[end]) || src[end] == '.' || src[end] == ':') {
				end++
			}
			for end > i && (src[end-1] == '.' || src[end-1] == ':') {
				end--
			}
			if end < n && src[end] == '%' {
				end++
			} else {
				for _, u := range logUnits {
					if strings.HasPrefix(src[end:], u) && (end+len(u) >= n || !cursor.IsIdentCont(src[end+len(u)])) {
						end += len(u)
						break
					}
				}
			}
			e.Emit(i, end, limn.Number)
			i = end
		case cursor.IsIdentStart(ch):
			end := i + 1
			for end < n && isLogIdentCont(src[end]) {
				end++
			}
			if end >= n || src[end] != '=' {
				for end > i+1 && (src[end-1] == '.' || src[end-1] == '-') {
					end--
				}
			}
			if end < n && src[end] == '=' {
				e.Emit(i, end, limn.Property)
			} else if kind := words.Lookup(src[i:end]); kind != limn.Plain {
				e.Emit(i, end, kind)
			}
			i = end
		case ch == '[' || ch == ']' || ch == '(' || ch == ')' || ch == '{' || ch == '}' || ch == ',' || ch == ';' || ch == ':':
			e.Emit(i, i+1, limn.Punctuation)
			i++
		case ch == '=' || ch == '-' || ch == '>':
			e.Emit(i, i+1, limn.Operator)
			i++
		default:
			i++
		}
	}
}

// PowerShell returns the PowerShell grammar.
func PowerShell() *limn.Grammar {
	return psGram.get(func() *limn.Grammar {
		words := limn.NewWordTable(true, limn.WordGroup{
			Kind:  limn.Keyword,
			Words: "begin break catch class continue data do dynamicparam else elseif end enum exit filter finally for foreach from function if in param process return switch throw trap try until using while",
		})
		ops := limn.NewWordTable(true, limn.WordGroup{
			Kind:  limn.Operator,
			Words: "eq ne gt lt ge le like notlike match notmatch contains notcontains in notin and or not xor band bor bxor bnot is isnot as f replace split join shl shr",
		})
		consts := limn.NewWordTable(true, limn.WordGroup{
			Kind:  limn.Constant,
			Words: "true false null",
		})
		return limn.NewGrammar("powershell", func(src string, e *limn.Emitter) {
			scanPowerShell(src, &words, &ops, &consts, e)
		}, "ps1", "pwsh")
	})
}

// Bat returns the Windows batch script grammar.
func Bat() *limn.Grammar {
	return batGram.get(func() *limn.Grammar {
		cmdWords := limn.NewWordTable(true, limn.WordGroup{
			Kind:  limn.Keyword,
			Words: "echo if for else call start set setlocal endlocal goto exit shift rem",
		})
		condWords := limn.NewWordTable(true, limn.WordGroup{
			Kind:  limn.Keyword,
			Words: "not exist defined errorlevel equ neq lss leq gtr geq",
		})
		return limn.NewGrammar("bat", func(src string, e *limn.Emitter) {
			scanBat(src, &cmdWords, &condWords, e)
		}, "cmd", "batch")
	})
}

// Asm returns the Assembly grammar (x86-64, ARM64, RISC-V).
func Asm() *limn.Grammar {
	return asmGram.get(func() *limn.Grammar {
		words := limn.NewWordTable(true,
			limn.WordGroup{
				Kind:  limn.Keyword,
				Words: "mov movq movl movw movb movzx movsx movabs lea leaq push pushq pop popq add addq addl sub subq subl mul imul div idiv inc dec neg and or xor not shl shr sar sal rol ror cmp cmpq cmpl test jmp je jne jz jnz jg jge jl jle ja jae jb jbe call callq ret retq nop syscall sysenter int hlt ldr str stp ldp adrp adr b bl br blr cbz cbnz beq bne bgt blt svc addi ld sd lw sw jal jalr ecall section segment global extern bits db dw dd dq dt resb resw resd resq equ times",
			},
			limn.WordGroup{
				Kind:  limn.Variable,
				Words: "rax rbx rcx rdx rsi rdi rbp rsp r8 r9 r10 r11 r12 r13 r14 r15 rip eax ebx ecx edx esi edi ebp esp eip ax bx cx dx si di bp sp al bl cl dl ah bh ch dh xmm0 xmm1 xmm2 xmm3 xmm4 xmm5 xmm6 xmm7 x0 x1 x2 x3 x4 x5 x6 x7 x8 x9 x10 x11 x12 x13 x14 x15 x16 x17 x18 x19 x20 x21 x22 x23 x24 x25 x26 x27 x28 x29 x30 w0 w1 w2 w3 w4 w5 w6 w7 lr pc fp zero ra gp tp t0 t1 t2 t3 t4 t5 t6 s0 s1 s2 s3 s4 s5 s6 s7 a0 a1 a2 a3 a4 a5 a6 a7",
			},
		)
		return limn.NewGrammar("asm", func(src string, e *limn.Emitter) {
			scanAsm(src, &words, e)
		}, "s", "nasm", "assembly")
	})
}

// Log returns the structured/plain log grammar.
func Log() *limn.Grammar {
	return logGram.get(func() *limn.Grammar {
		words := limn.NewWordTable(true,
			limn.WordGroup{Kind: limn.Error, Words: "error err fatal panic crit critical alert emerg fail failed"},
			limn.WordGroup{Kind: limn.Constant, Words: "warn warning deprecated true false null nil"},
			limn.WordGroup{Kind: limn.Inserted, Words: "info ok success passed"},
			limn.WordGroup{Kind: limn.Comment, Words: "debug trace verbose"},
		)
		return limn.NewGrammar("log", func(src string, e *limn.Emitter) {
			scanLog(src, &words, e)
		}, "logs")
	})
}
