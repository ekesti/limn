import { scanNumber } from "../cursor.js";
import type { Checkpoint, Emitter } from "../engine.js";
import { TokenKind } from "../token.js";
import { execRule, execWord } from "./exec.js";
import { execPatMatchEnd, findUntil, scanFenceClose, scanLineClose } from "./pat.js";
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

export function applyTransSlice(
  mode: number,
  stack: Uint8Array,
  stackBase: number,
  sp: number,
  tr: VMTrans,
): { mode: number; stack: Uint8Array } {
  const out = new Uint8Array(Math.min(sp + 1, SCAN_STACK_SLOTS));
  for (let k = 0; k < sp && k < SCAN_STACK_SLOTS; k++) {
    out[k] = stack[stackBase + k]!;
  }
  let nsp = Math.min(sp, SCAN_STACK_SLOTS);
  let nextMode = mode;
  switch (tr.op) {
    case TR_SET:
      nextMode = tr.mode;
      break;
    case TR_PUSH:
      if (nsp < SCAN_STACK_SLOTS) {
        out[nsp] = tr.retMode === 0xff ? mode : tr.retMode;
        nsp++;
      }
      nextMode = tr.mode;
      break;
    case TR_POP:
      if (nsp > 0) {
        nsp--;
        nextMode = out[nsp]!;
      } else {
        nextMode = tr.mode;
      }
      break;
    case TR_RESET:
      nsp = 0;
      nextMode = tr.mode;
      break;
  }
  return { mode: nextMode, stack: out.subarray(0, nsp) };
}

function tryRuleChain(
  src: string,
  pos: number,
  lineStart: boolean,
  chain: Uint8Array,
  cm: CompiledVM,
  e: Emitter,
  outerMode: number,
  outerStack: Uint8Array,
  outerStackBase: number,
  outerSp: number,
): boolean {
  for (let ci = 0; ci < chain.length; ci++) {
    if (
      execRule(
        src,
        pos,
        lineStart,
        chain[ci]!,
        outerMode,
        outerStack,
        outerStackBase,
        outerSp,
        cm,
        e,
      )
    ) {
      return true;
    }
  }
  return false;
}

export function scanVM(src: string, cm: CompiledVM, e: Emitter): void {
  scanVMMode(src, cm, cm.startMode, e);
}

export function scanVMMode(src: string, cm: CompiledVM, startMode: number, e: Emitter): void {
  const n = src.length;
  if (n === 0) return;
  const res = e.takeResume();
  if (res !== undefined) {
    if (res.frameIdx < res.cp._embeds.length) {
      resumeEmbedded(src, cm, res.cp, res.frameIdx, e);
      return;
    }
    if (res.cp._mode < 0) {
      scanVMRange(src, 0, cm, startMode, startMode, undefined, true, false, e);
      return;
    }
    const safeMode = res.cp._mode < cm.modes.length ? res.cp._mode : startMode;
    scanVMRange(src, 0, cm, startMode, safeMode, res.cp._stack, true, false, e);
    return;
  }
  scanVMRange(src, 0, cm, startMode, startMode, undefined, true, false, e);
}

function resumeEmbedded(
  src: string,
  cm: CompiledVM,
  cp: Checkpoint,
  frameIdx: number,
  e: Emitter,
): void {
  const n = src.length;
  const frame = cp._embeds[frameIdx]!;
  let bodyEnd = n;
  let closeEnd = n;
  let closeKind: TokenKind = TokenKind.Plain;

  if (frame.close.tag === 1) {
    const closeStr = cm.strings[frame.close.strIdx];
    const closeLower = cm.stringsLower[frame.close.strIdx];
    if (closeStr === undefined || closeLower === undefined) {
      scanVMRange(src, 0, cm, cm.startMode, cm.startMode, undefined, true, false, e);
      return;
    }
    const afterMask =
      frame.close.afterMaskIdx !== 0xff ? cm.masks[frame.close.afterMaskIdx] : undefined;
    const fold = (frame.close.flags & 1) !== 0;
    let idx = -1;
    if (closeStr.length > 1 && closeStr.charCodeAt(0) === 10) {
      const tail = closeStr.slice(1);
      if (!fold && afterMask === undefined) {
        if (src.startsWith(tail)) idx = 0;
      } else if (
        findUntil(src, 0, Math.min(n, closeStr.length), tail, closeLower.slice(1), fold, afterMask) === 0
      ) {
        idx = 0;
      }
    }
    if (idx < 0) {
      idx = findUntil(src, 0, n, closeStr, closeLower, fold, afterMask);
    }
    bodyEnd = idx >= 0 ? idx : n;
    closeEnd = bodyEnd;
  } else if (frame.close.tag === 2) {
    [bodyEnd, closeEnd] = scanFenceClose(
      src,
      0,
      n,
      frame.close.ch,
      frame.close.minLen,
      frame.close.maxLead,
    );
    closeKind = frame.close.closeKind;
  } else {
    [bodyEnd, closeEnd] = scanLineClose(src, 0, n, frame.close.delim, frame.close.flags);
    closeKind = frame.close.closeKind;
  }

  if (bodyEnd > 0) {
    e.setResume(cp, frameIdx + 1);
    if (frame.target.tag === 1) {
      const loader = cm.embeds[frame.target.embedIdx];
      const scan = loader !== undefined ? loader()?.scan : undefined;
      e.embedOpt(src, 0, bodyEnd, scan, frame.target.fallback, true, frame);
    } else if (frame.target.tag === 2) {
      const scan = e.lookup(frame.target.lang)?.scan;
      e.embedOpt(src, 0, bodyEnd, scan, frame.target.fallback, true, frame);
    } else {
      const targetMode = frame.target.startMode;
      e.embedOpt(
        src,
        0,
        bodyEnd,
        (sub, child) => scanVMMode(sub, cm, targetMode, child),
        frame.target.fallback,
        true,
        frame,
      );
    }
  }

  if (e.stopped()) return;

  if (closeEnd > bodyEnd && closeKind !== TokenKind.Plain) {
    e.emit(bodyEnd, closeEnd, closeKind);
  }

  if (closeEnd < n) {
    const outerMode = frame.outerMode < cm.modes.length ? frame.outerMode : cm.startMode;
    const lineStart = closeEnd === 0 || src.charCodeAt(closeEnd - 1) === 10;
    scanVMRange(
      src,
      closeEnd,
      cm,
      cm.startMode,
      outerMode,
      frame.outerStack,
      lineStart,
      closeEnd > 0,
      e,
    );
  }
}

function scanVMRange(
  src: string,
  startPos: number,
  cm: CompiledVM,
  startMode: number,
  initMode: number,
  initStack: Uint8Array | undefined,
  initLineStart: boolean,
  emitCpAtStart: boolean,
  e: Emitter,
): void {
  const n = src.length;
  if (startPos >= n) return;
  const usePool = scanDepth < SCAN_MAX_DEPTH;
  const stackBase = usePool ? scanDepth * SCAN_STACK_SLOTS : 0;
  if (usePool) scanDepth++;
  try {
  const stack = usePool ? scanStackPool : new Uint8Array(SCAN_STACK_SLOTS);
  const modes = cm.modes;
  let sp = initStack !== undefined ? Math.min(initStack.length, SCAN_STACK_SLOTS) : 0;
  for (let k = 0; k < sp; k++) {
    const mId = initStack![k]!;
    stack[stackBase + k] = mId < modes.length ? mId : startMode;
  }
  let mode = initMode;
  let m = modes[mode]!;
  let i = startPos;
  let lineStart = initLineStart;
  const hasCP = e.checkpointsActive();
  let lastCP = emitCpAtStart ? -1 : startPos;

  while (i < n && !e.stopped()) {
    if (hasCP && i !== lastCP && i > 0 && src.charCodeAt(i - 1) === 10 && lineStart) {
      lastCP = i;
      if (!e.emitCheckpoint(i, startMode, mode, stack, stackBase, sp)) {
        break;
      }
    }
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
        if (b === 10) {
          lineStart = true;
          i++;
          if (hasCP) continue;
        } else {
          i++;
        }
        while (i < n) {
          const c = src.charCodeAt(i);
          if (c > 32) break;
          if (c === 32 || c === 9 || c === 13) {
            i++;
          } else if (c === 10) {
            lineStart = true;
            i++;
            if (hasCP) break;
          } else {
            break;
          }
        }
        continue;

      case ACT_DEFAULT_RUN: {
        const start = i;
        i++;
        if (hasCP) {
          if (b !== 10) {
            while (i < n) {
              const c = src.charCodeAt(i);
              const a = c < 0x80 ? m.action[c]! : m.action[0x80]!;
              if (a !== ACT_DEFAULT_RUN) break;
              i++;
              if (c === 10) break;
            }
          }
        } else {
          while (i < n) {
            const c = src.charCodeAt(i);
            const a = c < 0x80 ? m.action[c]! : m.action[0x80]!;
            if (a !== ACT_DEFAULT_RUN) break;
            i++;
          }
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
          tryRuleChain(src, i, lineStart, m.chains[m.guardChain[b]!]!, cm, e, mode, stack, stackBase, sp)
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
          tryRuleChain(src, i, lineStart, m.chains[lg.chainIdx]!, cm, e, mode, stack, stackBase, sp)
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
        ? execRule(src, i, lineStart, act - ACT_DIRECT_BASE, mode, stack, stackBase, sp, cm, e)
        : tryRuleChain(src, i, lineStart, m.chains[act - ACT_CHAIN_BASE]!, cm, e, mode, stack, stackBase, sp);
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
