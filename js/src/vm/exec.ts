import {
  emitSpanWithTable,
  hasCallParen,
  isDigit,
  scanNestedComment,
  scanNumber,
} from "../cursor.js";
import type { Emitter } from "../engine.js";
import { TokenKind } from "../token.js";
import {
  CF_BLOCK,
  CF_NESTED,
  type CompiledVM,
  execRes,
  hasMask,
  HDR_AT_LINE_START,
  HDR_PREV_INVERT,
  HDR_PREV_MASK,
  isWordSpace,
  LF_CASE_INSENSITIVE,
  LF_HAS_NEXT_MASK,
  LF_REQUIRE_SPACE_AFTER,
  lookupWordTransSpan,
  matchPrefixFold,
  NF_DOT_LEADING,
  NF_HAS_SUFFIX,
  OP_COMMENT,
  OP_LIT,
  OP_NUMBER,
  OP_PAT,
  OP_QUOTED,
  OP_WORD,
  skipHSpace,
  TR_STAY,
  type VMRule,
  type VMWordCheck,
  WC_BEFORE_TABLE,
  WC_ON_FALLBACK,
  WC_ON_TABLE_HIT,
  WF_CALL_PAREN,
  WF_REQUIRE_TABLE_HIT,
} from "./format.js";
import { execPatMatchEnd, runPat } from "./pat.js";
import { execQuoted } from "./quoted.js";

export const wordCheckRes = { end: 0 };

/** Evaluates word lookahead checks matching `when`, returning the matched TokenKind or -1 if none matched. */
export function matchWordChecks(
  src: string,
  pos: number,
  end: number,
  checks: readonly VMWordCheck[],
  when: number,
  cm: CompiledVM,
): number {
  const n = src.length;
  let wsPos = -1;
  for (let i = 0; i < checks.length; i++) {
    const chk = checks[i]!;
    if (chk.when !== when) continue;
    let p: number;
    if (chk.consume) {
      p = end;
    } else {
      if (wsPos < 0) wsPos = skipHSpace(src, end);
      p = wsPos;
    }
    if (p < n ? !hasMask(chk.guard, src.charCodeAt(p)) : !hasMask(chk.guard, 10)) continue;
    if (
      chk.skipTable >= 0 &&
      cm.tables[chk.skipTable]!.lookupSpan(src, pos, end) !== TokenKind.Plain
    ) {
      continue;
    }
    const patEnd = execPatMatchEnd(src, p, cm, chk.patOff);
    if (patEnd >= 0) {
      wordCheckRes.end = chk.consume ? patEnd : end;
      return chk.kind;
    }
  }
  return -1;
}

export function execRule(
  src: string,
  pos: number,
  lineStart: boolean,
  r: VMRule,
  cm: CompiledVM,
  e: Emitter,
): boolean {
  const n = src.length;
  const hdr = r.hdr;
  if (hdr & HDR_AT_LINE_START && !lineStart) return false;
  if (hdr & HDR_PREV_MASK && pos > 0) {
    const hit = hasMask(r.prevMask, src.charCodeAt(pos - 1));
    if (((hdr & HDR_PREV_INVERT) !== 0) === hit) return false;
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
      const sub = r.sub8;
      let end = pos + 1;
      const cont = r.contMask;
      while (end < n && hasMask(cont, src.charCodeAt(end))) end++;

      let tr = r.trans;
      if (r.checks.length > 0) {
        const ck = matchWordChecks(src, pos, end, r.checks, WC_BEFORE_TABLE, cm);
        if (ck >= 0) {
          end = wordCheckRes.end;
          if (ck !== TokenKind.Plain) e.emit(pos, end, ck as TokenKind);
          execRes.end = end;
          execRes.tr = tr;
          return true;
        }
      }

      let demoted = false;
      if (r.tableIdx >= 0) {
        const k = cm.tables[r.tableIdx]!.lookupSpan(src, pos, end);
        if (k !== TokenKind.Plain) {
          if (r.checks.length > 0) {
            const ck = matchWordChecks(src, pos, end, r.checks, WC_ON_TABLE_HIT, cm);
            if (ck >= 0) {
              end = wordCheckRes.end;
              if (ck !== TokenKind.Plain) {
                e.emit(pos, end, ck as TokenKind);
                execRes.end = end;
                execRes.tr = tr;
                return true;
              }
              demoted = true;
            }
          }
          if (!demoted) {
            if (k === r.kindTransKind && r.kindTrans.op !== TR_STAY) tr = r.kindTrans;
            if (r.wordTrans.length > 0) {
              const wt = lookupWordTransSpan(src, pos, end, r.wordTrans, r.wordTransFold);
              if (wt !== undefined) tr = wt.trans;
            }
            e.emit(pos, end, k);
            execRes.end = end;
            execRes.tr = tr;
            return true;
          }
        }
      }

      if (sub & WF_REQUIRE_TABLE_HIT) return false;
      if (!demoted && r.wordTrans.length > 0) {
        const wt = lookupWordTransSpan(src, pos, end, r.wordTrans, r.wordTransFold);
        if (wt !== undefined) tr = wt.trans;
      }

      let kind: TokenKind = TokenKind.Plain;
      if (r.checks.length > 0) {
        const ck = matchWordChecks(src, pos, end, r.checks, WC_ON_FALLBACK, cm);
        if (ck >= 0) {
          end = wordCheckRes.end;
          kind = ck as TokenKind;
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
      let end = scanNumber(src, pos);
      if (r.sub8 & NF_HAS_SUFFIX && end < n && hasMask(r.nextMask, src.charCodeAt(end))) {
        const patEnd = execPatMatchEnd(src, end, cm, r.patOff);
        if (patEnd >= 0) end = patEnd;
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
          end = scanNestedComment(src, pos + r.open.length, r.open, r.closeStr);
        } else {
          const idx = src.indexOf(r.closeStr, pos + r.open.length);
          end = idx >= 0 ? idx + r.closeStr.length : n;
        }
        if (r.tableIdx >= 0) {
          emitSpanWithTable(src, pos, end, TokenKind.Comment, cm.tables[r.tableIdx]!, e);
        } else {
          e.emit(pos, end, TokenKind.Comment);
        }
        execRes.end = end;
        execRes.tr = r.trans;
        return true;
      }
      for (let i = 0; i < r.lits.length; i++) {
        const lit = r.lits[i]!;
        if (!src.startsWith(lit, pos)) continue;
        const nl = src.indexOf("\n", pos + lit.length);
        const end = nl >= 0 ? nl : n;
        if (r.tableIdx >= 0) {
          emitSpanWithTable(src, pos, end, TokenKind.Comment, cm.tables[r.tableIdx]!, e);
        } else {
          e.emit(pos, end, TokenKind.Comment);
        }
        execRes.end = end;
        execRes.tr = r.trans;
        return true;
      }
      return false;
    }

    case OP_PAT: {
      const end = runPat(src, pos, n, r.patOff, cm, e);
      if (end < 0) return false;
      execRes.end = end;
      execRes.tr = r.trans;
      return true;
    }
  }
  return false;
}
