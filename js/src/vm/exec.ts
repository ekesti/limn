import {
  Cursor,
  emitCommentWithTodo,
  hasCallParen,
  isDigit,
  isIdentCont,
  scanNumber,
} from "../cursor.js";
import type { Emitter } from "../engine.js";
import { TokenKind } from "../token.js";
import {
  CF_BLOCK,
  CF_EMIT_TODO,
  CF_NESTED,
  charCC,
  type CompiledVM,
  execRes,
  hasMask,
  HDR_AT_LINE_START,
  HDR_BOUNDARY,
  HDR_PREV_NOT,
  isWordSpace,
  LF_CASE_INSENSITIVE,
  LF_HAS_NEXT_MASK,
  LF_REQUIRE_SPACE_AFTER,
  lookupWordTransSpan,
  matchPrefixFold,
  NF_DOT_LEADING,
  NF_REQUIRE_NON_IDENT_AFTER,
  OP_COMMENT,
  OP_LIT,
  OP_NUMBER,
  OP_PAT,
  OP_QUOTED,
  OP_WORD,
  skipHSpace,
  TR_STAY,
  type VMRule,
  WF_BANG_MACRO,
  WF_CALL_PAREN,
  WF_HAS_AFTER_PAT,
  WF_HAS_EXTRA_CONT,
  WF_HAS_KWD_CALL_PAT,
  WF_HAS_PRE_PAT,
  WF_REQUIRE_TABLE_HIT,
} from "./format.js";
import { execPatMatch, runPat } from "./pat.js";
import { execQuoted } from "./quoted.js";

export function execRule(
  src: string,
  pos: number,
  lineStart: boolean,
  r: VMRule,
  cm: CompiledVM,
  e: Emitter,
): boolean {
  const n = src.length;
  const byteCC = cm.byteCC;
  const hdr = r.hdr;
  if (hdr & HDR_AT_LINE_START && !lineStart) return false;
  if (hdr & HDR_PREV_NOT && pos > 0 && (charCC(byteCC, src.charCodeAt(pos - 1)) & r.prevNot) !== 0) {
    return false;
  }
  if (hdr & HDR_BOUNDARY && pos > 0 && !hasMask(r.boundaryMask, src.charCodeAt(pos - 1))) {
    return false;
  }

  switch (r.op) {
    case OP_LIT: {
      const fold = (r.sub8 & LF_CASE_INSENSITIVE) !== 0;
      const reqSpace = (r.sub8 & LF_REQUIRE_SPACE_AFTER) !== 0;
      const hasNext = (r.sub8 & LF_HAS_NEXT_MASK) !== 0;
      for (let i = 0; i < r.lits.length; i++) {
        const lit = r.lits[i]!;
        const ok = fold
          ? matchPrefixFold(src, pos, r.litsLower[i]!)
          : src.startsWith(lit, pos);
        if (!ok) continue;
        const end = pos + lit.length;
        if (reqSpace && end < n && !isWordSpace(src.charCodeAt(end))) continue;
        if (hasNext && (end >= n || !hasMask(r.nextMask, src.charCodeAt(end)))) continue;
        if (r.emit !== TokenKind.Plain) e.emit(pos, end, r.emit);
        execRes.end = end;
        execRes.tr = r.trans;
        return true;
      }
      return false;
    }

    case OP_WORD: {
      const sub = r.sub16;
      let end = pos + 1;
      if (sub & WF_HAS_EXTRA_CONT) {
        while (end < n) {
          const c = src.charCodeAt(end);
          if ((charCC(byteCC, c) & r.contCC) === 0 && !hasMask(r.extraCont, c)) break;
          end++;
        }
      } else {
        while (end < n && (charCC(byteCC, src.charCodeAt(end)) & r.contCC) !== 0) end++;
      }
      if (sub & WF_BANG_MACRO && end < n && src.charCodeAt(end) === 33) {
        e.emit(pos, end + 1, TokenKind.Func);
        execRes.end = end + 1;
        execRes.tr = r.trans;
        return true;
      }

      let tr = r.trans;
      let kind: TokenKind = TokenKind.Plain;
      if (sub & WF_HAS_PRE_PAT) {
        const p = skipHSpace(src, end);
        if (p < n && hasMask(r.preGuard, src.charCodeAt(p)) && execPatMatch(src, p, cm, r.prePatOff)) {
          execRes.end = end;
          execRes.tr = tr;
          return true;
        }
      }
      if (r.tableIdx >= 0) {
        const k = cm.tables[r.tableIdx]!.lookupSpan(src, pos, end);
        if (k !== TokenKind.Plain) {
          if (sub & WF_HAS_KWD_CALL_PAT) {
            const p = skipHSpace(src, end);
            if (
              p < n &&
              hasMask(r.kwdCallGuard, src.charCodeAt(p)) &&
              (r.kwdCallSkipTable < 0 ||
                cm.tables[r.kwdCallSkipTable]!.lookupSpan(src, pos, end) === TokenKind.Plain) &&
              execPatMatch(src, p, cm, r.kwdCallPatOff)
            ) {
              e.emit(pos, end, TokenKind.Func);
              execRes.end = end;
              execRes.tr = tr;
              return true;
            }
          }
          if (k === TokenKind.Keyword && r.kwdTrans.op !== TR_STAY) tr = r.kwdTrans;
          if (r.wordTrans.length > 0) {
            const wt = lookupWordTransSpan(src, pos, end, r.wordTrans);
            if (wt !== undefined) tr = wt.trans;
          }
          e.emit(pos, end, k);
          execRes.end = end;
          execRes.tr = tr;
          return true;
        }
      }
      if (sub & WF_REQUIRE_TABLE_HIT) return false;
      if (r.wordTrans.length > 0) {
        const wt = lookupWordTransSpan(src, pos, end, r.wordTrans);
        if (wt !== undefined) tr = wt.trans;
      }
      if (sub & WF_HAS_AFTER_PAT) {
        const p = skipHSpace(src, end);
        if (p < n && hasMask(r.afterGuard, src.charCodeAt(p)) && execPatMatch(src, p, cm, r.afterPatOff)) {
          kind = r.afterKind;
        }
      }
      if (kind === TokenKind.Plain && sub & WF_CALL_PAREN && hasCallParen(src, end)) {
        kind = TokenKind.Func;
      }
      if (kind === TokenKind.Plain) kind = r.fallbackKind;
      if (kind !== TokenKind.Plain) e.emit(pos, end, kind);
      execRes.end = end;
      execRes.tr = tr;
      return true;
    }

    case OP_NUMBER: {
      if (r.sub8 & NF_DOT_LEADING && (pos + 1 >= n || !isDigit(src.charCodeAt(pos + 1)))) {
        return false;
      }
      const end = scanNumber(src, pos);
      if (r.sub8 & NF_REQUIRE_NON_IDENT_AFTER && end < n) {
        const c = src.charCodeAt(end);
        if (isIdentCont(c) || c === 45) return false;
      }
      e.emit(pos, end, TokenKind.Number);
      execRes.end = end;
      execRes.tr = r.trans;
      return true;
    }

    case OP_QUOTED:
      return execQuoted(src, pos, r, e);

    case OP_COMMENT: {
      if (r.sub8 & CF_BLOCK) {
        if (!src.startsWith(r.open, pos)) return false;
        let end: number;
        if (r.sub8 & CF_NESTED) {
          const cur = new Cursor(src, pos + r.open.length);
          cur.scanNestedComment(r.open, r.closeStr);
          end = cur.pos;
        } else {
          const idx = src.indexOf(r.closeStr, pos + r.open.length);
          end = idx >= 0 ? idx + r.closeStr.length : n;
        }
        if (r.sub8 & CF_EMIT_TODO) emitCommentWithTodo(src, pos, end, e);
        else e.emit(pos, end, TokenKind.Comment);
        execRes.end = end;
        execRes.tr = r.trans;
        return true;
      }
      for (let i = 0; i < r.lits.length; i++) {
        const lit = r.lits[i]!;
        if (!src.startsWith(lit, pos)) continue;
        const nl = src.indexOf("\n", pos + lit.length);
        const end = nl >= 0 ? nl : n;
        if (r.sub8 & CF_EMIT_TODO) emitCommentWithTodo(src, pos, end, e);
        else e.emit(pos, end, TokenKind.Comment);
        execRes.end = end;
        execRes.tr = r.trans;
        return true;
      }
      return false;
    }

    case OP_PAT: {
      const end = runPat(src, pos, n, 0, 0, r.patOff, cm, e);
      if (end < 0) return false;
      execRes.end = end;
      execRes.tr = r.trans;
      return true;
    }
  }
  return false;
}
