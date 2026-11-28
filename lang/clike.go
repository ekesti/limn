package lang

import (
	"strings"
	"sync"

	"github.com/ekesti/limn"
)

var (
	goOnce, jsOnce, tsOnce, jsxOnce, tsxOnce sync.Once
	cOnce, cppOnce, csOnce, javaOnce, ktOnce sync.Once
	swiftOnce, rsOnce, zigOnce, dartOnce     sync.Once
	phpOnce, sqlOnce                         sync.Once
	goGram, jsGram, tsGram, jsxGram, tsxGram *limn.Grammar
	cGram, cppGram, csGram, javaGram, ktGram *limn.Grammar
	swiftGram, rsGram, zigGram, dartGram     *limn.Grammar
	phpGram, sqlGram                         *limn.Grammar
)

const (
	jsKeywords = "as async await break case catch class const continue debugger default delete do else enum export extends finally for from function get if import in instanceof let new of return set static super switch this throw try typeof var void while with yield"
	jsConsts   = "true false null undefined NaN Infinity"
)

// Go returns the Go grammar.
func Go() *limn.Grammar {
	goOnce.Do(func() {
		goGram = limn.NewCodeGrammar("go", limn.CodeSpec{
			LineComments:    []string{"//"},
			BlockComments:   []limn.BlockComment{{Open: "/*", Close: "*/"}},
			TodoInComments:  true,
			Quotes:          "\"'`",
			MultiLineQuotes: "`",
			RawQuotes:       "`",
			StringEscapes:   true,
			Keywords:        "break case chan const continue default defer else fallthrough for func go goto if import interface map package range return select struct switch type var",
			Types:           "any bool byte comparable complex64 complex128 error float32 float64 int int8 int16 int32 int64 rune string uint uint8 uint16 uint32 uint64 uintptr",
			Constants:       "true false nil iota",
		}, "golang")
	})
	return goGram
}

// JS returns the JavaScript grammar.
func JS() *limn.Grammar {
	jsOnce.Do(func() {
		jsGram = limn.NewCodeGrammar("js", limn.CodeSpec{
			LineComments:    []string{"//"},
			BlockComments:   []limn.BlockComment{{Open: "/*", Close: "*/"}},
			TodoInComments:  true,
			Quotes:          "\"'`",
			MultiLineQuotes: "`",
			StringEscapes:   true,
			Interp:          limn.InterpDollarBrace,
			InterpQuotes:    "`",
			SlashRegex:      true,
			ExtraIdentBytes: "$",
			Keywords:        jsKeywords,
			Constants:       jsConsts,
		}, "javascript", "mjs", "cjs")
	})
	return jsGram
}

// TS returns the TypeScript grammar.
func TS() *limn.Grammar {
	tsOnce.Do(func() {
		tsGram = limn.NewCodeGrammar("ts", limn.CodeSpec{
			LineComments:    []string{"//"},
			BlockComments:   []limn.BlockComment{{Open: "/*", Close: "*/"}},
			TodoInComments:  true,
			Quotes:          "\"'`",
			MultiLineQuotes: "`",
			StringEscapes:   true,
			Interp:          limn.InterpDollarBrace,
			InterpQuotes:    "`",
			SlashRegex:      true,
			AtDecorator:     true,
			ExtraIdentBytes: "$",
			Keywords:        jsKeywords + " abstract asserts declare implements infer interface is keyof module namespace override private protected public readonly satisfies type using",
			Types:           "any bigint boolean never number object string symbol unknown void",
			Constants:       jsConsts,
		}, "typescript", "mts", "cts")
	})
	return tsGram
}

// JSX returns the JSX grammar.
func JSX() *limn.Grammar {
	jsxOnce.Do(func() {
		jsxGram = limn.NewCodeGrammar("jsx", limn.CodeSpec{
			LineComments:    []string{"//"},
			BlockComments:   []limn.BlockComment{{Open: "/*", Close: "*/"}},
			TodoInComments:  true,
			Quotes:          "\"'`",
			MultiLineQuotes: "`",
			StringEscapes:   true,
			Interp:          limn.InterpDollarBrace,
			InterpQuotes:    "`",
			SlashRegex:      true,
			ExtraIdentBytes: "$",
			Keywords:        jsKeywords,
			Constants:       jsConsts,
			CustomChars:     "<",
			Custom: func(src string, pos int, canPrecedeRegex bool, e *limn.Emitter) int {
				return tryJSXTag(src, pos, canPrecedeRegex, JS(), e)
			},
		})
	})
	return jsxGram
}

// TSX returns the TSX grammar.
func TSX() *limn.Grammar {
	tsxOnce.Do(func() {
		tsxGram = limn.NewCodeGrammar("tsx", limn.CodeSpec{
			LineComments:    []string{"//"},
			BlockComments:   []limn.BlockComment{{Open: "/*", Close: "*/"}},
			TodoInComments:  true,
			Quotes:          "\"'`",
			MultiLineQuotes: "`",
			StringEscapes:   true,
			Interp:          limn.InterpDollarBrace,
			InterpQuotes:    "`",
			SlashRegex:      true,
			AtDecorator:     true,
			ExtraIdentBytes: "$",
			Keywords:        jsKeywords + " abstract asserts declare implements infer interface is keyof module namespace override private protected public readonly satisfies type using",
			Types:           "any bigint boolean never number object string symbol unknown void",
			Constants:       jsConsts,
			CustomChars:     "<",
			Custom: func(src string, pos int, canPrecedeRegex bool, e *limn.Emitter) int {
				return tryJSXTag(src, pos, canPrecedeRegex, TS(), e)
			},
		})
	})
	return tsxGram
}

// C returns the C grammar.
func C() *limn.Grammar {
	cOnce.Do(func() {
		cGram = limn.NewCodeGrammar("c", limn.CodeSpec{
			LineComments:   []string{"//"},
			BlockComments:  []limn.BlockComment{{Open: "/*", Close: "*/"}},
			TodoInComments: true,
			CPreprocessor:  true,
			Quotes:         "\"'",
			StringEscapes:  true,
			Keywords:       "alignas alignof auto break case const constexpr continue default do else enum extern for goto if inline register restrict return sizeof static static_assert struct switch thread_local typedef typeof union volatile while",
			Types:          "bool char double float int long short signed unsigned void size_t ssize_t ptrdiff_t int8_t int16_t int32_t int64_t uint8_t uint16_t uint32_t uint64_t FILE",
			Constants:      "true false NULL nullptr",
		}, "h")
	})
	return cGram
}

// CPP returns the C++ grammar.
func CPP() *limn.Grammar {
	cppOnce.Do(func() {
		cppGram = limn.NewCodeGrammar("cpp", limn.CodeSpec{
			LineComments:   []string{"//"},
			BlockComments:  []limn.BlockComment{{Open: "/*", Close: "*/"}},
			TodoInComments: true,
			CPreprocessor:  true,
			Quotes:         "\"'",
			StringEscapes:  true,
			Keywords:       "alignas alignof and and_eq asm auto bitand bitor break case catch class compl concept const consteval constexpr constinit const_cast continue co_await co_return co_yield decltype default delete do dynamic_cast else enum explicit export extern final for friend goto if inline mutable namespace new noexcept not not_eq operator or or_eq override private protected public register reinterpret_cast requires return sizeof static static_assert static_cast struct switch template this thread_local throw try typedef typeid typename union using virtual volatile while xor xor_eq",
			Types:          "bool char char8_t char16_t char32_t double float int long short signed unsigned void wchar_t size_t int8_t int16_t int32_t int64_t uint8_t uint16_t uint32_t uint64_t std string string_view vector map unordered_map optional variant span unique_ptr shared_ptr",
			Constants:      "true false NULL nullptr",
			CustomChars:    "R",
			Custom:         tryCPPRawString,
		}, "c++", "cc", "cxx", "hpp")
	})
	return cppGram
}

// CSharp returns the C# grammar.
func CSharp() *limn.Grammar {
	csOnce.Do(func() {
		csGram = limn.NewCodeGrammar("cs", limn.CodeSpec{
			LineComments:   []string{"//"},
			BlockComments:  []limn.BlockComment{{Open: "/*", Close: "*/"}},
			TodoInComments: true,
			CPreprocessor:  true,
			Quotes:         "\"'",
			StringEscapes:  true,
			Keywords:       "abstract as async await base break case catch checked class const continue default delegate do else enum event explicit extern finally fixed for foreach get goto if implicit in interface internal is lock namespace new operator out override params private protected public readonly ref required return sealed set sizeof stackalloc static struct switch this throw try typeof unchecked unsafe using var virtual volatile when where while yield",
			Types:          "bool byte char decimal double float int long nint nuint object sbyte short string uint ulong ushort void dynamic Task List Dictionary",
			Constants:      "true false null",
		}, "csharp", "c#")
	})
	return csGram
}

// Java returns the Java grammar.
func Java() *limn.Grammar {
	javaOnce.Do(func() {
		javaGram = limn.NewCodeGrammar("java", limn.CodeSpec{
			LineComments:    []string{"//"},
			BlockComments:   []limn.BlockComment{{Open: "/*", Close: "*/"}},
			TodoInComments:  true,
			Quotes:          "\"'",
			TripleQuotes:    true,
			StringEscapes:   true,
			AtDecorator:     true,
			ExtraIdentBytes: "$",
			Keywords:        "abstract assert break case catch class const continue default do else enum exports extends final finally for goto if implements import instanceof interface module native new non-sealed open opens package permits private protected public record requires return sealed static strictfp super switch synchronized this throw throws to transient transitive try uses var volatile when while with yield",
			Types:           "boolean byte char double float int long short void Boolean Byte Character Double Float Integer Long Short String Object List Map Set Optional",
			Constants:       "true false null",
		})
	})
	return javaGram
}

// Kotlin returns the Kotlin grammar.
func Kotlin() *limn.Grammar {
	ktOnce.Do(func() {
		ktGram = limn.NewCodeGrammar("kt", limn.CodeSpec{
			LineComments:        []string{"//"},
			BlockComments:       []limn.BlockComment{{Open: "/*", Close: "*/"}},
			NestedBlockComments: true,
			TodoInComments:      true,
			Quotes:              "\"'",
			TripleQuotes:        true,
			StringEscapes:       true,
			Interp:              limn.InterpDollarBrace,
			InterpQuotes:        "\"",
			AtDecorator:         true,
			Keywords:            "abstract actual annotation as break by catch class companion const constructor continue crossinline data delegate do dynamic else enum expect external final finally for fun get if import in infix init inline inner interface internal is lateinit noinline object open operator out override package private protected public reified return sealed set super suspend tailrec this throw try typealias val var vararg when where while",
			Types:               "Any Boolean Byte Char Double Float Int Long Nothing Number Short String Unit Array List MutableList Map MutableMap Set Pair Result",
			Constants:           "true false null",
		}, "kotlin", "kts")
	})
	return ktGram
}

// Swift returns the Swift grammar.
func Swift() *limn.Grammar {
	swiftOnce.Do(func() {
		swiftGram = limn.NewCodeGrammar("swift", limn.CodeSpec{
			LineComments:        []string{"//"},
			BlockComments:       []limn.BlockComment{{Open: "/*", Close: "*/"}},
			NestedBlockComments: true,
			TodoInComments:      true,
			Quotes:              "\"'",
			TripleQuotes:        true,
			StringEscapes:       true,
			Interp:              limn.InterpBackslashParen,
			AtDecorator:         true,
			Keywords:            "actor any as associatedtype async await break case catch class continue default defer do else enum extension fallthrough fileprivate final for func guard if import in init inout internal is isolated lazy let mutating nonisolated nonmutating open operator optional override private protocol public repeat required rethrows return self Self some static struct subscript super switch throw throws try typealias unowned var weak where while",
			Types:               "Any AnyObject Bool Character Double Float Int Int8 Int16 Int32 Int64 UInt String Void Array Dictionary Set Optional Result Never",
			Constants:           "true false nil",
		})
	})
	return swiftGram
}

// Rust returns the Rust grammar.
func Rust() *limn.Grammar {
	rsOnce.Do(func() {
		rsGram = limn.NewCodeGrammar("rs", limn.CodeSpec{
			LineComments:        []string{"//"},
			BlockComments:       []limn.BlockComment{{Open: "/*", Close: "*/"}},
			NestedBlockComments: true,
			TodoInComments:      true,
			RustStrings:         true,
			MacroBang:           true,
			Quotes:              "\"'",
			MultiLineQuotes:     "\"",
			StringEscapes:       true,
			Keywords:            "as async await break const continue crate dyn else enum extern fn for if impl in let loop match mod move mut pub ref return self Self static struct super trait type union unsafe use where while yield",
			Types:               "bool char f32 f64 i8 i16 i32 i64 i128 isize str u8 u16 u32 u64 u128 usize Box Option Result String Vec Cow Arc Rc",
			Constants:           "true false None Some Ok Err",
			CustomChars:         "#",
			Custom:              tryRustCustom,
		}, "rust")
	})
	return rsGram
}

// Zig returns the Zig grammar.
func Zig() *limn.Grammar {
	zigOnce.Do(func() {
		zigGram = limn.NewCodeGrammar("zig", limn.CodeSpec{
			LineComments:   []string{"//"},
			TodoInComments: true,
			Quotes:         "\"'",
			StringEscapes:  true,
			Keywords:       "addrspace align allowzero and anyframe anytype asm async await break callconv catch comptime const continue defer else enum errdefer error export extern fn for if inline linksection noalias noinline nosuspend or orelse packed pub resume return struct suspend switch test threadlocal try union unreachable usingnamespace var volatile while",
			Types:          "bool comptime_float comptime_int f16 f32 f64 f80 f128 i8 i16 i32 i64 i128 isize noreturn type u8 u16 u32 u64 u128 usize void anyerror",
			Constants:      "true false null undefined",
			CustomChars:    "\\@",
			Custom:         tryZigCustom,
		})
	})
	return zigGram
}

// Dart returns the Dart grammar.
func Dart() *limn.Grammar {
	dartOnce.Do(func() {
		dartGram = limn.NewCodeGrammar("dart", limn.CodeSpec{
			LineComments:        []string{"//"},
			BlockComments:       []limn.BlockComment{{Open: "/*", Close: "*/"}},
			NestedBlockComments: true,
			TodoInComments:      true,
			Quotes:              "\"'",
			TripleQuotes:        true,
			StringEscapes:       true,
			Interp:              limn.InterpDollarBrace,
			AtDecorator:         true,
			ExtraIdentBytes:     "$",
			Keywords:            "abstract as assert async await base break case catch class const continue covariant default deferred do dynamic else enum export extends extension external factory final finally for get hide if implements import in interface is late library mixin new on operator part required rethrow return sealed set show static super switch sync this throw try typedef var void when while with yield",
			Types:               "bool double int num String Object List Map Set Future Stream Iterable dynamic Never",
			Constants:           "true false null",
		})
	})
	return dartGram
}

// PHP returns the PHP grammar.
func PHP() *limn.Grammar {
	phpOnce.Do(func() {
		phpGram = limn.NewCodeGrammar("php", limn.CodeSpec{
			LineComments:    []string{"//", "#"},
			BlockComments:   []limn.BlockComment{{Open: "/*", Close: "*/"}},
			TodoInComments:  true,
			Quotes:          "\"'",
			MultiLineQuotes: "\"'",
			RawQuotes:       "'",
			StringEscapes:   true,
			Interp:          limn.InterpDollarBrace,
			InterpQuotes:    "\"",
			DollarVar:       true,
			Keywords:        "abstract and array as break callable case catch class clone const continue declare default die do echo else elseif empty enddeclare endfor endforeach endif endswitch endwhile enum eval exit extends final finally fn for foreach function global goto if implements include include_once instanceof insteadof interface isset list match namespace new or print private protected public readonly require require_once return static switch throw trait try unset use var while xor yield",
			Types:           "bool float int iterable mixed never object string void self parent",
			Constants:       "true false null TRUE FALSE NULL",
			CustomChars:     "<?",
			Custom: func(src string, pos int, _ bool, e *limn.Emitter) int {
				if strings.HasPrefix(src[pos:], "<?php") {
					e.Emit(pos, pos+5, limn.Keyword)
					return pos + 5
				}
				if strings.HasPrefix(src[pos:], "<?=") {
					e.Emit(pos, pos+3, limn.Keyword)
					return pos + 3
				}
				if strings.HasPrefix(src[pos:], "?>") {
					e.Emit(pos, pos+2, limn.Keyword)
					return pos + 2
				}
				return pos
			},
		})
	})
	return phpGram
}

// SQL returns the SQL grammar.
func SQL() *limn.Grammar {
	sqlOnce.Do(func() {
		sqlGram = limn.NewCodeGrammar("sql", limn.CodeSpec{
			LineComments:    []string{"--", "#"},
			BlockComments:   []limn.BlockComment{{Open: "/*", Close: "*/"}},
			TodoInComments:  true,
			Quotes:          "'\"",
			MultiLineQuotes: "'\"",
			RawQuotes:       "'\"",
			FoldCase:        true,
			Keywords:        "add all alter and any as asc begin between by case check column commit constraint create cross default delete desc distinct drop else end except exists explain foreign from full group having if in index inner insert intersect into is join key left like limit not nullif offset on or order outer primary recursive references returning right rollback select set table then to transaction truncate union unique update using values view when where with",
			Types:           "bigint binary bit blob boolean char clob date datetime decimal double float int integer json jsonb nchar numeric nvarchar real serial smallint text time timestamp uuid varbinary varchar",
			Constants:       "true false null",
		}, "postgres", "postgresql", "sqlite", "mysql")
	})
	return sqlGram
}

func tryJSXTag(src string, pos int, canPrecedeRegex bool, exprLang *limn.Grammar, e *limn.Emitter) int {
	if !canPrecedeRegex || src[pos] != '<' {
		return pos
	}
	n := len(src)
	if pos+1 >= n {
		return pos
	}
	next := src[pos+1]
	// Opening `<Tag`, closing `</Tag>`, or fragment `<>` / `</>`.
	if next != '>' && next != '/' && (next < 'a' || next > 'z') && (next < 'A' || next > 'Z') && next != '_' && next != '$' {
		return pos
	}
	cur := limn.Cursor{Src: src, Pos: pos}
	if cur.HasPrefix("<>") {
		e.Emit(pos, pos+2, limn.Punctuation)
		return pos + 2
	}
	if cur.HasPrefix("</>") {
		e.Emit(pos, pos+3, limn.Punctuation)
		return pos + 3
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
		return pos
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
			return cur.Pos + 1
		}
		return cur.Pos
	}

	// Parse attributes until `>` or `/>`.
	for cur.Pos < n {
		cur.SkipWhitespace()
		if cur.EOF() {
			return cur.Pos
		}
		if cur.HasPrefix("/>") {
			e.Emit(cur.Pos, cur.Pos+2, limn.Punctuation)
			return cur.Pos + 2
		}
		if cur.Peek() == '>' {
			e.Emit(cur.Pos, cur.Pos+1, limn.Punctuation)
			return cur.Pos + 1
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
	return cur.Pos
}

func tryCPPRawString(src string, pos int, _ bool, e *limn.Emitter) int {
	if src[pos] != 'R' || pos+1 >= len(src) || src[pos+1] != '"' {
		return pos
	}
	paren := strings.IndexByte(src[pos+2:], '(')
	if paren < 0 || paren > 16 {
		return pos
	}
	delim := src[pos+2 : pos+2+paren]
	if strings.ContainsAny(delim, " \t\n\r\\)") {
		return pos
	}
	closeSeq := ")" + delim + `"`
	bodyStart := pos + 2 + paren + 1
	if idx := strings.Index(src[bodyStart:], closeSeq); idx >= 0 {
		end := bodyStart + idx + len(closeSeq)
		e.Emit(pos, end, limn.String)
		return end
	}
	e.Emit(pos, len(src), limn.String)
	return len(src)
}

func tryRustCustom(src string, pos int, _ bool, e *limn.Emitter) int {
	n := len(src)
	// Attribute #[...] or #![...]
	if src[pos] == '#' && pos+1 < n && (src[pos+1] == '[' || (src[pos+1] == '!' && pos+2 < n && src[pos+2] == '[')) {
		cur := limn.Cursor{Src: src, Pos: pos + 1}
		if cur.Peek() == '!' {
			cur.Pos++
		}
		cur.Pos++ // '['
		cur.ScanBalanced('[', ']', true)
		e.Emit(pos, cur.Pos, limn.Variable)
		return cur.Pos
	}
	return pos
}

func tryZigCustom(src string, pos int, _ bool, e *limn.Emitter) int {
	n := len(src)
	// Zig multiline string literal: \\...
	if src[pos] == '\\' && pos+1 < n && src[pos+1] == '\\' {
		end := pos + 2
		if nl := strings.IndexByte(src[end:], '\n'); nl >= 0 {
			end += nl
		} else {
			end = n
		}
		e.Emit(pos, end, limn.String)
		return end
	}
	// Zig builtin @import, @as, etc.
	if src[pos] == '@' && pos+1 < n && isIdentStartByte(src[pos+1]) {
		end := pos + 2
		for end < n && isIdentByte(src[end]) {
			end++
		}
		e.Emit(pos, end, limn.Func)
		return end
	}
	return pos
}

func isIdentStartByte(c byte) bool {
	return (c >= 'a' && c <= 'z') || (c >= 'A' && c <= 'Z') || c == '_' || c >= 0x80
}

func isIdentByte(c byte) bool {
	return isIdentStartByte(c) || (c >= '0' && c <= '9')
}

func isDigit(c byte) bool {
	return c >= '0' && c <= '9'
}
