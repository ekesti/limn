import { scanNumber } from "../cursor.js";
import type { Emitter } from "../engine.js";
import { TokenKind } from "../token.js";
import { execRule } from "./exec.js";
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
  skipHSpace,
  TR_POP,
  TR_POP_RECONSUME,
  TR_PUSH,
  TR_RESET,
  TR_RESET_IF_EMPTY,
  TR_SET,
  TR_SET_RECONSUME,
  TR_STAY,
  type VMTrans,
} from "./format.js";
import { execPatMatch } from "./pat.js";
import {
  quotedColonKind,
  scanQuotedEscTail,
  scanQuotedNonRaw,
  scanRawQuoted,
} from "./quoted.js";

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
    case TR_RESET_IF_EMPTY:
      return sp === 0 ? tr.mode : (sp << 8) | mode;
    default:
      return (sp << 8) | mode;
  }
}

export function scanVM(src: string, cm: CompiledVM, e: Emitter): void {
  const n = src.length;
  if (n === 0) return;
  const usePool = scanDepth < SCAN_MAX_DEPTH;
  const stackBase = usePool ? scanDepth * SCAN_STACK_SLOTS : 0;
  if (usePool) scanDepth++;
  const stack = usePool ? scanStackPool : new Uint8Array(SCAN_STACK_SLOTS);
  const modes = cm.modes;
  let sp = 0;
  let mode = cm.startMode;
  let m = modes[mode]!;
  let i = 0;
  let lineStart = true;

  while (i < n) {
    const b = src.charCodeAt(i);
    const act = b < 256 ? m.action[b]! : m.action[0x80]!;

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
          const a = c < 256 ? m.action[c]! : m.action[0x80]!;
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

      case ACT_POP_RECONSUME:
        if (m.defaultTr.op === TR_SET_RECONSUME) {
          mode = m.defaultTr.mode;
        } else if (sp > 0) {
          sp--;
          mode = stack[stackBase + sp]!;
        } else {
          mode = m.defaultTr.mode;
        }
        m = modes[mode]!;
        continue;

      case ACT_IDENT_SIMPLE: {
        const fi = m.fastIdent;
        const cont = fi.cont;
        let end = i + 1;
        while (end < n) {
          const c = src.charCodeAt(end);
          if ((c < 256 ? cont[c]! : cont[0x80]!) === 0) break;
          end++;
        }
        if (end < n && src.charCodeAt(end) === 33 && fi.bangMacro) {
          e.emit(i, end + 1, TokenKind.Func);
          i = end + 1;
          lineStart = false;
          continue;
        }
        if (fi.tableIdx >= 0) {
          const k = cm.tables[fi.tableIdx]!.lookupSpan(src, i, end);
          if (k !== TokenKind.Plain) {
            e.emit(i, end, k);
            if (fi.wordTrans.length > 0 && hasMask(fi.wtFirstMask, b)) {
              const wt = lookupWordTransSpan(src, i, end, fi.wordTrans);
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
        if (fi.callParen) {
          const p = skipHSpace(src, end);
          if (p < n && src.charCodeAt(p) === 40) e.emit(i, end, TokenKind.Func);
        }
        i = end;
        lineStart = false;
        continue;
      }

      case ACT_IDENT_GUARD:
        if (i + 1 < n && hasMask(m.identGuardMask, src.charCodeAt(i + 1))) {
          const chain = m.chains[m.guardChain[b]!]!;
          let matched = false;
          for (let ci = 0; ci < chain.length; ci++) {
            if (execRule(src, i, lineStart, cm.rules[chain[ci]!]!, cm, e)) {
              i = execRes.end;
              lineStart = execRes.end > 0 && src.charCodeAt(execRes.end - 1) === 10;
              if (execRes.tr.op !== TR_STAY) {
                const p = applyTransPacked(mode, stack, stackBase, sp, execRes.tr);
                mode = p & 0xff;
                sp = p >>> 8;
                m = modes[mode]!;
              }
              matched = true;
              break;
            }
          }
          if (matched) continue;
        }
      // falls through to ACT_IDENT_FAST
      case ACT_IDENT_FAST: {
        const fi = m.fastIdent;
        const cont = fi.cont;
        let end = i + 1;
        while (end < n) {
          const c = src.charCodeAt(end);
          if ((c < 256 ? cont[c]! : cont[0x80]!) === 0) break;
          end++;
        }
        if (end < n && src.charCodeAt(end) === 33 && fi.bangMacro) {
          e.emit(i, end + 1, TokenKind.Func);
          i = end + 1;
          lineStart = false;
          if (fi.trans.op !== TR_STAY) {
            const p = applyTransPacked(mode, stack, stackBase, sp, fi.trans);
            mode = p & 0xff;
            sp = p >>> 8;
            m = modes[mode]!;
          }
          continue;
        }

        let nextTr = fi.trans;
        let kind: TokenKind = TokenKind.Plain;
        let preMatched = false;
        if (fi.hasPrePat) {
          const p = skipHSpace(src, end);
          if (
            p < n &&
            hasMask(fi.preGuard, src.charCodeAt(p)) &&
            execPatMatch(src, p, cm, fi.prePatOff)
          ) {
            preMatched = true;
          }
        }
        if (!preMatched && fi.tableIdx >= 0) {
          const k = cm.tables[fi.tableIdx]!.lookupSpan(src, i, end);
          if (k !== TokenKind.Plain) {
            if (fi.hasKwdCallPat) {
              const p = skipHSpace(src, end);
              if (
                p < n &&
                hasMask(fi.kwdCallGuard, src.charCodeAt(p)) &&
                (fi.kwdCallSkipTable < 0 ||
                  cm.tables[fi.kwdCallSkipTable]!.lookupSpan(src, i, end) === TokenKind.Plain) &&
                execPatMatch(src, p, cm, fi.kwdCallPatOff)
              ) {
                kind = TokenKind.Func;
                preMatched = true;
              }
            }
            if (!preMatched) {
              kind = k;
              if (k === TokenKind.Keyword && fi.kwdTrans.op !== TR_STAY) nextTr = fi.kwdTrans;
              if (fi.wordTrans.length > 0 && hasMask(fi.wtFirstMask, b)) {
                const wt = lookupWordTransSpan(src, i, end, fi.wordTrans);
                if (wt !== undefined) nextTr = wt.trans;
              }
              preMatched = true;
            }
          }
        }
        if (!preMatched) {
          if (fi.nonTableWordTrans.length > 0 && hasMask(fi.nonTableWtMask, b)) {
            const wt = lookupWordTransSpan(src, i, end, fi.nonTableWordTrans);
            if (wt !== undefined) nextTr = wt.trans;
          }
          if (fi.hasAfterPat) {
            const p = skipHSpace(src, end);
            if (
              p < n &&
              hasMask(fi.afterGuard, src.charCodeAt(p)) &&
              execPatMatch(src, p, cm, fi.afterPatOff)
            ) {
              kind = fi.afterKind;
            }
          }
          if (kind === TokenKind.Plain && fi.callParen) {
            const p = skipHSpace(src, end);
            if (p < n && src.charCodeAt(p) === 40) kind = TokenKind.Func;
          }
          if (kind === TokenKind.Plain) kind = fi.fallbackKind;
        }
        if (kind !== TokenKind.Plain) e.emit(i, end, kind);
        i = end;
        lineStart = false;
        if (nextTr.op !== TR_STAY) {
          const p = applyTransPacked(mode, stack, stackBase, sp, nextTr);
          mode = p & 0xff;
          sp = p >>> 8;
          m = modes[mode]!;
        }
        continue;
      }

      case ACT_NUMBER_FAST: {
        const end = scanNumber(src, i);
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
        const fq = m.fastQuoted[act - ACT_QUOTED_FAST0]!;
        let end: number;
        if (fq.raw) {
          end = scanRawQuoted(src, i + 1, fq.quoteByte, fq.multiline);
          const kind = fq.colonKey ? quotedColonKind(src, end, fq.emit) : fq.emit;
          e.emit(i, end, kind);
        } else {
          const q = fq.quoteByte;
          const stop = fq.stop;
          let j = i + 1;
          while (j < n) {
            const c = src.charCodeAt(j);
            if (c < 256 && stop[c]! !== 0) break;
            j++;
          }
          if (j < n && src.charCodeAt(j) === 92) {
            if (!fq.colonKey && fq.escapes) {
              end = scanQuotedEscTail(src, i, j, q, fq.multiline, fq.emit, e);
            } else {
              end = scanQuotedNonRaw(
                src,
                i,
                j,
                q,
                fq.multiline,
                fq.escapes,
                fq.colonKey,
                fq.emit,
                e,
              );
            }
          } else {
            end = j < n && src.charCodeAt(j) === q ? j + 1 : j;
            const kind = fq.colonKey ? quotedColonKind(src, end, fq.emit) : fq.emit;
            e.emit(i, end, kind);
          }
        }
        i = end;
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
        if (i + 1 < n && hasMask(lg.mask, src.charCodeAt(i + 1))) {
          const chain = m.chains[lg.chainIdx]!;
          let matched = false;
          for (let ci = 0; ci < chain.length; ci++) {
            if (execRule(src, i, lineStart, cm.rules[chain[ci]!]!, cm, e)) {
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
              matched = true;
              break;
            }
          }
          if (matched) continue;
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
        const a = c < 256 ? m.action[c]! : m.action[0x80]!;
        if (a !== act) break;
        i++;
      }
      e.emit(start, i, (act - ACT_EMIT_SINGLE_BASE) as TokenKind);
      lineStart = false;
      continue;
    }

    let matched = false;
    if (act < ACT_CHAIN_BASE) {
      if (execRule(src, i, lineStart, cm.rules[act - ACT_DIRECT_BASE]!, cm, e)) {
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
        matched = true;
      }
    } else {
      const chain = m.chains[act - ACT_CHAIN_BASE]!;
      for (let ci = 0; ci < chain.length; ci++) {
        if (execRule(src, i, lineStart, cm.rules[chain[ci]!]!, cm, e)) {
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
          matched = true;
          break;
        }
      }
    }
    if (matched) continue;

    if (m.defaultTr.op === TR_POP_RECONSUME || m.defaultTr.op === TR_SET_RECONSUME) {
      if (m.defaultTr.op === TR_SET_RECONSUME) {
        mode = m.defaultTr.mode;
      } else if (sp > 0) {
        sp--;
        mode = stack[stackBase + sp]!;
      } else {
        mode = m.defaultTr.mode;
      }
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

    if (m.defaultKind !== TokenKind.Plain) e.emit(i, i + 1, m.defaultKind);
    i++;
    lineStart = false;
    if (m.defaultTr.op !== TR_STAY) {
      const p = applyTransPacked(mode, stack, stackBase, sp, m.defaultTr);
      mode = p & 0xff;
      sp = p >>> 8;
      m = modes[mode]!;
    }
  }
  if (usePool) scanDepth--;
}
