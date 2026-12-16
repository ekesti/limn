import { isDigit, scanNestedComment, scanNumber } from "../cursor.js";
import type { Emitter } from "../engine.js";
import { TokenKind } from "../token.js";
import * as F from "./format.js";
import { execPatMatchEnd, runPat } from "./pat.js";
import { execQuoted } from "./quoted.js";

export const wordCheckRes: { end: number; tr: F.VMTrans } = { end: 0, tr: F.STAY_TRANS };

/** Cold helper: evaluates word lookahead checks matching `when`, returning matched TokenKind or -1. */
export function matchWordChecks(
  src: string,
  pos: number,
  end: number,
  wsEnd: number,
  checks: readonly F.VMWordCheck[],
  when: number,
  cm: F.CompiledVM,
): number {
  const n = src.length;
  for (let i = 0; i < checks.length; i++) {
    const chk = checks[i]!;
    if (chk.when !== when) continue;
    const p = chk.consume || chk.noSpace ? end : wsEnd;
    if (p < n ? !F.hasMask(chk.guard, src.charCodeAt(p)) : !F.hasMask(chk.guard, 10)) continue;
    if (chk.skipTable >= 0 && cm.tables[chk.skipTable]!.lookupSpan(src, pos, end) !== TokenKind.Plain) {
      continue;
    }
    const patEnd = execPatMatchEnd(src, p, cm, chk.patOff);
    if (patEnd >= 0) {
      wordCheckRes.end = chk.consume ? patEnd : end;
      wordCheckRes.tr = chk.trans;
      return chk.kind;
    }
  }
  return -1;
}

export function execWord(
  src: string,
  pos: number,
  r: F.WordRule,
  cm: F.CompiledVM,
  e: Emitter,
): boolean {
  const n = src.length;
  let end = pos + 1;
  const cont = r.contMask;
  while (end < n) {
    const c = src.charCodeAt(end);
    if (cont[c < 0x80 ? c : 0x80]! === 0) break;
    end++;
  }

  const phases = r.checkPhases;
  let wsEnd = -1;
  let checkHit = false;
  if (phases !== 0) {
    if (r.checkAdjMask.length > 0 && F.hasMask(r.checkAdjMask, end < n ? src.charCodeAt(end) : 10)) {
      checkHit = true;
    }
    if (r.checkWsMask.length > 0) {
      wsEnd = F.skipHSpace(src, end);
      if (!checkHit && F.hasMask(r.checkWsMask, wsEnd < n ? src.charCodeAt(wsEnd) : 10)) {
        checkHit = true;
      }
    }
  }

  let tr = r.trans;
  if (checkHit && (phases & 1) !== 0) {
    const ck = matchWordChecks(src, pos, end, wsEnd, r.checks, F.WC_BEFORE_TABLE, cm);
    if (ck >= 0) {
      end = wordCheckRes.end;
      if (wordCheckRes.tr.op !== F.TR_STAY) tr = wordCheckRes.tr;
      if (ck !== TokenKind.Plain) e.emitVM(pos, end, ck as TokenKind);
      F.execRes.end = end;
      F.execRes.tr = tr;
      return true;
    }
  }

  if (r.tableIdx >= 0) {
    const k = cm.tables[r.tableIdx]!.lookupSpan(src, pos, end);
    if (k !== TokenKind.Plain) {
      let demoted = false;
      if (checkHit && (phases & 2) !== 0) {
        const ck = matchWordChecks(src, pos, end, wsEnd, r.checks, F.WC_ON_TABLE_HIT, cm);
        if (ck >= 0) {
          end = wordCheckRes.end;
          if (ck !== TokenKind.Plain) {
            if (wordCheckRes.tr.op !== F.TR_STAY) tr = wordCheckRes.tr;
            e.emitVM(pos, end, ck as TokenKind);
            F.execRes.end = end;
            F.execRes.tr = tr;
            return true;
          }
          demoted = true;
        }
      }
      if (!demoted) {
        if (k === r.kindTransKind && r.kindTrans.op !== F.TR_STAY) tr = r.kindTrans;
        if (
          r.wordTrans.length > 0 &&
          r.wtFirstMask[
            F.wtTag(src.charCodeAt(pos) & 0xff, src.charCodeAt(end - 1) & 0xff, end - pos, r.wordTransFold)
          ]! !== 0
        ) {
          const wt = F.lookupWordTransSpan(src, pos, end, r.wordTrans, r.wordTransFold);
          if (wt !== undefined) tr = wt.trans;
        }
        e.emitVM(pos, end, k);
        F.execRes.end = end;
        F.execRes.tr = tr;
        return true;
      }
    }
  }

  if (r.flags & F.WF_REQUIRE_TABLE_HIT) return false;

  let kind: TokenKind = TokenKind.Plain;
  if ((r.flags & F.WF_CAMEL_TYPE) !== 0 && F.isCamelType(src, pos, end)) {
    kind = TokenKind.Type;
  }
  if (kind === TokenKind.Plain && checkHit && (phases & 4) !== 0) {
    const ck = matchWordChecks(src, pos, end, wsEnd, r.checks, F.WC_ON_FALLBACK, cm);
    if (ck >= 0) {
      end = wordCheckRes.end;
      kind = ck as TokenKind;
      if (wordCheckRes.tr.op !== F.TR_STAY) tr = wordCheckRes.tr;
    }
  }
  if (kind === TokenKind.Plain && (r.flags & F.WF_CALL_PAREN) !== 0) {
    if (wsEnd < 0) wsEnd = F.skipHSpace(src, end);
    if (wsEnd < n && src.charCodeAt(wsEnd) === 40) kind = TokenKind.Func;
  }
  if (kind === TokenKind.Plain) kind = r.fallbackKind;
  if (kind !== TokenKind.Plain) e.emitVM(pos, end, kind);
  F.execRes.end = end;
  F.execRes.tr = tr;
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
  if (hdr & F.HDR_AT_LINE_START && !lineStart) return false;
  if (hdr & F.HDR_PREV_MASK && (pos > 0 || resumed)) {
    const hit = F.hasMask(prevMask, pos > 0 ? src.charCodeAt(pos - 1) : 10);
    if (((hdr & F.HDR_PREV_INVERT) !== 0) === hit) return false;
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
  cm: F.CompiledVM,
  e: Emitter,
): boolean {
  const n = src.length;
  const resumed = e.isResumed();
  const sub = cm.ruleSubs[rIdx]!;

  switch (cm.ruleOps[rIdx]!) {
    case F.OP_LIT: {
      const r = cm.lits[sub]!;
      if (!checkRuleHdr(src, pos, lineStart, resumed, r.hdr, r.prevMask)) return false;
      const fold = (r.flags & F.LF_CASE_INSENSITIVE) !== 0;
      const reqSpace = (r.flags & F.LF_REQUIRE_SPACE_AFTER) !== 0;
      const hasNext = (r.flags & F.LF_HAS_NEXT_MASK) !== 0;
      for (let i = 0; i < r.lits.length; i++) {
        const lit = r.lits[i]!;
        const ok = fold ? F.matchPrefixFold(src, pos, r.litsLower[i]!) : src.startsWith(lit, pos);
        if (!ok) continue;
        const end = pos + lit.length;
        if (reqSpace && end < n && !F.isWordSpace(src.charCodeAt(end))) continue;
        if (hasNext && (end >= n || !F.hasMask(r.nextMask, src.charCodeAt(end)))) continue;
        if (r.emit !== TokenKind.Plain) e.emitVM(pos, end, r.emit);
        F.execRes.end = end;
        F.execRes.tr = r.trans;
        return true;
      }
      return false;
    }

    case F.OP_WORD: {
      const r = cm.words[sub]!;
      return checkRuleHdr(src, pos, lineStart, resumed, r.hdr, r.prevMask) && execWord(src, pos, r, cm, e);
    }

    case F.OP_NUMBER: {
      const r = cm.nums[sub]!;
      if (!checkRuleHdr(src, pos, lineStart, resumed, r.hdr, r.prevMask)) return false;
      if (r.flags & F.NF_DOT_LEADING && (pos + 1 >= n || !isDigit(src.charCodeAt(pos + 1)))) return false;
      let end = scanNumber(src, pos);
      if (r.flags & F.NF_HAS_SUFFIX && end < n && F.hasMask(r.suffixMask, src.charCodeAt(end))) {
        const patEnd = execPatMatchEnd(src, end, cm, r.suffixPat);
        if (patEnd >= 0) end = patEnd;
      }
      e.emitVM(pos, end, TokenKind.Number);
      F.execRes.end = end;
      F.execRes.tr = r.trans;
      return true;
    }

    case F.OP_QUOTED: {
      const r = cm.quoted[sub]!;
      return checkRuleHdr(src, pos, lineStart, resumed, r.hdr, r.prevMask) && execQuoted(src, pos, r, e);
    }

    case F.OP_COMMENT: {
      const r = cm.comments[sub]!;
      if (!checkRuleHdr(src, pos, lineStart, resumed, r.hdr, r.prevMask)) return false;
      if (r.flags & F.CF_BLOCK) {
        if (!src.startsWith(r.open, pos)) return false;
        let end: number;
        if (r.flags & F.CF_NESTED) {
          end = scanNestedComment(src, pos + r.open.length, r.open, r.closeStr);
        } else {
          const idx = src.indexOf(r.closeStr, pos + r.open.length);
          end = idx >= 0 ? idx + r.closeStr.length : n;
        }
        e.emitVM(pos, end, TokenKind.Comment);
        F.execRes.end = end;
        F.execRes.tr = r.trans;
        return true;
      }
      for (let i = 0; i < r.lits.length; i++) {
        const lit = r.lits[i]!;
        if (!src.startsWith(lit, pos)) continue;
        const nl = src.indexOf("\n", pos + lit.length);
        const end = nl >= 0 ? nl : n;
        e.emitVM(pos, end, TokenKind.Comment);
        F.execRes.end = end;
        F.execRes.tr = r.trans;
        return true;
      }
      return false;
    }

    case F.OP_PAT: {
      const r = cm.pats[sub]!;
      if (!checkRuleHdr(src, pos, lineStart, resumed, r.hdr, r.prevMask)) return false;
      const end = e.checkpointsActive()
        ? runPat(src, pos, n, r.patOff, cm, e, outerMode, outerStack, outerStackBase, outerSp, r.trans)
        : runPat(src, pos, n, r.patOff, cm, e);
      if (end < 0) return false;
      F.execRes.end = end;
      F.execRes.tr = r.trans;
      return true;
    }
  }
  return false;
}
