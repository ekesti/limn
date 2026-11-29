package lang

import (
	"strings"
	"sync"

	"github.com/ekesti/limn"
	"github.com/ekesti/limn/cursor"
)

var (
	tomlOnce, iniOnce, gqlOnce     sync.Once
	protoOnce, hclOnce, prismaOnce sync.Once
	cmakeOnce, nginxOnce           sync.Once
	tomlGram, iniGram, gqlGram     *limn.Grammar
	protoGram, hclGram, prismaGram *limn.Grammar
	cmakeGram, nginxGram           *limn.Grammar
)

func scanTOML(src string, e *limn.Emitter) {
	n := len(src)
	i := 0
	lineStart := true
	expectVal := false

	for i < n && !e.Stopped() {
		ch := src[i]
		switch {
		case ch == '\n':
			lineStart = true
			expectVal = false
			i++
		case ch == ' ' || ch == '\t' || ch == '\r':
			i++
		case ch == '#':
			end := i + 1
			if nl := strings.IndexByte(src[end:], '\n'); nl >= 0 {
				end += nl
			} else {
				end = n
			}
			cursor.EmitCommentWithTodo(src, i, end, e)
			i = end
		case lineStart && !expectVal && ch == '[':
			end := i + 1
			for end < n && src[end] != '\n' && src[end] != '#' {
				end++
			}
			for end > i && (src[end-1] == ' ' || src[end-1] == '\t') {
				end--
			}
			e.Emit(i, end, limn.Section)
			i = end
			lineStart = false
		case ch == '"' || ch == '\'':
			raw := ch == '\''
			triple := i+2 < n && src[i+1] == ch && src[i+2] == ch
			start := i
			if triple {
				i += 3
				closeSeq := src[start : start+3]
				if idx := strings.Index(src[i:], closeSeq); idx >= 0 {
					i += idx + 3
				} else {
					i = n
				}
			} else {
				cur := cursor.Cursor{Src: src, Pos: i}
				cur.ScanQuoted(ch, false, raw)
				i = cur.Pos
			}
			if expectVal {
				e.Emit(start, i, limn.String)
			} else {
				e.Emit(start, i, limn.Property)
			}
			lineStart = false
		case ch == '=':
			e.Emit(i, i+1, limn.Operator)
			i++
			expectVal = true
			lineStart = false
		case ch == '{' || ch == '}' || ch == '[' || ch == ']' || ch == ',' || ch == '.':
			e.Emit(i, i+1, limn.Punctuation)
			i++
			lineStart = false
		case expectVal && isDigit(ch):
			s := i
			for i < n && (isDigit(src[i]) || src[i] == '.' || src[i] == '_' || src[i] == '-' || src[i] == ':' || src[i] == 'T' || src[i] == 'Z' || src[i] == '+' || src[i] == 'x' || src[i] == 'o' || src[i] == 'b' || (src[i] >= 'a' && src[i] <= 'f') || (src[i] >= 'A' && src[i] <= 'F')) {
				i++
			}
			e.Emit(s, i, limn.Number)
			lineStart = false
		case expectVal && (ch == '+' || ch == '-') && i+1 < n && isDigit(src[i+1]):
			s := i
			i++
			for i < n && (isDigit(src[i]) || src[i] == '.' || src[i] == '_' || src[i] == 'e' || src[i] == 'E') {
				i++
			}
			e.Emit(s, i, limn.Number)
			lineStart = false
		case isIdentStartByte(ch) || (!expectVal && isDigit(ch)):
			s := i
			i++
			for i < n && (isIdentByte(src[i]) || src[i] == '-') {
				i++
			}
			w := src[s:i]
			if !expectVal {
				e.Emit(s, i, limn.Property)
			} else if w == "true" || w == "false" {
				e.Emit(s, i, limn.Constant)
			} else if w == "inf" || w == "nan" {
				e.Emit(s, i, limn.Number)
			}
			lineStart = false
		default:
			i++
			lineStart = false
		}
	}
}

func scanINI(src string, e *limn.Emitter) {
	n := len(src)
	pos := 0
	for pos < n && !e.Stopped() {
		nl := strings.IndexByte(src[pos:], '\n')
		end := n
		if nl >= 0 {
			end = pos + nl
		}
		i := pos
		for i < end && (src[i] == ' ' || src[i] == '\t') {
			i++
		}
		if i < end {
			switch src[i] {
			case '#', ';':
				cursor.EmitCommentWithTodo(src, i, end, e)
			case '[':
				e.Emit(i, end, limn.Section)
			default:
				if eq := strings.IndexAny(src[i:end], "=:"); eq > 0 {
					sep := i + eq
					keyEnd := sep
					for keyEnd > i && (src[keyEnd-1] == ' ' || src[keyEnd-1] == '\t') {
						keyEnd--
					}
					e.Emit(i, keyEnd, limn.Property)
					e.Emit(sep, sep+1, limn.Operator)
					val := sep + 1
					for val < end && (src[val] == ' ' || src[val] == '\t') {
						val++
					}
					if val < end {
						if src[val] == '"' || src[val] == '\'' {
							e.Emit(val, end, limn.String)
						} else {
							w := strings.TrimSpace(src[val:end])
							switch w {
							case "true", "false", "yes", "no", "on", "off":
								e.Emit(val, val+len(w), limn.Constant)
							default:
								if looksLikeNumber(w) {
									e.Emit(val, val+len(w), limn.Number)
								} else {
									e.Emit(val, end, limn.String)
								}
							}
						}
					}
				}
			}
		}
		if nl < 0 {
			break
		}
		pos = end + 1
	}
}

// TOML returns the TOML grammar.
func TOML() *limn.Grammar {
	tomlOnce.Do(func() {
		tomlGram = limn.NewGrammar("toml", scanTOML)
	})
	return tomlGram
}

// INI returns the INI / conf / dotenv grammar.
func INI() *limn.Grammar {
	iniOnce.Do(func() {
		iniGram = limn.NewGrammar("ini", scanINI, "conf", "cfg", "properties", "dotenv", "env")
	})
	return iniGram
}

// GraphQL returns the GraphQL grammar.
func GraphQL() *limn.Grammar {
	gqlOnce.Do(func() {
		gqlGram = buildCodeGrammar(specGraphql)
	})
	return gqlGram
}

// Proto returns the Protocol Buffers grammar.
func Proto() *limn.Grammar {
	protoOnce.Do(func() {
		protoGram = buildCodeGrammar(specProto)
	})
	return protoGram
}

// HCL returns the HCL / Terraform grammar.
func HCL() *limn.Grammar {
	hclOnce.Do(func() {
		hclGram = buildCodeGrammar(specHcl)
	})
	return hclGram
}

// Prisma returns the Prisma schema grammar.
func Prisma() *limn.Grammar {
	prismaOnce.Do(func() {
		prismaGram = buildCodeGrammar(specPrisma)
	})
	return prismaGram
}

// CMake returns the CMake grammar.
func CMake() *limn.Grammar {
	cmakeOnce.Do(func() {
		cmakeGram = buildCodeGrammar(specCmake)
	})
	return cmakeGram
}

// Nginx returns the Nginx configuration grammar.
func Nginx() *limn.Grammar {
	nginxOnce.Do(func() {
		nginxGram = buildCodeGrammar(specNginx)
	})
	return nginxGram
}
