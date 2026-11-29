package lang

import (
	"strings"
	"sync"

	"github.com/ekesti/limn"
	"github.com/ekesti/limn/cursor"
	"github.com/ekesti/limn/internal/machine"
)

var (
	rbOnce, luaOnce, nixOnce sync.Once
	rbGram, luaGram, nixGram *limn.Grammar
)

func tryRubyCustom(src string, pos int, lineStart bool, e *limn.Emitter) machine.StepResult {
	n := len(src)
	if lineStart && strings.HasPrefix(src[pos:], "=begin") {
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
		return machine.StepResult{End: end, OK: true}
	}
	if src[pos] == ':' && pos+1 < n && isIdentStartByte(src[pos+1]) {
		if pos > 0 && isIdentByte(src[pos-1]) {
			return machine.StepResult{}
		}
		if src[pos+1] == ':' {
			return machine.StepResult{}
		}
		end := pos + 2
		for end < n && (isIdentByte(src[end]) || src[end] == '?' || src[end] == '!') {
			end++
		}
		e.Emit(pos, end, limn.Constant)
		return machine.StepResult{End: end, OK: true}
	}
	return machine.StepResult{}
}

func scanLuaLongBracket(src string, bodyStart, eq int) int {
	closeSeq := "]" + strings.Repeat("=", eq) + "]"
	if idx := strings.Index(src[bodyStart:], closeSeq); idx >= 0 {
		return bodyStart + idx + len(closeSeq)
	}
	return len(src)
}

func tryLuaCustom(src string, pos int, _ bool, e *limn.Emitter) machine.StepResult {
	if strings.HasPrefix(src[pos:], "--[") {
		eq := 0
		p := pos + 3
		for p < len(src) && src[p] == '=' {
			eq++
			p++
		}
		if p < len(src) && src[p] == '[' {
			end := scanLuaLongBracket(src, p+1, eq)
			cursor.EmitCommentWithTodo(src, pos, end, e)
			return machine.StepResult{End: end, OK: true}
		}
	}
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
			return machine.StepResult{End: end, OK: true}
		}
	}
	return machine.StepResult{}
}

func isNixPathByte(c byte) bool {
	return isIdentByte(c) || c == '/' || c == '.' || c == '-' || c == '+'
}

func tryNixCustom(src string, pos int, _ bool, e *limn.Emitter) machine.StepResult {
	n := len(src)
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
				return machine.StepResult{End: i, OK: true}
			}
			if src[i] == '$' && i+1 < n && src[i+1] == '{' {
				if i > segStart {
					e.Emit(segStart, i, limn.String)
				}
				e.Emit(i, i+2, limn.Keyword)
				cur := cursor.Cursor{Src: src, Pos: i + 2}
				closed := cur.ScanBalanced('{', '}', true)
				exprEnd := cur.Pos
				if closed {
					exprEnd--
				}
				e.EmbedGrammar(src, i+2, exprEnd, Nix(), limn.Plain)
				if closed {
					e.Emit(exprEnd, cur.Pos, limn.Keyword)
				}
				i = cur.Pos
				segStart = i
				continue
			}
			i++
		}
		e.Emit(segStart, n, limn.String)
		return machine.StepResult{End: n, OK: true}
	}

	if src[pos] == '<' && pos+1 < n && isIdentStartByte(src[pos+1]) {
		end := pos + 1
		for end < n && (isIdentByte(src[end]) || src[end] == '-' || src[end] == '.' || src[end] == '/') {
			end++
		}
		if end < n && src[end] == '>' {
			e.Emit(pos, end+1, limn.String)
			return machine.StepResult{End: end + 1, OK: true}
		}
	}

	if ((src[pos] == '.' && pos+1 < n && (src[pos+1] == '/' || (src[pos+1] == '.' && pos+2 < n && src[pos+2] == '/'))) ||
		(src[pos] == '/' && (pos == 0 || src[pos-1] == ' ' || src[pos-1] == '\t' || src[pos-1] == '\n' || src[pos-1] == '=' || src[pos-1] == '[' || src[pos-1] == '('))) &&
		pos+1 < n && src[pos+1] != '*' && src[pos+1] != '/' {
		end := pos + 1
		for end < n && isNixPathByte(src[end]) {
			end++
		}
		if end > pos+1 && strings.IndexByte(src[pos:end], '/') >= 0 {
			e.Emit(pos, end, limn.String)
			return machine.StepResult{End: end, OK: true}
		}
	}

	return machine.StepResult{}
}

// Ruby returns the Ruby grammar.
func Ruby() *limn.Grammar {
	rbOnce.Do(func() {
		rbGram = buildCodeGrammar("rb", codeConfig{
			keywords:          "BEGIN END alias and begin break case class def defined? do else elsif end ensure false for if in module next nil not or redo rescue retry return self super then true undef unless until when while yield require require_relative attr_reader attr_writer attr_accessor include extend prepend raise",
			constants:         "true false nil self __FILE__ __LINE__ __ENCODING__",
			typeAfterKeywords: "class module",
			lineComments:      []string{"#"},
			quotes:            "\"'",
			multilineQuotes:   "\"'",
			rawQuotes:         "'",
			stringEscapes:     true,
			interpolation:     stringInterpolation{kind: interpHashBrace, quotes: "\""},
			identContExtra:    "?!",
			customRules: []machine.StateRule{
				machine.CustomRule("=:", tryRubyCustom),
				machine.PrefixIdent('$', "?!", limn.Variable),
				machine.PrefixIdent('@', "?!", limn.Variable),
			},
		}, "ruby")
	})
	return rbGram
}

// Lua returns the Lua grammar.
func Lua() *limn.Grammar {
	luaOnce.Do(func() {
		luaGram = buildCodeGrammar("lua", codeConfig{
			keywords:      "and break do else elseif end for function goto if in local not or repeat return then until while",
			constants:     "true false nil",
			lineComments:  []string{"--"},
			quotes:        "\"'",
			stringEscapes: true,
			customRules: []machine.StateRule{
				machine.CustomRule("-[", tryLuaCustom),
			},
		})
	})
	return luaGram
}

// Nix returns the Nix expression grammar.
func Nix() *limn.Grammar {
	nixOnce.Do(func() {
		nixGram = buildCodeGrammar("nix", codeConfig{
			keywords:        "assert else if import in inherit let or rec then with",
			constants:       "true false null",
			lineComments:    []string{"#"},
			blockComment:    [2]string{"/*", "*/"},
			quotes:          "\"",
			multilineQuotes: "\"",
			stringEscapes:   true,
			interpolation:   stringInterpolation{kind: interpDollarBrace, quotes: "\""},
			identContExtra:  "-'",
			customRules: []machine.StateRule{
				machine.CustomRule("'<./", tryNixCustom),
			},
		})
	})
	return nixGram
}
