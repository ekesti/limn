import { findByte2, findByte3 } from "../cursor.js";
import type { Checkpoint, Emitter } from "../engine.js";
import { TokenKind } from "../token.js";
import { execRule, execWord } from "./exec.js";
import * as F from "./format.js";
import { dispatchEmbed, findUntil, scanLineClose } from "./pat.js";

const SCAN_STACK_SLOTS = 64;
const SCAN_MAX_DEPTH = 32;
const scanStackPool = new Uint8Array(SCAN_STACK_SLOTS * SCAN_MAX_DEPTH);
let scanDepth = 0;

function applyTransPacked(
  mode: number,
  stack: Uint8Array,
  stackBase: number,
  sp: number,
  tr: F.VMTrans,
): number {
  switch (tr.op) {
    case F.TR_SET:
      return (sp << 8) | tr.mode;
    case F.TR_PUSH:
      if (sp < SCAN_STACK_SLOTS) {
        stack[stackBase + sp] = tr.retMode === 0xff ? mode : tr.retMode;
        sp++;
      }
      return (sp << 8) | tr.mode;
    case F.TR_POP:
      if (sp > 0) {
        sp--;
        return (sp << 8) | stack[stackBase + sp]!;
      }
      return (sp << 8) | tr.mode;
    case F.TR_RESET:
      return tr.mode;
    default:
      return (sp << 8) | mode;
  }
}

function applyReconsumePacked(
  stack: Uint8Array,
  stackBase: number,
  sp: number,
  tr: F.VMTrans,
): number {
  if (tr.op !== F.TR_SET_RECONSUME && sp > 0) {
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
  tr: F.VMTrans,
): { mode: number; stack: Uint8Array } {
  const nsp0 = Math.min(sp, SCAN_STACK_SLOTS);
  const out = new Uint8Array(Math.min(nsp0 + 1, SCAN_STACK_SLOTS));
  for (let k = 0; k < nsp0; k++) out[k] = stack[stackBase + k]!;
  const packed = applyTransPacked(mode, out, 0, nsp0, tr);
  return { mode: packed & 0xff, stack: out.subarray(0, packed >>> 8) };
}

function tryRuleChain(
  src: string,
  pos: number,
  lineStart: boolean,
  chain: Uint8Array,
  cm: F.CompiledVM,
  e: Emitter,
  outerMode: number,
  outerStack: Uint8Array,
  outerStackBase: number,
  outerSp: number,
): boolean {
  for (let ci = 0; ci < chain.length; ci++) {
    if (execRule(src, pos, lineStart, chain[ci]!, outerMode, outerStack, outerStackBase, outerSp, cm, e)) {
      return true;
    }
    if (e.stopped()) return false;
  }
  return false;
}

export function scanVM(src: string, cm: F.CompiledVM, e: Emitter): void {
  scanVMMode(src, cm, cm.startMode, e);
}

export function scanVMMode(src: string, cm: F.CompiledVM, startMode: number, e: Emitter): void {
  if (src.length === 0) return;
  const res = e.takeResume();
  if (res !== undefined) {
    if (res.frameIdx < res.cp._embeds.length) {
      resumeEmbedded(src, cm, res.cp, res.frameIdx, e);
      return;
    }
    const safeMode = res.cp._mode >= 0 && res.cp._mode < cm.modes.length ? res.cp._mode : startMode;
    scanVMRange(src, 0, cm, startMode, safeMode, res.cp._mode >= 0 ? res.cp._stack : undefined, true, false, e);
    return;
  }
  scanVMRange(src, 0, cm, startMode, startMode, undefined, true, e.embedAtLineStart(), e);
}

function resumeEmbedded(
  src: string,
  cm: F.CompiledVM,
  cp: Checkpoint,
  frameIdx: number,
  e: Emitter,
): void {
  const n = src.length;
  const frame = cp._embeds[frameIdx]!;
  let bodyEnd = n;
  let closeStart = n;
  let closeEnd = n;
  let closeKind: TokenKind = TokenKind.Plain;

  if (frame.close.tag === 1) {
    const closeStr = cm.strings[frame.close.strIdx];
    const closeLower = cm.stringsLower[frame.close.strIdx];
    if (closeStr === undefined || closeLower === undefined) {
      scanVMRange(src, 0, cm, cm.startMode, cm.startMode, undefined, true, false, e);
      return;
    }
    const afterMask = frame.close.afterMaskIdx !== 0xff ? cm.masks[frame.close.afterMaskIdx] : undefined;
    const fold = (frame.close.flags & 1) !== 0;
    const atZero =
      closeStr.length > 1 &&
      closeStr.charCodeAt(0) === 10 &&
      (!fold && afterMask === undefined
        ? src.startsWith(closeStr.slice(1))
        : findUntil(src, 0, Math.min(n, closeStr.length), closeStr.slice(1), closeLower.slice(1), fold, afterMask) === 0);
    if (atZero) {
      bodyEnd = closeStart = closeEnd = 0;
    } else {
      const idx = findUntil(src, 0, n, closeStr, closeLower, fold, afterMask);
      if (idx >= 0) bodyEnd = closeStart = closeEnd = idx;
    }
  } else {
    [bodyEnd, closeEnd] = scanLineClose(src, 0, n, frame.close.delim, frame.close.flags, frame.close.maxLead);
    closeStart = bodyEnd;
    closeKind = frame.close.closeKind;
  }

  if (bodyEnd > 0) {
    e.setResume(cp, frameIdx + 1);
    dispatchEmbed(src, 0, bodyEnd, frame.target, cm, e, true, frame);
  }
  if (e.stopped()) return;

  if (closeEnd > closeStart && closeKind !== TokenKind.Plain) {
    e.emitVM(closeStart, closeEnd, closeKind);
  }
  if (closeEnd < n) {
    const outerMode = frame.outerMode < cm.modes.length ? frame.outerMode : cm.startMode;
    scanVMRange(
      src, closeEnd, cm, cm.startMode, outerMode, frame.outerStack,
      closeEnd === 0 || src.charCodeAt(closeEnd - 1) === 10, closeEnd > 0, e,
    );
  }
}

function scanVMRange(
  src: string,
  startPos: number,
  cm: F.CompiledVM,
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
      if (hasCP && lineStart && i !== lastCP && (i > 0 ? src.charCodeAt(i - 1) === 10 : emitCpAtStart)) {
        lastCP = i;
        if (!e.emitCheckpoint(i, startMode, mode, stack, stackBase, sp)) break;
      }
      const b = src.charCodeAt(i);
      let act = b < 0x80 ? m.action[b]! : m.action[0x80]!;

      if (((act - F.ACT_GUARD_BASE) >>> 0) < 16) {
        const g = m.guards[act - F.ACT_GUARD_BASE]!;
        if ((g.atLineStart && lineStart) || (i + 1 < n && F.hasMask(g.mask, src.charCodeAt(i + 1)))) {
          if (tryRuleChain(src, i, lineStart, m.chains[g.chainIdx]!, cm, e, mode, stack, stackBase, sp)) {
            if (F.execRes.end > i) {
              i = F.execRes.end;
              lineStart = src.charCodeAt(F.execRes.end - 1) === 10;
            }
            if (F.execRes.tr.op !== F.TR_STAY) {
              const p = applyTransPacked(mode, stack, stackBase, sp, F.execRes.tr);
              mode = p & 0xff;
              sp = p >>> 8;
              m = modes[mode]!;
            }
            continue;
          }
          if (e.stopped()) break;
        }
        if (g.fallbackEmit === F.GUARD_FALLBACK_IDENT) {
          act = F.ACT_IDENT;
        } else {
          if (g.fallbackEmit !== TokenKind.Plain) e.emitVM(i, i + 1, g.fallbackEmit as TokenKind);
          i++;
          lineStart = false;
          if (g.fallbackTrans.op !== F.TR_STAY) {
            const p = applyTransPacked(mode, stack, stackBase, sp, g.fallbackTrans);
            mode = p & 0xff;
            sp = p >>> 8;
            m = modes[mode]!;
          }
          continue;
        }
      }

      switch (act) {
        case F.ACT_SKIP_WS:
          i++;
          while (i < n) {
            const c = src.charCodeAt(i);
            if (c > 32 || (c !== 32 && c !== 9 && c !== 13)) break;
            i++;
          }
          continue;

        case F.ACT_SKIP_WS_NL:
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
            if (c === 32 || c === 9 || c === 13) i++;
            else if (c === 10) {
              lineStart = true;
              i++;
              if (hasCP) break;
            } else break;
          }
          continue;

        case F.ACT_DEFAULT_RUN: {
          const start = i;
          i++;
          const sc = m.defaultStopCnt;
          if (!hasCP || m.action[10] !== F.ACT_DEFAULT_RUN) {
            if (sc === 0) i = n;
            else if (sc === 1) {
              const idx = src.indexOf(m.defaultStop0Str, i);
              i = idx >= 0 ? idx : n;
            } else if (sc === 2) i = findByte2(src, i, m.defaultStop0, m.defaultStop1);
            else if (sc === 3) i = findByte3(src, i, m.defaultStop0, m.defaultStop1, m.defaultStop2);
            else {
              while (i < n) {
                const c = src.charCodeAt(i);
                if ((c < 0x80 ? m.action[c]! : m.action[0x80]!) !== F.ACT_DEFAULT_RUN) break;
                i++;
              }
            }
          } else if (b !== 10) {
            if (sc === 0) {
              const nl = src.indexOf("\n", i);
              i = nl >= 0 ? nl + 1 : n;
            } else if (sc === 1) {
              i = findByte2(src, i, m.defaultStop0, 10);
              if (i < n && src.charCodeAt(i) === 10) i++;
            } else if (sc === 2) {
              i = findByte3(src, i, m.defaultStop0, m.defaultStop1, 10);
              if (i < n && src.charCodeAt(i) === 10) i++;
            } else {
              while (i < n) {
                const c = src.charCodeAt(i);
                if ((c < 0x80 ? m.action[c]! : m.action[0x80]!) !== F.ACT_DEFAULT_RUN) break;
                i++;
                if (c === 10) break;
              }
            }
          }
          if (m.defaultKind !== TokenKind.Plain) e.emitVM(start, i, m.defaultKind);
          lineStart = src.charCodeAt(i - 1) === 10;
          if (m.defaultTr.op !== F.TR_STAY) {
            const p = applyTransPacked(mode, stack, stackBase, sp, m.defaultTr);
            mode = p & 0xff;
            sp = p >>> 8;
            m = modes[mode]!;
          }
          continue;
        }

        case F.ACT_NEWLINE:
          i++;
          lineStart = true;
          if (m.newlineTr.op !== F.TR_STAY) {
            const p = applyTransPacked(mode, stack, stackBase, sp, m.newlineTr);
            mode = p & 0xff;
            sp = p >>> 8;
            m = modes[mode]!;
          }
          continue;

        case F.ACT_POP_RECONSUME: {
          const p = applyReconsumePacked(stack, stackBase, sp, m.defaultTr);
          mode = p & 0xff;
          sp = p >>> 8;
          m = modes[mode]!;
          continue;
        }

        case F.ACT_IDENT:
          execWord(src, i, m.fastIdent!, cm, e);
          i = F.execRes.end;
          lineStart = false;
          if (F.execRes.tr.op !== F.TR_STAY) {
            const p = applyTransPacked(mode, stack, stackBase, sp, F.execRes.tr);
            mode = p & 0xff;
            sp = p >>> 8;
            m = modes[mode]!;
          }
          continue;
      }

      if (act < F.ACT_DIRECT_BASE) {
        if (act >= F.ACT_EMIT_TRANS_BASE) {
          const slEnt = m.fastSingle[act - F.ACT_EMIT_TRANS_BASE]!;
          if (slEnt.emit !== TokenKind.Plain) e.emitVM(i, i + 1, slEnt.emit);
          i++;
          lineStart = false;
          if (slEnt.trans.op !== F.TR_STAY) {
            const p = applyTransPacked(mode, stack, stackBase, sp, slEnt.trans);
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
          if ((c < 0x80 ? m.action[c]! : m.action[0x80]!) !== act) break;
          i++;
        }
        e.emitVM(start, i, (act - F.ACT_EMIT_SINGLE_BASE) as TokenKind);
        lineStart = false;
        continue;
      }

      const matched =
        act < F.ACT_CHAIN_BASE
          ? execRule(src, i, lineStart, act - F.ACT_DIRECT_BASE, mode, stack, stackBase, sp, cm, e)
          : tryRuleChain(src, i, lineStart, m.chains[act - F.ACT_CHAIN_BASE]!, cm, e, mode, stack, stackBase, sp);
      if (e.stopped()) break;
      if (matched) {
        if (F.execRes.end > i) {
          i = F.execRes.end;
          lineStart = src.charCodeAt(F.execRes.end - 1) === 10;
        }
        if (F.execRes.tr.op !== F.TR_STAY) {
          const p = applyTransPacked(mode, stack, stackBase, sp, F.execRes.tr);
          mode = p & 0xff;
          sp = p >>> 8;
          m = modes[mode]!;
        }
        continue;
      }

      if (m.defaultTr.op === F.TR_POP_RECONSUME || m.defaultTr.op === F.TR_SET_RECONSUME) {
        const p = applyReconsumePacked(stack, stackBase, sp, m.defaultTr);
        mode = p & 0xff;
        sp = p >>> 8;
        m = modes[mode]!;
        continue;
      }

      if (b === 10) {
        if (m.defaultKind !== TokenKind.Plain) e.emitVM(i, i + 1, m.defaultKind);
        i++;
        lineStart = true;
        if (m.newlineTr.op !== F.TR_STAY) {
          const p = applyTransPacked(mode, stack, stackBase, sp, m.newlineTr);
          mode = p & 0xff;
          sp = p >>> 8;
          m = modes[mode]!;
        }
        continue;
      }

      const next = b >= 0x80 ? F.skipCodePoint(src, i) : i + 1;
      if (m.defaultKind !== TokenKind.Plain) e.emitVM(i, next, m.defaultKind);
      i = next;
      lineStart = false;
      if (m.defaultTr.op !== F.TR_STAY) {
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
