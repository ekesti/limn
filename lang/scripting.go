package lang

import (
	"strings"
	"sync"

	"github.com/ekesti/limn"
)

var (
	pyOnce, rbOnce, luaOnce, nixOnce sync.Once
	pyGram, rbGram, luaGram, nixGram *limn.Grammar
)

// Python returns the Python grammar.
func Python() *limn.Grammar {
	pyOnce.Do(func() {
		pyGram = limn.NewCodeGrammar("py", limn.CodeSpec{
			LineComments:   []string{"#"},
			TodoInComments: true,
			PyPrefixes:     true,
			Quotes:         "\"'",
			TripleQuotes:   true,
			StringEscapes:  true,
			AtDecorator:    true,
			Keywords:       "and as assert async await break case class continue def del elif else except finally for from global if import in is lambda match nonlocal not or pass raise return try while with yield",
			Types:          "bool bytearray bytes complex dict float frozenset int list memoryview object range set slice str tuple type",
			Constants:      "True False None Ellipsis NotImplemented",
		}, "python", "python3")
	})
	return pyGram
}

// Ruby returns the Ruby grammar.
func Ruby() *limn.Grammar {
	rbOnce.Do(func() {
		rbGram = limn.NewCodeGrammar("rb", limn.CodeSpec{
			LineComments:    []string{"#"},
			TodoInComments:  true,
			Quotes:          "\"'",
			MultiLineQuotes: "\"'",
			RawQuotes:       "'",
			StringEscapes:   true,
			Interp:          limn.InterpHashBrace,
			InterpQuotes:    "\"",
			DollarVar:       true,
			AtDecorator:     true,
			ExtraIdentBytes: "?!",
			Keywords:        "BEGIN END alias and begin break case class def defined? do else elsif end ensure false for if in module next nil not or redo rescue retry return self super then true undef unless until when while yield require require_relative attr_reader attr_writer attr_accessor include extend prepend raise",
			Constants:       "true false nil self __FILE__ __LINE__ __ENCODING__",
			CustomChars:     "=:",
			Custom:          tryRubyCustom,
		}, "ruby")
	})
	return rbGram
}

func tryRubyCustom(src string, pos int, _ bool, e *limn.Emitter) int {
	n := len(src)
	// =begin ... =end block comment at start of line.
	if (pos == 0 || src[pos-1] == '\n') && strings.HasPrefix(src[pos:], "=begin") {
		end := pos + 6
		if idx := strings.Index(src[end:], "\n=end"); idx >= 0 {
			end += idx + 5
			if nl := strings.IndexByte(src[end:], '\n'); nl >= 0 {
				end += nl
			} else {
				end = n
			}
		} else {
			end = n
		}
		e.Emit(pos, end, limn.Comment)
		return end
	}
	// Ruby symbol :foo or :foo?
	if src[pos] == ':' && pos+1 < n && isIdentStartByte(src[pos+1]) {
		if pos > 0 && isIdentByte(src[pos-1]) {
			return pos
		}
		if pos+1 < n && src[pos+1] == ':' {
			return pos
		}
		end := pos + 2
		for end < n && (isIdentByte(src[end]) || src[end] == '?' || src[end] == '!') {
			end++
		}
		e.Emit(pos, end, limn.Constant)
		return end
	}
	return pos
}

// Lua returns the Lua grammar.
func Lua() *limn.Grammar {
	luaOnce.Do(func() {
		luaGram = limn.NewCodeGrammar("lua", limn.CodeSpec{
			LineComments:   []string{"--"},
			TodoInComments: true,
			Quotes:         "\"'",
			StringEscapes:  true,
			Keywords:       "and break do else elseif end for function goto if in local not or repeat return then until while",
			Constants:      "true false nil",
			CustomChars:    "-[",
			Custom:         tryLuaCustom,
		})
	})
	return luaGram
}

func tryLuaCustom(src string, pos int, _ bool, e *limn.Emitter) int {
	// Long block comment --[[ ... ]] or --[=[ ... ]=]
	if strings.HasPrefix(src[pos:], "--[") {
		eq := 0
		p := pos + 3
		for p < len(src) && src[p] == '=' {
			eq++
			p++
		}
		if p < len(src) && src[p] == '[' {
			end := scanLuaLongBracket(src, p+1, eq)
			limn.EmitCommentWithTodo(src, pos, end, e)
			return end
		}
	}
	// Long string [[ ... ]] or [=[ ... ]=]
	if src[pos] == '[' {
		eq := 0
		p := pos + 1
		for p < len(src) && src[p] == '=' {
			eq++
			p++
		}
		if p < len(src) && src[p] == '[' {
			end := scanLuaLongBracket(src, p+1, eq)
			e.Emit(pos, end, limn.String)
			return end
		}
	}
	return pos
}

func scanLuaLongBracket(src string, bodyStart, eq int) int {
	closeSeq := "]" + strings.Repeat("=", eq) + "]"
	if idx := strings.Index(src[bodyStart:], closeSeq); idx >= 0 {
		return bodyStart + idx + len(closeSeq)
	}
	return len(src)
}

// Nix returns the Nix expression grammar.
func Nix() *limn.Grammar {
	nixOnce.Do(func() {
		nixGram = limn.NewCodeGrammar("nix", limn.CodeSpec{
			LineComments:    []string{"#"},
			BlockComments:   []limn.BlockComment{{Open: "/*", Close: "*/"}},
			TodoInComments:  true,
			Quotes:          "\"",
			MultiLineQuotes: "\"",
			StringEscapes:   true,
			Interp:          limn.InterpDollarBrace,
			ExtraIdentBytes: "-'",
			Keywords:        "assert else if import in inherit let or rec then with",
			Constants:       "true false null",
			CustomChars:     "'<./",
			Custom:          tryNixCustom,
		})
	})
	return nixGram
}

func tryNixCustom(src string, pos int, _ bool, e *limn.Emitter) int {
	n := len(src)
	// Indented multi-line string '' ... '' with '' escapes and ${...} interpolation.
	if src[pos] == '\'' && pos+1 < n && src[pos+1] == '\'' {
		i := pos + 2
		segStart := pos
		for i < n {
			if src[i] == '\'' && i+1 < n && src[i+1] == '\'' {
				if i+2 < n && (src[i+2] == '\'' || src[i+2] == '$') {
					if i > segStart {
						e.Emit(segStart, i, limn.String)
					}
					e.Emit(i, i+3, limn.Escape)
					i += 3
					segStart = i
					continue
				}
				if i+2 < n && src[i+2] == '\\' {
					if i > segStart {
						e.Emit(segStart, i, limn.String)
					}
					escEnd := i + 4
					if escEnd > n {
						escEnd = n
					}
					e.Emit(i, escEnd, limn.Escape)
					i = escEnd
					segStart = i
					continue
				}
				i += 2
				e.Emit(segStart, i, limn.String)
				return i
			}
			if src[i] == '$' && i+1 < n && src[i+1] == '{' {
				if i > segStart {
					e.Emit(segStart, i, limn.String)
				}
				e.Emit(i, i+2, limn.Punctuation)
				cur := limn.Cursor{Src: src, Pos: i + 2}
				closed := cur.ScanBalanced('{', '}', true)
				exprEnd := cur.Pos
				if closed {
					exprEnd--
				}
				e.EmbedGrammar(src, i+2, exprEnd, Nix(), limn.Plain)
				if closed {
					e.Emit(exprEnd, cur.Pos, limn.Punctuation)
				}
				i = cur.Pos
				segStart = i
				continue
			}
			i++
		}
		e.Emit(segStart, n, limn.String)
		return n
	}

	// Search path <nixpkgs> or <nixpkgs/lib>
	if src[pos] == '<' && pos+1 < n && isIdentStartByte(src[pos+1]) {
		end := pos + 1
		for end < n && (isIdentByte(src[end]) || src[end] == '-' || src[end] == '.' || src[end] == '/') {
			end++
		}
		if end < n && src[end] == '>' {
			e.Emit(pos, end+1, limn.String)
			return end + 1
		}
	}

	// Relative or absolute Nix path literal: ./foo, ../bar, /nix/store
	if ((src[pos] == '.' && pos+1 < n && (src[pos+1] == '/' || (src[pos+1] == '.' && pos+2 < n && src[pos+2] == '/'))) ||
		(src[pos] == '/' && (pos == 0 || src[pos-1] == ' ' || src[pos-1] == '\t' || src[pos-1] == '\n' || src[pos-1] == '=' || src[pos-1] == '[' || src[pos-1] == '('))) &&
		pos+1 < n && src[pos+1] != '*' && src[pos+1] != '/' {
		end := pos + 1
		for end < n && isNixPathByte(src[end]) {
			end++
		}
		if end > pos+1 && strings.IndexByte(src[pos:end], '/') >= 0 {
			e.Emit(pos, end, limn.String)
			return end
		}
	}

	return pos
}

func isNixPathByte(c byte) bool {
	return isIdentByte(c) || c == '/' || c == '.' || c == '-' || c == '+'
}
