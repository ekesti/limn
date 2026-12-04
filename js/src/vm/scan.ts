import { scanNumber } from "../cursor.js";
import type { Emitter } from "../engine.js";
import { TokenKind } from "../token.js";
import { execRule, execWord } from "./exec.js";
import { execPatMatchEnd } from "./pat.js";
import {
  ACT_CHAIN_BASE,
  ACT_DEFAULT_RUN,
  ACT_DIRECT_BASE,
  ACT_EMIT_SINGLE_BASE,
  ACT_EMIT_TRANS_BASE,
  ACT_IDENT_FAST,
  ACT_IDENT_GUARD,
  ACT_IDENT_SIMPLE,
  ACT_LIT_GUARD,
  ACT_NEWLINE,
  ACT_NUMBER_FAST,
  ACT_POP_RECONSUME,
  ACT_QUOTED_FAST0,
  ACT_QUOTED_FAST1,
  ACT_SKIP_WS,
  ACT_SKIP_WS_NL,
  type CompiledVM,
  execRes,
  hasMask,
  lookupWordTransSpan,
  skipCodePoint,
  skipHSpace,
  TR_POP,
  TR_POP_RECONSUME,
  TR_PUSH,
  TR_RESET,
  TR_SET,
  TR_SET_RECONSUME,
  TR_STAY,
  type VMTrans,
  WF_CALL_PAREN,
  wtTag,
} from "./format.js";
import { scanFastQuoted } from "./quoted.js";

const SCAN_STACK_SLOTS = 64;
const SCAN_MAX_DEPTH = 32;
const scanStackPool = new Uint8Array(SCAN_STACK_SLOTS * SCAN_MAX_DEPTH);
let scanDepth = 0;

function applyTransPacked(
  mode: number,
  stack: Uint8Array,
  stackBase: number,
  sp: number,
  tr: VMTrans,
): number {
  switch (tr.op) {
    case TR_SET:
      return (sp << 8) | tr.mode;
    case TR_PUSH:
      if (sp < 64) {
        stack[stackBase + sp] = tr.retMode === 0xff ? mode : tr.retMode;
        sp++;
      }
      return (sp << 8) | tr.mode;
    case TR_POP:
      if (sp > 0) {
        sp--;
        return (sp << 8) | stack[stackBase + sp]!;
      }
      return (sp << 8) | tr.mode;
    case TR_RESET:
      return tr.mode;
    default:
      return (sp << 8) | mode;
  }
}

function applyReconsumePacked(
  stack: Uint8Array,
  stackBase: number,
  sp: number,
  tr: VMTrans,
): number {
  if (tr.op !== TR_SET_RECONSUME && sp > 0) {
    sp--;
    return (sp << 8) | stack[stackBase + sp]!;
  }
  return (sp << 8) | tr.mode;
}

function tryRuleChain(
  src: string,
  pos: number,
  lineStart: boolean,
  chain: Uint8Array,
  cm: CompiledVM,
  e: Emitter,
): boolean {
  for (let ci = 0; ci < chain.length; ci++) {
    if (execRule(src, pos, lineStart, chain[ci]!, cm, e)) return true;
  }
  return false;
}

export function scanVM(src: string, cm: CompiledVM, e: Emitter): void {
  scanVMMode(src, cm, cm.startMode, e);
}

export function scanVMMode(src: string, cm: CompiledVM, startMode: number, e: Emitter): void {
  const n = src.length;
  if (n === 0) return;
  const usePool = scanDepth < SCAN_MAX_DEPTH;
  const stackBase = usePool ? scanDepth * SCAN_STACK_SLOTS : 0;
  if (usePool) scanDepth++;
  try {
  const stack = usePool ? scanStackPool : new Uint8Array(SCAN_STACK_SLOTS);
  const modes = cm.modes;
  let sp = 0;
  let mode = startMode;
  let m = modes[mode]!;
  let i = 0;
  let lineStart = true;

  while (i < n) {
    const b = src.charCodeAt(i);
    const act = b < 0x80 ? m.action[b]! : m.action[0x80]!;

    switch (act) {
      case ACT_SKIP_WS:
        i++;
        while (i < n) {
          const c = src.charCodeAt(i);
          if (c > 32 || (c !== 32 && c !== 9 && c !== 13)) break;
          i++;
        }
        continue;

      case ACT_SKIP_WS_NL:
        if (b === 10) lineStart = true;
        i++;
        while (i < n) {
          const c = src.charCodeAt(i);
          if (c > 32) break;
          if (c === 32 || c === 9 || c === 13) {
            i++;
          } else if (c === 10) {
            lineStart = true;
            i++;
          } else {
            break;
          }
        }
        continue;

      case ACT_DEFAULT_RUN: {
        const start = i;
        i++;
        while (i < n) {
          const c = src.charCodeAt(i);
          const a = c < 0x80 ? m.action[c]! : m.action[0x80]!;
          if (a !== ACT_DEFAULT_RUN) break;
          i++;
        }
        if (m.defaultKind !== TokenKind.Plain) e.emit(start, i, m.defaultKind);
        lineStart = src.charCodeAt(i - 1) === 10;
        if (m.defaultTr.op !== TR_STAY) {
          const p = applyTransPacked(mode, stack, stackBase, sp, m.defaultTr);
          mode = p & 0xff;
          sp = p >>> 8;
          m = modes[mode]!;
        }
        continue;
      }

      case ACT_NEWLINE:
        i++;
        lineStart = true;
        if (m.newlineTr.op !== TR_STAY) {
          const p = applyTransPacked(mode, stack, stackBase, sp, m.newlineTr);
          mode = p & 0xff;
          sp = p >>> 8;
          m = modes[mode]!;
        }
        continue;

      case ACT_POP_RECONSUME: {
        const p = applyReconsumePacked(stack, stackBase, sp, m.defaultTr);
        mode = p & 0xff;
        sp = p >>> 8;
        m = modes[mode]!;
        continue;
      }

      case ACT_IDENT_SIMPLE: {
        const wr = m.fastIdent!;
        const cont = wr.contMask;
        let end = i + 1;
        while (end < n) {
          const c = src.charCodeAt(end);
          if (cont[c < 0x80 ? c : 0x80]! === 0) break;
          end++;
        }
        if (wr.tableIdx >= 0) {
          const k = cm.tables[wr.tableIdx]!.lookupSpan(src, i, end);
          if (k !== TokenKind.Plain) {
            e.emit(i, end, k);
            if (
              wr.wordTrans.length > 0 &&
              wr.wtFirstMask[
                wtTag(b & 0xff, src.charCodeAt(end - 1) & 0xff, end - i, wr.wordTransFold)
              ]! !== 0
            ) {
              const wt = lookupWordTransSpan(src, i, end, wr.wordTrans, wr.wordTransFold);
              if (wt !== undefined) {
                const p = applyTransPacked(mode, stack, stackBase, sp, wt.trans);
                mode = p & 0xff;
                sp = p >>> 8;
                m = modes[mode]!;
              }
            }
            i = end;
            lineStart = false;
            continue;
          }
        }
        if (wr.flags & WF_CALL_PAREN) {
          const p = skipHSpace(src, end);
          if (p < n && src.charCodeAt(p) === 40) e.emit(i, end, TokenKind.Func);
        }
        i = end;
        lineStart = false;
        continue;
      }

      case ACT_IDENT_GUARD:
        if (
          i + 1 < n &&
          hasMask(m.identGuardMask, src.charCodeAt(i + 1)) &&
          tryRuleChain(src, i, lineStart, m.chains[m.guardChain[b]!]!, cm, e)
        ) {
          if (execRes.end > i) {
            i = execRes.end;
            lineStart = src.charCodeAt(execRes.end - 1) === 10;
          }
          if (execRes.tr.op !== TR_STAY) {
            const p = applyTransPacked(mode, stack, stackBase, sp, execRes.tr);
            mode = p & 0xff;
            sp = p >>> 8;
            m = modes[mode]!;
          }
          continue;
        }
      // falls through to ACT_IDENT_FAST
      case ACT_IDENT_FAST: {
        execWord(src, i, m.fastIdent!, cm, e);
        i = execRes.end;
        lineStart = false;
        if (execRes.tr.op !== TR_STAY) {
          const p = applyTransPacked(mode, stack, stackBase, sp, execRes.tr);
          mode = p & 0xff;
          sp = p >>> 8;
          m = modes[mode]!;
        }
        continue;
      }

      case ACT_NUMBER_FAST: {
        let end = scanNumber(src, i);
        if (m.numSuffixGuard.length > 0 && end < n && hasMask(m.numSuffixGuard, src.charCodeAt(end))) {
          const patEnd = execPatMatchEnd(src, end, cm, m.numSuffixPat);
          if (patEnd >= 0) end = patEnd;
        }
        e.emit(i, end, TokenKind.Number);
        i = end;
        lineStart = false;
        if (m.numTrans.op !== TR_STAY) {
          const p = applyTransPacked(mode, stack, stackBase, sp, m.numTrans);
          mode = p & 0xff;
          sp = p >>> 8;
          m = modes[mode]!;
        }
        continue;
      }

      case ACT_QUOTED_FAST0:
      case ACT_QUOTED_FAST1: {
        const fq = (act === ACT_QUOTED_FAST0 ? m.fastQuoted0 : m.fastQuoted1)!;
        i = scanFastQuoted(src, i, fq, e);
        lineStart = false;
        if (fq.trans.op !== TR_STAY) {
          const p = applyTransPacked(mode, stack, stackBase, sp, fq.trans);
          mode = p & 0xff;
          sp = p >>> 8;
          m = modes[mode]!;
        }
        continue;
      }

      case ACT_LIT_GUARD: {
        const lg = m.litGuards[m.guardChain[b]!]!;
        if (
          i + 1 < n &&
          hasMask(lg.mask, src.charCodeAt(i + 1)) &&
          tryRuleChain(src, i, lineStart, m.chains[lg.chainIdx]!, cm, e)
        ) {
          if (execRes.end > i) {
            i = execRes.end;
            lineStart = src.charCodeAt(execRes.end - 1) === 10;
          }
          if (execRes.tr.op !== TR_STAY) {
            const p = applyTransPacked(mode, stack, stackBase, sp, execRes.tr);
            mode = p & 0xff;
            sp = p >>> 8;
            m = modes[mode]!;
          }
          continue;
        }
        if (lg.emit !== TokenKind.Plain) e.emit(i, i + 1, lg.emit);
        i++;
        lineStart = false;
        if (lg.trans.op !== TR_STAY) {
          const p = applyTransPacked(mode, stack, stackBase, sp, lg.trans);
          mode = p & 0xff;
          sp = p >>> 8;
          m = modes[mode]!;
        }
        continue;
      }
    }

    if (act < ACT_DIRECT_BASE) {
      if (act >= ACT_EMIT_TRANS_BASE) {
        const sl = m.fastSingle[act - ACT_EMIT_TRANS_BASE]!;
        if (sl.emit !== TokenKind.Plain) e.emit(i, i + 1, sl.emit);
        i++;
        lineStart = false;
        if (sl.trans.op !== TR_STAY) {
          const p = applyTransPacked(mode, stack, stackBase, sp, sl.trans);
          mode = p & 0xff;
          sp = p >>> 8;
          m = modes[mode]!;
        }
        continue;
      }
      const start = i;
      i++;
      while (i < n) {
        const c = src.charCodeAt(i);
        const a = c < 0x80 ? m.action[c]! : m.action[0x80]!;
        if (a !== act) break;
        i++;
      }
      e.emit(start, i, (act - ACT_EMIT_SINGLE_BASE) as TokenKind);
      lineStart = false;
      continue;
    }

    const matched =
      act < ACT_CHAIN_BASE
        ? execRule(src, i, lineStart, act - ACT_DIRECT_BASE, cm, e)
        : tryRuleChain(src, i, lineStart, m.chains[act - ACT_CHAIN_BASE]!, cm, e);
    if (matched) {
      if (execRes.end > i) {
        i = execRes.end;
        lineStart = src.charCodeAt(execRes.end - 1) === 10;
      }
      if (execRes.tr.op !== TR_STAY) {
        const p = applyTransPacked(mode, stack, stackBase, sp, execRes.tr);
        mode = p & 0xff;
        sp = p >>> 8;
        m = modes[mode]!;
      }
      continue;
    }

    if (m.defaultTr.op === TR_POP_RECONSUME || m.defaultTr.op === TR_SET_RECONSUME) {
      const p = applyReconsumePacked(stack, stackBase, sp, m.defaultTr);
      mode = p & 0xff;
      sp = p >>> 8;
      m = modes[mode]!;
      continue;
    }

    if (b === 10) {
      if (m.defaultKind !== TokenKind.Plain) e.emit(i, i + 1, m.defaultKind);
      i++;
      lineStart = true;
      if (m.newlineTr.op !== TR_STAY) {
        const p = applyTransPacked(mode, stack, stackBase, sp, m.newlineTr);
        mode = p & 0xff;
        sp = p >>> 8;
        m = modes[mode]!;
      }
      continue;
    }

    const next = b >= 0x80 ? skipCodePoint(src, i) : i + 1;
    if (m.defaultKind !== TokenKind.Plain) e.emit(i, next, m.defaultKind);
    i = next;
    lineStart = false;
    if (m.defaultTr.op !== TR_STAY) {
      const p = applyTransPacked(mode, stack, stackBase, sp, m.defaultTr);
      mode = p & 0xff;
      sp = p >>> 8;
      m = modes[mode]!;
    }
  }
  } finally {
    if (usePool) scanDepth--;
  }
}
