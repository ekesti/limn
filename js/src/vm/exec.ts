import {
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
  type VMWordCheck,
  WC_BEFORE_TABLE,
  WC_ON_FALLBACK,
  WC_ON_TABLE_HIT,
  WF_CALL_PAREN,
  WF_REQUIRE_TABLE_HIT,
  type WordRule,
  wtTag,
} from "./format.js";
import { execPatMatchEnd, runPat } from "./pat.js";
import { execQuoted } from "./quoted.js";

const wordCheckRes = { end: 0 };

/** Evaluates word lookahead checks matching `when`, returning the matched TokenKind or -1 if none matched. */
function matchWordChecks(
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
    if (chk.consume || chk.noSpace) {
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

export function execWord(
  src: string,
  pos: number,
  r: WordRule,
  cm: CompiledVM,
  e: Emitter,
): boolean {
  const n = src.length;
  const flags = r.flags;
  let end = pos + 1;
  const cont = r.contMask;
  while (end < n) {
    const c = src.charCodeAt(end);
    if (cont[c < 0x80 ? c : 0x80]! === 0) break;
    end++;
  }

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
        if (
          r.wordTrans.length > 0 &&
          r.wtFirstMask[
            wtTag(src.charCodeAt(pos) & 0xff, src.charCodeAt(end - 1) & 0xff, end - pos, r.wordTransFold)
          ]! !== 0
        ) {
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

  if (flags & WF_REQUIRE_TABLE_HIT) return false;

  let kind: TokenKind = TokenKind.Plain;
  if (r.checks.length > 0) {
    const ck = matchWordChecks(src, pos, end, r.checks, WC_ON_FALLBACK, cm);
    if (ck >= 0) {
      end = wordCheckRes.end;
      kind = ck as TokenKind;
    }
  }
  if (kind === TokenKind.Plain && flags & WF_CALL_PAREN && hasCallParen(src, end)) {
    kind = TokenKind.Func;
  }
  if (kind === TokenKind.Plain) kind = r.fallbackKind;
  if (kind !== TokenKind.Plain) e.emit(pos, end, kind);
  execRes.end = end;
  execRes.tr = tr;
  return true;
}

function checkRuleHdr(
  src: string,
  pos: number,
  lineStart: boolean,
  resumed: boolean,
  hdr: number,
  prevMask: Uint8Array,
): boolean {
  if (hdr & HDR_AT_LINE_START && !lineStart) return false;
  if (hdr & HDR_PREV_MASK && (pos > 0 || resumed)) {
    const pb = pos > 0 ? src.charCodeAt(pos - 1) : 10;
    const hit = hasMask(prevMask, pb);
    if (((hdr & HDR_PREV_INVERT) !== 0) === hit) return false;
  }
  return true;
}

export function execRule(
  src: string,
  pos: number,
  lineStart: boolean,
  rIdx: number,
  outerMode: number,
  outerStack: Uint8Array,
  outerStackBase: number,
  outerSp: number,
  cm: CompiledVM,
  e: Emitter,
): boolean {
  const n = src.length;
  const resumed = e.isResumed();
  const sub = cm.ruleSubs[rIdx]!;

  switch (cm.ruleOps[rIdx]!) {
    case OP_LIT: {
      const r = cm.lits[sub]!;
      if (!checkRuleHdr(src, pos, lineStart, resumed, r.hdr, r.prevMask)) return false;
      const fold = (r.flags & LF_CASE_INSENSITIVE) !== 0;
      const reqSpace = (r.flags & LF_REQUIRE_SPACE_AFTER) !== 0;
      const hasNext = (r.flags & LF_HAS_NEXT_MASK) !== 0;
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
      const r = cm.words[sub]!;
      if (!checkRuleHdr(src, pos, lineStart, resumed, r.hdr, r.prevMask)) return false;
      return execWord(src, pos, r, cm, e);
    }

    case OP_NUMBER: {
      const r = cm.nums[sub]!;
      if (!checkRuleHdr(src, pos, lineStart, resumed, r.hdr, r.prevMask)) return false;
      if (r.flags & NF_DOT_LEADING && (pos + 1 >= n || !isDigit(src.charCodeAt(pos + 1)))) {
        return false;
      }
      let end = scanNumber(src, pos);
      if (r.flags & NF_HAS_SUFFIX && end < n && hasMask(r.suffixMask, src.charCodeAt(end))) {
        const patEnd = execPatMatchEnd(src, end, cm, r.suffixPat);
        if (patEnd >= 0) end = patEnd;
      }
      e.emit(pos, end, TokenKind.Number);
      execRes.end = end;
      execRes.tr = r.trans;
      return true;
    }

    case OP_QUOTED: {
      const r = cm.quoted[sub]!;
      if (!checkRuleHdr(src, pos, lineStart, resumed, r.hdr, r.prevMask)) return false;
      return execQuoted(src, pos, r, e);
    }

    case OP_COMMENT: {
      const r = cm.comments[sub]!;
      if (!checkRuleHdr(src, pos, lineStart, resumed, r.hdr, r.prevMask)) return false;
      if (r.flags & CF_BLOCK) {
        if (!src.startsWith(r.open, pos)) return false;
        let end: number;
        if (r.flags & CF_NESTED) {
          end = scanNestedComment(src, pos + r.open.length, r.open, r.closeStr);
        } else {
          const idx = src.indexOf(r.closeStr, pos + r.open.length);
          end = idx >= 0 ? idx + r.closeStr.length : n;
        }
        e.emit(pos, end, TokenKind.Comment);
        execRes.end = end;
        execRes.tr = r.trans;
        return true;
      }
      for (let i = 0; i < r.lits.length; i++) {
        const lit = r.lits[i]!;
        if (!src.startsWith(lit, pos)) continue;
        const nl = src.indexOf("\n", pos + lit.length);
        const end = nl >= 0 ? nl : n;
        e.emit(pos, end, TokenKind.Comment);
        execRes.end = end;
        execRes.tr = r.trans;
        return true;
      }
      return false;
    }

    case OP_PAT: {
      const r = cm.pats[sub]!;
      if (!checkRuleHdr(src, pos, lineStart, resumed, r.hdr, r.prevMask)) return false;
      const end = e.checkpointsActive()
        ? runPat(src, pos, n, r.patOff, cm, e, outerMode, outerStack, outerStackBase, outerSp, r.trans)
        : runPat(src, pos, n, r.patOff, cm, e);
      if (end < 0) return false;
      execRes.end = end;
      execRes.tr = r.trans;
      return true;
    }
  }
  return false;
}
