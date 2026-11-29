import {
  Cursor,
  emitCommentWithTodo,
  isDigit,
  isIdentCont,
  isIdentStart,
} from "../cursor.js";
import { type Emitter, Grammar } from "../engine.js";
import { TokenKind } from "../token.js";
import { onceGrammar, scanStringDelim } from "./code.js";
import { looksLikeNumber } from "./yaml.js";

function isTOMLNumCont(c: number): boolean {
  return (
    isDigit(c) ||
    c === 46 ||
    c === 95 ||
    c === 45 ||
    c === 58 ||
    c === 84 ||
    c === 90 ||
    c === 43 ||
    c === 120 ||
    c === 111 ||
    c === 98 ||
    (c >= 97 && c <= 102) ||
    (c >= 65 && c <= 70)
  );
}

function scanTOML(src: string, e: Emitter): void {
  const n = src.length;
  let i = 0;
  let lineStart = true;
  let expectVal = false;
  const stack: number[] = [];

  while (i < n && !e.stopped()) {
    const ch = src.charCodeAt(i);
    if (ch === 10) {
      lineStart = true;
      if (stack.length === 0) expectVal = false;
      i++;
    } else if (ch === 32 || ch === 9 || ch === 13) {
      i++;
    } else if (ch === 35) {
      const nl = src.indexOf("\n", i + 1);
      const end = nl >= 0 ? nl : n;
      emitCommentWithTodo(src, i, end, e);
      i = end;
    } else if (stack.length === 0 && lineStart && !expectVal && ch === 91) {
      let end = i + 1;
      while (
        end < n &&
        src.charCodeAt(end) !== 10 &&
        src.charCodeAt(end) !== 35
      )
        end++;
      while (
        end > i &&
        (src.charCodeAt(end - 1) === 32 || src.charCodeAt(end - 1) === 9)
      )
        end--;
      e.emit(i, end, TokenKind.Section);
      i = end;
      lineStart = false;
    } else if (ch === 91) {
      e.emit(i, i + 1, TokenKind.Punctuation);
      stack.push(91);
      expectVal = true;
      lineStart = false;
      i++;
    } else if (ch === 123) {
      e.emit(i, i + 1, TokenKind.Punctuation);
      stack.push(123);
      expectVal = false;
      lineStart = false;
      i++;
    } else if (ch === 93 || ch === 125) {
      e.emit(i, i + 1, TokenKind.Punctuation);
      stack.pop();
      expectVal = stack.length > 0 && stack[stack.length - 1] === 91;
      lineStart = false;
      i++;
    } else if (ch === 44) {
      e.emit(i, i + 1, TokenKind.Punctuation);
      expectVal = stack.length > 0 && stack[stack.length - 1] === 91;
      lineStart = false;
      i++;
    } else if (ch === 34 || ch === 39) {
      const raw = ch === 39;
      const triple =
        i + 2 < n &&
        src.charCodeAt(i + 1) === ch &&
        src.charCodeAt(i + 2) === ch;
      const start = i;
      if (triple) {
        const closeSeq = src.slice(start, start + 3);
        const idx = src.indexOf(closeSeq, i + 3);
        i = idx >= 0 ? idx + 3 : n;
      } else {
        const cur = new Cursor(src, i);
        cur.scanQuoted(ch, false, raw);
        i = cur.pos;
      }
      e.emit(start, i, expectVal ? TokenKind.String : TokenKind.Property);
      lineStart = false;
    } else if (ch === 61) {
      e.emit(i, i + 1, TokenKind.Operator);
      i++;
      expectVal = true;
      lineStart = false;
    } else if (ch === 46) {
      e.emit(i, i + 1, TokenKind.Punctuation);
      i++;
      lineStart = false;
    } else if (expectVal && isDigit(ch)) {
      const s = i;
      while (i < n && isTOMLNumCont(src.charCodeAt(i))) i++;
      e.emit(s, i, TokenKind.Number);
      lineStart = false;
    } else if (
      expectVal &&
      (ch === 43 || ch === 45) &&
      i + 1 < n &&
      isDigit(src.charCodeAt(i + 1))
    ) {
      const s = i;
      i++;
      while (i < n) {
        const b = src.charCodeAt(i);
        if (isDigit(b) || b === 46 || b === 95 || b === 101 || b === 69) i++;
        else break;
      }
      e.emit(s, i, TokenKind.Number);
      lineStart = false;
    } else if (isIdentStart(ch) || (!expectVal && isDigit(ch))) {
      const s = i;
      i++;
      while (
        i < n &&
        (isIdentCont(src.charCodeAt(i)) || src.charCodeAt(i) === 45)
      )
        i++;
      const w = src.slice(s, i);
      if (!expectVal) {
        e.emit(s, i, TokenKind.Property);
      } else if (w === "true" || w === "false") {
        e.emit(s, i, TokenKind.Constant);
      } else if (w === "inf" || w === "nan") {
        e.emit(s, i, TokenKind.Number);
      }
      lineStart = false;
    } else {
      i++;
      lineStart = false;
    }
  }
}

function scanINI(src: string, e: Emitter): void {
  const n = src.length;
  let pos = 0;
  while (pos < n && !e.stopped()) {
    const nl = src.indexOf("\n", pos);
    const end = nl >= 0 ? nl : n;
    let i = pos;
    while (i < end && (src.charCodeAt(i) === 32 || src.charCodeAt(i) === 9))
      i++;
    if (i < end) {
      const ch = src.charCodeAt(i);
      if (ch === 35 || ch === 59) {
        emitCommentWithTodo(src, i, end, e);
      } else if (ch === 91) {
        e.emit(i, end, TokenKind.Section);
      } else {
        let sep = -1;
        for (let k = i; k < end; k++) {
          const c = src.charCodeAt(k);
          if (c === 61 || c === 58) {
            sep = k;
            break;
          }
        }
        if (sep > i) {
          let keyEnd = sep;
          while (
            keyEnd > i &&
            (src.charCodeAt(keyEnd - 1) === 32 ||
              src.charCodeAt(keyEnd - 1) === 9)
          ) {
            keyEnd--;
          }
          e.emit(i, keyEnd, TokenKind.Property);
          e.emit(sep, sep + 1, TokenKind.Operator);
          let val = sep + 1;
          while (
            val < end &&
            (src.charCodeAt(val) === 32 || src.charCodeAt(val) === 9)
          )
            val++;
          if (val < end) {
            const vc = src.charCodeAt(val);
            if (vc === 34 || vc === 39) {
              e.emit(val, end, TokenKind.String);
            } else {
              const w = src.slice(val, end).trim();
              if (
                w === "true" ||
                w === "false" ||
                w === "yes" ||
                w === "no" ||
                w === "on" ||
                w === "off"
              ) {
                e.emit(val, val + w.length, TokenKind.Constant);
              } else if (looksLikeNumber(w)) {
                e.emit(val, val + w.length, TokenKind.Number);
              } else {
                e.emit(val, end, TokenKind.String);
              }
            }
          }
        }
      }
    }
    if (nl < 0) break;
    pos = end + 1;
  }
}

/** Returns the TOML grammar. */
export const toml: () => Grammar = /*@__PURE__*/ onceGrammar(
  () => new Grammar("toml", scanTOML),
);

/** Returns the INI / conf / dotenv grammar. */
export const ini: () => Grammar = /*@__PURE__*/ onceGrammar(
  () =>
    new Grammar("ini", scanINI, "conf", "cfg", "properties", "dotenv", "env"),
);

const CMAKE_KEYWORDS = new Set(
  "add_compile_definitions add_compile_options add_custom_command add_custom_target add_definitions add_dependencies add_executable add_library add_link_options add_subdirectory add_test block break cmake_minimum_required cmake_policy configure_file continue else elseif endblock endforeach endfunction endif endmacro endwhile execute_process fetchcontent_declare fetchcontent_makeavailable file find_library find_package find_path find_program foreach function get_property if include include_directories install list macro mark_as_advanced math message option project return set set_property set_target_properties string target_compile_definitions target_compile_features target_compile_options target_include_directories target_link_directories target_link_libraries target_link_options target_sources unset while".split(
    " ",
  ),
);

const CMAKE_CONSTANTS = new Set(
  "ON OFF TRUE FALSE YES NO NOTFOUND PUBLIC PRIVATE INTERFACE STATIC SHARED MODULE OBJECT IMPORTED REQUIRED QUIET CONFIG".split(
    " ",
  ),
);

const NGINX_KEYWORDS = new Set(
  "access_log add_header alias auth_basic autoindex client_max_body_size default_type deny error_log error_page events expires fastcgi_pass fastcgi_param gzip gzip_types http if include index keepalive_timeout limit_req limit_req_zone listen location log_format map pid proxy_buffering proxy_cache proxy_http_version proxy_pass proxy_read_timeout proxy_redirect proxy_set_header return rewrite root sendfile server server_name set ssl_certificate ssl_certificate_key ssl_ciphers ssl_protocols tcp_nodelay tcp_nopush try_files types upstream user worker_connections worker_processes".split(
    " ",
  ),
);

const NGINX_CONSTANTS = new Set(
  "on off permanent redirect last break".split(" "),
);

function scanDollarBraceVar(src: string, i: number, e: Emitter): number {
  const n = src.length;
  if (i + 1 < n && src.charCodeAt(i + 1) === 123) {
    const cur = new Cursor(src, i + 2);
    cur.scanBalanced(123, 125, false);
    e.emit(i, cur.pos, TokenKind.Variable);
    return cur.pos;
  }
  if (i + 1 < n && isIdentStart(src.charCodeAt(i + 1))) {
    const s = i;
    i += 2;
    while (i < n && isIdentCont(src.charCodeAt(i))) i++;
    e.emit(s, i, TokenKind.Variable);
    return i;
  }
  return i + 1;
}

function isCMakeDelim(c: number): boolean {
  return (
    c === 32 ||
    c === 9 ||
    c === 13 ||
    c === 10 ||
    c === 40 ||
    c === 41 ||
    c === 123 ||
    c === 125 ||
    c === 91 ||
    c === 93 ||
    c === 59 ||
    c === 35 ||
    c === 34 ||
    c === 36
  );
}

function scanCMake(src: string, e: Emitter): void {
  const n = src.length;
  let i = 0;
  let parenDepth = 0;

  while (i < n && !e.stopped()) {
    const ch = src.charCodeAt(i);
    if (ch === 32 || ch === 9 || ch === 13 || ch === 10) {
      i++;
    } else if (ch === 35) {
      const nl = src.indexOf("\n", i + 1);
      const end = nl >= 0 ? nl : n;
      emitCommentWithTodo(src, i, end, e);
      i = end;
    } else if (ch === 34) {
      i = scanStringDelim(src, i, i + 1, '"', true, false, true, e);
    } else if (ch === 40) {
      e.emit(i, i + 1, TokenKind.Punctuation);
      parenDepth++;
      i++;
    } else if (ch === 41) {
      e.emit(i, i + 1, TokenKind.Punctuation);
      if (parenDepth > 0) parenDepth--;
      i++;
    } else if (
      ch === 123 ||
      ch === 125 ||
      ch === 91 ||
      ch === 93 ||
      ch === 59
    ) {
      e.emit(i, i + 1, TokenKind.Punctuation);
      i++;
    } else if (ch === 36) {
      if (src.startsWith("$ENV{", i)) {
        const cur = new Cursor(src, i + 5);
        cur.scanBalanced(123, 125, false);
        e.emit(i, cur.pos, TokenKind.Variable);
        i = cur.pos;
      } else if (src.startsWith("$CACHE{", i)) {
        const cur = new Cursor(src, i + 7);
        cur.scanBalanced(123, 125, false);
        e.emit(i, cur.pos, TokenKind.Variable);
        i = cur.pos;
      } else {
        i = scanDollarBraceVar(src, i, e);
      }
    } else {
      const s = i;
      while (i < n && !isCMakeDelim(src.charCodeAt(i))) i++;
      const w = src.slice(s, i);
      if (parenDepth === 0) {
        if (CMAKE_KEYWORDS.has(w.toLowerCase())) {
          e.emit(s, i, TokenKind.Keyword);
        } else {
          let k = i;
          while (
            k < n &&
            (src.charCodeAt(k) === 32 || src.charCodeAt(k) === 9)
          )
            k++;
          if (k < n && src.charCodeAt(k) === 40) {
            e.emit(s, i, TokenKind.Func);
          }
        }
      } else if (CMAKE_CONSTANTS.has(w)) {
        e.emit(s, i, TokenKind.Constant);
      } else if (looksLikeNumber(w)) {
        e.emit(s, i, TokenKind.Number);
      }
    }
  }
}

function isNginxDelim(c: number): boolean {
  return (
    c === 32 ||
    c === 9 ||
    c === 13 ||
    c === 10 ||
    c === 59 ||
    c === 123 ||
    c === 125 ||
    c === 40 ||
    c === 41 ||
    c === 34 ||
    c === 39 ||
    c === 36 ||
    c === 35
  );
}

function scanNginx(src: string, e: Emitter): void {
  const n = src.length;
  let i = 0;
  let dirPos = true;

  while (i < n && !e.stopped()) {
    const ch = src.charCodeAt(i);
    if (ch === 32 || ch === 9 || ch === 13 || ch === 10) {
      i++;
    } else if (ch === 35) {
      const nl = src.indexOf("\n", i + 1);
      const end = nl >= 0 ? nl : n;
      emitCommentWithTodo(src, i, end, e);
      i = end;
    } else if (ch === 59 || ch === 123 || ch === 125) {
      e.emit(i, i + 1, TokenKind.Punctuation);
      dirPos = true;
      i++;
    } else if (ch === 40 || ch === 41) {
      e.emit(i, i + 1, TokenKind.Punctuation);
      dirPos = false;
      i++;
    } else if (ch === 34 || ch === 39) {
      i = scanStringDelim(
        src,
        i,
        i + 1,
        ch === 34 ? '"' : "'",
        false,
        false,
        true,
        e,
      );
      dirPos = false;
    } else if (ch === 36) {
      i = scanDollarBraceVar(src, i, e);
      dirPos = false;
    } else if (ch === 126) {
      const end = i + 1 < n && src.charCodeAt(i + 1) === 42 ? i + 2 : i + 1;
      e.emit(i, end, TokenKind.Operator);
      dirPos = false;
      i = end;
    } else if (ch === 94) {
      if (i + 1 < n && src.charCodeAt(i + 1) === 126) {
        e.emit(i, i + 2, TokenKind.Operator);
        dirPos = false;
        i += 2;
      } else {
        while (i < n && !isNginxDelim(src.charCodeAt(i))) i++;
        dirPos = false;
      }
    } else if (ch === 61) {
      e.emit(i, i + 1, TokenKind.Operator);
      dirPos = false;
      i++;
    } else {
      const s = i;
      while (i < n && !isNginxDelim(src.charCodeAt(i))) i++;
      const w = src.slice(s, i);
      if (dirPos) {
        if (NGINX_KEYWORDS.has(w)) {
          e.emit(s, i, TokenKind.Keyword);
        }
        dirPos = false;
      } else if (NGINX_CONSTANTS.has(w)) {
        e.emit(s, i, TokenKind.Constant);
      } else if (looksLikeNumber(w)) {
        e.emit(s, i, TokenKind.Number);
      }
    }
  }
}

/** Returns the CMake grammar. */
export const cmake: () => Grammar = /*@__PURE__*/ onceGrammar(
  () => new Grammar("cmake", scanCMake),
);

/** Returns the Nginx configuration grammar. */
export const nginx: () => Grammar = /*@__PURE__*/ onceGrammar(
  () => new Grammar("nginx", scanNginx, "nginxconf"),
);
