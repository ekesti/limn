package lang

import (
	"strings"
	"sync"

	"github.com/ekesti/limn"
)

var (
	goOnce, cOnce, cppOnce, csOnce sync.Once
	javaOnce, ktOnce, swiftOnce    sync.Once
	rsOnce, zigOnce, dartOnce      sync.Once
	phpOnce, sqlOnce               sync.Once
	goGram, cGram, cppGram, csGram *limn.Grammar
	javaGram, ktGram, swiftGram    *limn.Grammar
	rsGram, zigGram, dartGram      *limn.Grammar
	phpGram, sqlGram               *limn.Grammar
)

// Go returns the Go grammar.
func Go() *limn.Grammar {
	goOnce.Do(func() {
		goGram = buildCodeGrammar("go", codeConfig{
			lineComments:      []string{"//"},
			blockOpen:         "/*",
			blockClose:        "*/",
			todo:              true,
			quotes:            "\"'`",
			multiLineQuotes:   "`",
			rawQuotes:         "`",
			escapes:           true,
			keywords:          "break case chan const continue default defer else fallthrough for func go goto if import interface map package range return select struct switch type var",
			types:             "any bool byte comparable complex64 complex128 error float32 float64 int int8 int16 int32 int64 rune string uint uint8 uint16 uint32 uint64 uintptr",
			constants:         "true false nil iota",
			typeIntroKeywords: "type",
		}, "golang")
	})
	return goGram
}

// C returns the C grammar.
func C() *limn.Grammar {
	cOnce.Do(func() {
		cGram = buildCodeGrammar("c", codeConfig{
			lineComments:      []string{"//"},
			blockOpen:         "/*",
			blockClose:        "*/",
			todo:              true,
			quotes:            "\"'",
			escapes:           true,
			keywords:          "alignas alignof auto break case const constexpr continue default do else enum extern for goto if inline register restrict return sizeof static static_assert struct switch thread_local typedef typeof union volatile while",
			types:             "bool char double float int long short signed unsigned void size_t ssize_t ptrdiff_t int8_t int16_t int32_t int64_t uint8_t uint16_t uint32_t uint64_t FILE",
			constants:         "true false NULL nullptr",
			typeIntroKeywords: "struct enum union typedef",
			extraRules: []limn.StateRule{
				limn.LineStartRule("#", func(src string, pos int, _ bool, e *limn.Emitter) limn.StepResult {
					return scanCPreprocessor(src, pos, cGram, e)
				}),
			},
		}, "h")
	})
	return cGram
}

// CPP returns the C++ grammar.
func CPP() *limn.Grammar {
	cppOnce.Do(func() {
		cppGram = buildCodeGrammar("cpp", codeConfig{
			lineComments:      []string{"//"},
			blockOpen:         "/*",
			blockClose:        "*/",
			todo:              true,
			quotes:            "\"'",
			escapes:           true,
			keywords:          "alignas alignof and and_eq asm auto bitand bitor break case catch class compl concept const consteval constexpr constinit const_cast continue co_await co_return co_yield decltype default delete do dynamic_cast else enum explicit export extern final for friend goto if inline mutable namespace new noexcept not not_eq operator or or_eq override private protected public register reinterpret_cast requires return sizeof static static_assert static_cast struct switch template this thread_local throw try typedef typeid typename union using virtual volatile while xor xor_eq",
			types:             "bool char char8_t char16_t char32_t double float int long short signed unsigned void wchar_t size_t int8_t int16_t int32_t int64_t uint8_t uint16_t uint32_t uint64_t std string string_view vector map unordered_map optional variant span unique_ptr shared_ptr",
			constants:         "true false NULL nullptr",
			typeIntroKeywords: "class struct enum union typename typedef concept new",
			extraRules: []limn.StateRule{
				limn.LineStartRule("#", func(src string, pos int, _ bool, e *limn.Emitter) limn.StepResult {
					return scanCPreprocessor(src, pos, cppGram, e)
				}),
				limn.CustomRule("R", tryCPPRawString),
			},
		}, "c++", "cc", "cxx", "hpp")
	})
	return cppGram
}

// CSharp returns the C# grammar.
func CSharp() *limn.Grammar {
	csOnce.Do(func() {
		csGram = buildCodeGrammar("cs", codeConfig{
			lineComments:      []string{"//"},
			blockOpen:         "/*",
			blockClose:        "*/",
			todo:              true,
			quotes:            "\"'",
			escapes:           true,
			keywords:          "abstract as async await base break case catch checked class const continue default delegate do else enum event explicit extern finally fixed for foreach get goto if implicit in interface internal is lock namespace new operator out override params private protected public readonly ref required return sealed set sizeof stackalloc static struct switch this throw try typeof unchecked unsafe using var virtual volatile when where while yield",
			types:             "bool byte char decimal double float int long nint nuint object sbyte short string uint ulong ushort void dynamic Task List Dictionary",
			constants:         "true false null",
			typeIntroKeywords: "class struct interface enum record new as is",
			extraRules: []limn.StateRule{
				limn.LineStartRule("#", func(src string, pos int, _ bool, e *limn.Emitter) limn.StepResult {
					return scanCPreprocessor(src, pos, csGram, e)
				}),
			},
		}, "csharp", "c#")
	})
	return csGram
}

// Java returns the Java grammar.
func Java() *limn.Grammar {
	javaOnce.Do(func() {
		javaGram = buildCodeGrammar("java", codeConfig{
			lineComments:      []string{"//"},
			blockOpen:         "/*",
			blockClose:        "*/",
			todo:              true,
			quotes:            "\"'",
			tripleQuotes:      true,
			escapes:           true,
			extraIdent:        "$",
			keywords:          "abstract assert break case catch class const continue default do else enum exports extends final finally for goto if implements import instanceof interface module native new non-sealed open opens package permits private protected public record requires return sealed static strictfp super switch synchronized this throw throws to transient transitive try uses var volatile when while with yield",
			types:             "boolean byte char double float int long short void Boolean Byte Character Double Float Integer Long Short String Object List Map Set Optional",
			constants:         "true false null",
			typeIntroKeywords: "class interface enum record extends implements new instanceof",
			extraRules: []limn.StateRule{
				limn.PrefixIdent('@', "", limn.Variable),
			},
		})
	})
	return javaGram
}

// Kotlin returns the Kotlin grammar.
func Kotlin() *limn.Grammar {
	ktOnce.Do(func() {
		ktGram = buildCodeGrammar("kt", codeConfig{
			lineComments:      []string{"//"},
			blockOpen:         "/*",
			blockClose:        "*/",
			nestedComments:    true,
			todo:              true,
			quotes:            "\"'",
			tripleQuotes:      true,
			escapes:           true,
			interp:            interpDollarBrace,
			interpQuotes:      "\"",
			keywords:          "abstract actual annotation as break by catch class companion const constructor continue crossinline data delegate do dynamic else enum expect external final finally for fun get if import in infix init inline inner interface internal is lateinit noinline object open operator out override package private protected public reified return sealed set super suspend tailrec this throw try typealias val var vararg when where while",
			types:             "Any Boolean Byte Char Double Float Int Long Nothing Number Short String Unit Array List MutableList Map MutableMap Set Pair Result",
			constants:         "true false null",
			typeIntroKeywords: "class interface object enum typealias as is",
			extraRules: []limn.StateRule{
				limn.PrefixIdent('@', "", limn.Variable),
			},
		}, "kotlin", "kts")
	})
	return ktGram
}

// Swift returns the Swift grammar.
func Swift() *limn.Grammar {
	swiftOnce.Do(func() {
		swiftGram = buildCodeGrammar("swift", codeConfig{
			lineComments:      []string{"//"},
			blockOpen:         "/*",
			blockClose:        "*/",
			nestedComments:    true,
			todo:              true,
			quotes:            "\"'",
			tripleQuotes:      true,
			escapes:           true,
			interp:            interpBackslashParen,
			keywords:          "actor any as associatedtype async await break case catch class continue default defer do else enum extension fallthrough fileprivate final for func guard if import in init inout internal is isolated lazy let mutating nonisolated nonmutating open operator optional override private protocol public repeat required rethrows return self Self some static struct subscript super switch throw throws try typealias unowned var weak where while",
			types:             "Any AnyObject Bool Character Double Float Int Int8 Int16 Int32 Int64 UInt String Void Array Dictionary Set Optional Result Never",
			constants:         "true false nil",
			typeIntroKeywords: "class struct enum protocol extension typealias as is",
			arrowReturnType:   true,
			extraRules: []limn.StateRule{
				limn.PrefixIdent('@', "", limn.Variable),
			},
		})
	})
	return swiftGram
}

// Rust returns the Rust grammar.
func Rust() *limn.Grammar {
	rsOnce.Do(func() {
		rsGram = buildCodeGrammar("rs", codeConfig{
			lineComments:      []string{"//"},
			blockOpen:         "/*",
			blockClose:        "*/",
			nestedComments:    true,
			todo:              true,
			quotes:            "\"",
			multiLineQuotes:   "\"",
			escapes:           true,
			keywords:          "as async await break const continue crate dyn else enum extern fn for if impl in let loop match mod move mut pub ref return self Self static struct super trait type union unsafe use where while yield",
			types:             "bool char f32 f64 i8 i16 i32 i64 i128 isize str u8 u16 u32 u64 u128 usize Box Option Result String Vec Cow Arc Rc",
			constants:         "true false None Some Ok Err",
			typeIntroKeywords: "struct enum trait type impl",
			arrowReturnType:   true,
			macroBang:         true,
			extraRules: []limn.StateRule{
				limn.CustomRule("#", tryRustCustom),
				limn.CustomRule("rbc", tryRustString),
				limn.CustomRule("'", scanRustLifetimeOrChar),
			},
		}, "rust")
	})
	return rsGram
}

// Zig returns the Zig grammar.
func Zig() *limn.Grammar {
	zigOnce.Do(func() {
		zigGram = buildCodeGrammar("zig", codeConfig{
			lineComments: []string{"//"},
			todo:         true,
			quotes:       "\"'",
			escapes:      true,
			keywords:     "addrspace align allowzero and anyframe anytype asm async await break callconv catch comptime const continue defer else enum errdefer error export extern fn for if inline linksection noalias noinline nosuspend or orelse packed pub resume return struct suspend switch test threadlocal try union unreachable usingnamespace var volatile while",
			types:        "bool comptime_float comptime_int f16 f32 f64 f80 f128 i8 i16 i32 i64 i128 isize noreturn type u8 u16 u32 u64 u128 usize void anyerror",
			constants:    "true false null undefined",
			extraRules: []limn.StateRule{
				limn.CustomRule("\\@", tryZigCustom),
			},
		})
	})
	return zigGram
}

// Dart returns the Dart grammar.
func Dart() *limn.Grammar {
	dartOnce.Do(func() {
		dartGram = buildCodeGrammar("dart", codeConfig{
			lineComments:      []string{"//"},
			blockOpen:         "/*",
			blockClose:        "*/",
			nestedComments:    true,
			todo:              true,
			quotes:            "\"'",
			tripleQuotes:      true,
			escapes:           true,
			interp:            interpDollarBrace,
			extraIdent:        "$",
			keywords:          "abstract as assert async await base break case catch class const continue covariant default deferred do dynamic else enum export extends extension external factory final finally for get hide if implements import in interface is late library mixin new on operator part required rethrow return sealed set show static super switch sync this throw try typedef var void when while with yield",
			types:             "bool double int num String Object List Map Set Future Stream Iterable dynamic Never",
			constants:         "true false null",
			typeIntroKeywords: "class mixin enum interface extension typedef extends implements new as is",
			extraRules: []limn.StateRule{
				limn.PrefixIdent('@', "", limn.Variable),
			},
		})
	})
	return dartGram
}

// PHP returns the PHP grammar.
func PHP() *limn.Grammar {
	phpOnce.Do(func() {
		phpGram = buildCodeGrammar("php", codeConfig{
			lineComments:      []string{"//", "#"},
			blockOpen:         "/*",
			blockClose:        "*/",
			todo:              true,
			quotes:            "\"'",
			multiLineQuotes:   "\"'",
			rawQuotes:         "'",
			escapes:           true,
			interp:            interpDollarBrace,
			interpQuotes:      "\"",
			keywords:          "abstract and array as break callable case catch class clone const continue declare default die do echo else elseif empty enddeclare endfor endforeach endif endswitch endwhile enum eval exit extends final finally fn for foreach function global goto if implements include include_once instanceof insteadof interface isset list match namespace new or print private protected public readonly require require_once return static switch throw trait try unset use var while xor yield",
			types:             "bool float int iterable mixed never object string void self parent",
			constants:         "true false null TRUE FALSE NULL",
			typeIntroKeywords: "class interface trait enum extends implements new instanceof",
			extraRules: []limn.StateRule{
				limn.CustomRule("<?", tryPHPTag),
				limn.PrefixIdent('$', "", limn.Variable),
			},
		})
	})
	return phpGram
}

// SQL returns the SQL grammar.
func SQL() *limn.Grammar {
	sqlOnce.Do(func() {
		sqlGram = buildCodeGrammar("sql", codeConfig{
			lineComments:    []string{"--", "#"},
			blockOpen:       "/*",
			blockClose:      "*/",
			todo:            true,
			quotes:          "'\"",
			multiLineQuotes: "'\"",
			rawQuotes:       "'\"",
			foldCase:        true,
			keywords:        "add all alter and any as asc begin between by case check column commit constraint create cross default delete desc distinct drop else end except exists explain foreign from full group having if in index inner insert intersect into is join key left like limit not nullif offset on or order outer primary recursive references returning right rollback select set table then to transaction truncate union unique update using values view when where with",
			types:           "bigint binary bit blob boolean char clob date datetime decimal double float int integer json jsonb nchar numeric nvarchar real serial smallint text time timestamp uuid varbinary varchar",
			constants:       "true false null",
		}, "postgres", "postgresql", "sqlite", "mysql")
	})
	return sqlGram
}

func scanCPreprocessor(src string, pos int, self *limn.Grammar, e *limn.Emitter) limn.StepResult {
	end := pos + 1
	if nl := strings.IndexByte(src[end:], '\n'); nl >= 0 {
		end += nl
	} else {
		end = len(src)
	}
	for end < len(src) && end > pos && src[end-1] == '\\' {
		nextNL := strings.IndexByte(src[end+1:], '\n')
		if nextNL < 0 {
			end = len(src)
			break
		}
		end = end + 1 + nextNL
	}

	cur := pos + 1
	for cur < end && (src[cur] == ' ' || src[cur] == '\t') {
		cur++
	}
	kwStart := cur
	for cur < end && isIdentByte(src[cur]) {
		cur++
	}
	if cur > kwStart {
		e.Emit(pos, cur, limn.Keyword)
		if src[kwStart:cur] == "include" {
			rest := cur
			for rest < end && (src[rest] == ' ' || src[rest] == '\t') {
				rest++
			}
			if rest < end && src[rest] == '<' {
				if closeIdx := strings.IndexByte(src[rest:end], '>'); closeIdx >= 0 {
					e.Emit(rest, rest+closeIdx+1, limn.String)
					return limn.StepResult{End: end, OK: true}
				}
			}
		}
	} else {
		e.Emit(pos, pos+1, limn.Keyword)
	}
	if cur < end {
		e.EmbedGrammar(src, cur, end, self, limn.Plain)
	}
	return limn.StepResult{End: end, OK: true}
}

func tryRustString(src string, pos int, _ bool, e *limn.Emitter) limn.StepResult {
	n := len(src)
	p := pos
	switch src[p] {
	case 'b', 'c':
		p++
		if p < n && src[p] == 'r' {
			p++
		}
	case 'r':
		p++
	}
	if p >= n {
		return limn.StepResult{}
	}
	// Normal b"..." or c"..."
	if src[pos] != 'r' && (p == pos+1) && src[p] == '"' {
		end := scanEscapedDelimString(src, pos, p+1, `"`, true, true, e)
		return limn.StepResult{End: end, OK: true}
	}
	// Raw r"...", br"...", cr"..."
	if src[p] == '"' {
		end := scanRawDelimString(src, pos, p+1, `"`)
		e.Emit(pos, end, limn.String)
		return limn.StepResult{End: end, OK: true}
	}
	// Raw hashed r#"..."#, br#"..."#, cr#"..."#
	if src[p] == '#' {
		hashes := 0
		for p < n && src[p] == '#' {
			hashes++
			p++
		}
		if p < n && src[p] == '"' {
			i := p + 1
			for i < n {
				if idx := strings.IndexByte(src[i:], '"'); idx >= 0 {
					qPos := i + idx + 1
					if qPos+hashes <= n {
						match := true
						for k := 0; k < hashes; k++ {
							if src[qPos+k] != '#' {
								match = false
								break
							}
						}
						if match {
							end := qPos + hashes
							e.Emit(pos, end, limn.String)
							return limn.StepResult{End: end, OK: true}
						}
					}
					i = qPos
					continue
				}
				break
			}
			e.Emit(pos, n, limn.String)
			return limn.StepResult{End: n, OK: true}
		}
	}
	return limn.StepResult{}
}

func scanRustLifetimeOrChar(src string, pos int, _ bool, e *limn.Emitter) limn.StepResult {
	n := len(src)
	if pos+1 >= n {
		e.Emit(pos, n, limn.Punctuation)
		return limn.StepResult{End: n, OK: true}
	}
	next := src[pos+1]
	if next == '\\' {
		escEnd := limn.ScanEscape(src, pos+1)
		if escEnd < n && src[escEnd] == '\'' {
			end := escEnd + 1
			e.Emit(pos, pos+1, limn.String)
			e.Emit(pos+1, escEnd, limn.Escape)
			e.Emit(escEnd, end, limn.String)
			return limn.StepResult{End: end, OK: true}
		}
		end := scanEscapedDelimString(src, pos, pos+1, `'`, false, true, e)
		return limn.StepResult{End: end, OK: true}
	}
	for k := 1; k <= 4 && pos+1+k < n; k++ {
		if src[pos+1+k] == '\n' {
			break
		}
		if src[pos+1+k] == '\'' {
			end := pos + 2 + k
			e.Emit(pos, end, limn.String)
			return limn.StepResult{End: end, OK: true}
		}
	}
	if isIdentStartByte(next) {
		end := pos + 2
		for end < n && isIdentByte(src[end]) {
			end++
		}
		if src[pos+1:end] == "static" {
			e.Emit(pos, end, limn.Keyword)
		} else {
			e.Emit(pos, end, limn.Type)
		}
		return limn.StepResult{End: end, OK: true}
	}
	e.Emit(pos, pos+1, limn.Punctuation)
	return limn.StepResult{End: pos + 1, OK: true}
}

func scanRawDelimString(src string, start, bodyPos int, closeDelim string) int {
	if idx := strings.Index(src[bodyPos:], closeDelim); idx >= 0 {
		return bodyPos + idx + len(closeDelim)
	}
	return len(src)
}

func scanEscapedDelimString(src string, start, bodyPos int, closeDelim string, multiline, escapes bool, e *limn.Emitter) int {
	n := len(src)
	i := bodyPos
	segStart := start
	for i < n {
		ch := src[i]
		if ch == '\n' && !multiline {
			e.Emit(segStart, i, limn.String)
			return i
		}
		if len(src)-i >= len(closeDelim) && src[i:i+len(closeDelim)] == closeDelim {
			i += len(closeDelim)
			e.Emit(segStart, i, limn.String)
			return i
		}
		if ch == '\\' {
			escEnd := limn.ScanEscape(src, i)
			if escapes {
				if i > segStart {
					e.Emit(segStart, i, limn.String)
				}
				e.Emit(i, escEnd, limn.Escape)
				segStart = escEnd
			}
			i = escEnd
			continue
		}
		i++
	}
	e.Emit(segStart, n, limn.String)
	return n
}

func tryCPPRawString(src string, pos int, _ bool, e *limn.Emitter) limn.StepResult {
	if src[pos] != 'R' || pos+1 >= len(src) || src[pos+1] != '"' {
		return limn.StepResult{}
	}
	paren := strings.IndexByte(src[pos+2:], '(')
	if paren < 0 || paren > 16 {
		return limn.StepResult{}
	}
	delim := src[pos+2 : pos+2+paren]
	if strings.ContainsAny(delim, " \t\n\r\\)") {
		return limn.StepResult{}
	}
	closeSeq := ")" + delim + `"`
	bodyStart := pos + 2 + paren + 1
	if idx := strings.Index(src[bodyStart:], closeSeq); idx >= 0 {
		end := bodyStart + idx + len(closeSeq)
		e.Emit(pos, end, limn.String)
		return limn.StepResult{End: end, OK: true}
	}
	e.Emit(pos, len(src), limn.String)
	return limn.StepResult{End: len(src), OK: true}
}

func tryRustCustom(src string, pos int, _ bool, e *limn.Emitter) limn.StepResult {
	n := len(src)
	if src[pos] == '#' && pos+1 < n && (src[pos+1] == '[' || (src[pos+1] == '!' && pos+2 < n && src[pos+2] == '[')) {
		cur := limn.Cursor{Src: src, Pos: pos + 1}
		if cur.Peek() == '!' {
			cur.Pos++
		}
		cur.Pos++
		cur.ScanBalanced('[', ']', true)
		e.Emit(pos, cur.Pos, limn.Variable)
		return limn.StepResult{End: cur.Pos, OK: true}
	}
	return limn.StepResult{}
}

func tryZigCustom(src string, pos int, _ bool, e *limn.Emitter) limn.StepResult {
	n := len(src)
	if src[pos] == '\\' && pos+1 < n && src[pos+1] == '\\' {
		end := pos + 2
		if nl := strings.IndexByte(src[end:], '\n'); nl >= 0 {
			end += nl
		} else {
			end = n
		}
		e.Emit(pos, end, limn.String)
		return limn.StepResult{End: end, OK: true}
	}
	if src[pos] == '@' && pos+1 < n && isIdentStartByte(src[pos+1]) {
		end := pos + 2
		for end < n && isIdentByte(src[end]) {
			end++
		}
		e.Emit(pos, end, limn.Func)
		return limn.StepResult{End: end, OK: true}
	}
	return limn.StepResult{}
}

func tryPHPTag(src string, pos int, _ bool, e *limn.Emitter) limn.StepResult {
	if strings.HasPrefix(src[pos:], "<?php") {
		e.Emit(pos, pos+5, limn.Keyword)
		return limn.StepResult{End: pos + 5, OK: true}
	}
	if strings.HasPrefix(src[pos:], "<?=") {
		e.Emit(pos, pos+3, limn.Keyword)
		return limn.StepResult{End: pos + 3, OK: true}
	}
	if strings.HasPrefix(src[pos:], "?>") {
		e.Emit(pos, pos+2, limn.Keyword)
		return limn.StepResult{End: pos + 2, OK: true}
	}
	return limn.StepResult{}
}
