package lang

import (
	"strings"

	"github.com/ekesti/limn"
	"github.com/ekesti/limn/cursor"
)

var tomlGram, iniGram, cmakeGram, nginxGram onceGrammar

func scanTOML(src string, e *limn.Emitter) {
	n := len(src)
	i := 0
	lineStart := true
	expectVal := false
	var stack [32]byte
	sp := 0

	for i < n && !e.Stopped() {
		ch := src[i]
		switch {
		case ch == '\n':
			lineStart = true
			if sp == 0 {
				expectVal = false
			}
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
		case sp == 0 && lineStart && !expectVal && ch == '[':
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
		case ch == '[':
			e.Emit(i, i+1, limn.Punctuation)
			if sp < len(stack) {
				stack[sp] = '['
				sp++
			}
			expectVal = true
			lineStart = false
			i++
		case ch == '{':
			e.Emit(i, i+1, limn.Punctuation)
			if sp < len(stack) {
				stack[sp] = '{'
				sp++
			}
			expectVal = false
			lineStart = false
			i++
		case ch == ']' || ch == '}':
			e.Emit(i, i+1, limn.Punctuation)
			if sp > 0 {
				sp--
			}
			expectVal = sp > 0 && stack[sp-1] == '['
			lineStart = false
			i++
		case ch == ',':
			e.Emit(i, i+1, limn.Punctuation)
			expectVal = sp > 0 && stack[sp-1] == '['
			lineStart = false
			i++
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
		case ch == '.':
			e.Emit(i, i+1, limn.Punctuation)
			i++
			lineStart = false
		case expectVal && cursor.IsDigit(ch):
			s := i
			for i < n && (cursor.IsDigit(src[i]) || src[i] == '.' || src[i] == '_' || src[i] == '-' || src[i] == ':' || src[i] == 'T' || src[i] == 'Z' || src[i] == '+' || src[i] == 'x' || src[i] == 'o' || src[i] == 'b' || (src[i] >= 'a' && src[i] <= 'f') || (src[i] >= 'A' && src[i] <= 'F')) {
				i++
			}
			e.Emit(s, i, limn.Number)
			lineStart = false
		case expectVal && (ch == '+' || ch == '-') && i+1 < n && cursor.IsDigit(src[i+1]):
			s := i
			i++
			for i < n && (cursor.IsDigit(src[i]) || src[i] == '.' || src[i] == '_' || src[i] == 'e' || src[i] == 'E') {
				i++
			}
			e.Emit(s, i, limn.Number)
			lineStart = false
		case cursor.IsIdentStart(ch) || (!expectVal && cursor.IsDigit(ch)):
			s := i
			i++
			for i < n && (cursor.IsIdentCont(src[i]) || src[i] == '-') {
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
	return tomlGram.get(func() *limn.Grammar {
		return limn.NewGrammar("toml", scanTOML)
	})
}

// INI returns the INI / conf / dotenv grammar.
func INI() *limn.Grammar {
	return iniGram.get(func() *limn.Grammar {
		return limn.NewGrammar("ini", scanINI, "conf", "cfg", "properties", "dotenv", "env")
	})
}

func wordSet(words string) map[string]struct{} {
	m := make(map[string]struct{})
	for _, w := range strings.Fields(words) {
		m[w] = struct{}{}
	}
	return m
}

var (
	cmakeKeywordSet = wordSet("add_compile_definitions add_compile_options add_custom_command add_custom_target add_definitions add_dependencies add_executable add_library add_link_options add_subdirectory add_test block break cmake_minimum_required cmake_policy configure_file continue else elseif endblock endforeach endfunction endif endmacro endwhile execute_process fetchcontent_declare fetchcontent_makeavailable file find_library find_package find_path find_program foreach function get_property if include include_directories install list macro mark_as_advanced math message option project return set set_property set_target_properties string target_compile_definitions target_compile_features target_compile_options target_include_directories target_link_directories target_link_libraries target_link_options target_sources unset while")
	cmakeConstSet   = wordSet("ON OFF TRUE FALSE YES NO NOTFOUND PUBLIC PRIVATE INTERFACE STATIC SHARED MODULE OBJECT IMPORTED REQUIRED QUIET CONFIG")
	nginxKeywordSet = wordSet("access_log add_header alias auth_basic autoindex client_max_body_size default_type deny error_log error_page events expires fastcgi_pass fastcgi_param gzip gzip_types http if include index keepalive_timeout limit_req limit_req_zone listen location log_format map pid proxy_buffering proxy_cache proxy_http_version proxy_pass proxy_read_timeout proxy_redirect proxy_set_header return rewrite root sendfile server server_name set ssl_certificate ssl_certificate_key ssl_ciphers ssl_protocols tcp_nodelay tcp_nopush try_files types upstream user worker_connections worker_processes")
	nginxConstSet   = wordSet("on off permanent redirect last break")
)

func scanDollarBraceVar(src string, i int, e *limn.Emitter) int {
	n := len(src)
	if i+1 < n && src[i+1] == '{' {
		cur := cursor.Cursor{Src: src, Pos: i + 2}
		cur.ScanBalanced('{', '}', false)
		e.Emit(i, cur.Pos, limn.Variable)
		return cur.Pos
	}
	if i+1 < n && cursor.IsIdentStart(src[i+1]) {
		s := i
		i += 2
		for i < n && cursor.IsIdentCont(src[i]) {
			i++
		}
		e.Emit(s, i, limn.Variable)
		return i
	}
	return i + 1
}

func isCMakeDelim(c byte) bool {
	return c == ' ' || c == '\t' || c == '\r' || c == '\n' ||
		c == '(' || c == ')' || c == '{' || c == '}' || c == '[' || c == ']' ||
		c == ';' || c == '#' || c == '"' || c == '$'
}

func scanCMake(src string, e *limn.Emitter) {
	n := len(src)
	i := 0
	parenDepth := 0
	for i < n && !e.Stopped() {
		ch := src[i]
		switch ch {
		case ' ', '\t', '\r', '\n':
			i++
		case '#':
			end := i + 1
			if nl := strings.IndexByte(src[end:], '\n'); nl >= 0 {
				end += nl
			} else {
				end = n
			}
			cursor.EmitCommentWithTodo(src, i, end, e)
			i = end
		case '"':
			i = scanStringDelim(src, i, i+1, `"`, true, false, true, e)
		case '(':
			e.Emit(i, i+1, limn.Punctuation)
			parenDepth++
			i++
		case ')':
			e.Emit(i, i+1, limn.Punctuation)
			if parenDepth > 0 {
				parenDepth--
			}
			i++
		case '{', '}', '[', ']', ';':
			e.Emit(i, i+1, limn.Punctuation)
			i++
		case '$':
			if strings.HasPrefix(src[i:], "$ENV{") {
				cur := cursor.Cursor{Src: src, Pos: i + 5}
				cur.ScanBalanced('{', '}', false)
				e.Emit(i, cur.Pos, limn.Variable)
				i = cur.Pos
			} else if strings.HasPrefix(src[i:], "$CACHE{") {
				cur := cursor.Cursor{Src: src, Pos: i + 7}
				cur.ScanBalanced('{', '}', false)
				e.Emit(i, cur.Pos, limn.Variable)
				i = cur.Pos
			} else {
				i = scanDollarBraceVar(src, i, e)
			}
		default:
			s := i
			for i < n && !isCMakeDelim(src[i]) {
				i++
			}
			w := src[s:i]
			if parenDepth == 0 {
				if _, ok := cmakeKeywordSet[strings.ToLower(w)]; ok {
					e.Emit(s, i, limn.Keyword)
				} else {
					k := i
					for k < n && (src[k] == ' ' || src[k] == '\t') {
						k++
					}
					if k < n && src[k] == '(' {
						e.Emit(s, i, limn.Func)
					}
				}
			} else {
				if _, ok := cmakeConstSet[w]; ok {
					e.Emit(s, i, limn.Constant)
				} else if looksLikeNumber(w) {
					e.Emit(s, i, limn.Number)
				}
			}
		}
	}
}

func isNginxDelim(c byte) bool {
	return c == ' ' || c == '\t' || c == '\r' || c == '\n' ||
		c == ';' || c == '{' || c == '}' || c == '(' || c == ')' ||
		c == '"' || c == '\'' || c == '$' || c == '#'
}

func scanNginx(src string, e *limn.Emitter) {
	n := len(src)
	i := 0
	dirPos := true
	for i < n && !e.Stopped() {
		ch := src[i]
		switch ch {
		case ' ', '\t', '\r', '\n':
			i++
		case '#':
			end := i + 1
			if nl := strings.IndexByte(src[end:], '\n'); nl >= 0 {
				end += nl
			} else {
				end = n
			}
			cursor.EmitCommentWithTodo(src, i, end, e)
			i = end
		case ';', '{', '}':
			e.Emit(i, i+1, limn.Punctuation)
			dirPos = true
			i++
		case '(', ')':
			e.Emit(i, i+1, limn.Punctuation)
			dirPos = false
			i++
		case '"', '\'':
			i = scanStringDelim(src, i, i+1, src[i:i+1], false, false, true, e)
			dirPos = false
		case '$':
			i = scanDollarBraceVar(src, i, e)
			dirPos = false
		case '~':
			end := i + 1
			if end < n && src[end] == '*' {
				end++
			}
			e.Emit(i, end, limn.Operator)
			dirPos = false
			i = end
		case '^':
			if i+1 < n && src[i+1] == '~' {
				e.Emit(i, i+2, limn.Operator)
				dirPos = false
				i += 2
				continue
			}
			for i < n && !isNginxDelim(src[i]) {
				i++
			}
			dirPos = false
		case '=':
			e.Emit(i, i+1, limn.Operator)
			dirPos = false
			i++
		default:
			s := i
			for i < n && !isNginxDelim(src[i]) {
				i++
			}
			w := src[s:i]
			if dirPos {
				if _, ok := nginxKeywordSet[w]; ok {
					e.Emit(s, i, limn.Keyword)
				}
				dirPos = false
			} else {
				if _, ok := nginxConstSet[w]; ok {
					e.Emit(s, i, limn.Constant)
				} else if looksLikeNumber(w) {
					e.Emit(s, i, limn.Number)
				}
			}
		}
	}
}

// CMake returns the CMake grammar.
func CMake() *limn.Grammar {
	return cmakeGram.get(func() *limn.Grammar {
		return limn.NewGrammar("cmake", scanCMake)
	})
}

// Nginx returns the Nginx configuration grammar.
func Nginx() *limn.Grammar {
	return nginxGram.get(func() *limn.Grammar {
		return limn.NewGrammar("nginx", scanNginx, "nginxconf")
	})
}
