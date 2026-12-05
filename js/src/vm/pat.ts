import { isDigit, scanEscape, scanNumber } from "../cursor.js";
import { buildEmbedFrame, type CloseCond, type Emitter } from "../engine.js";
import { TokenKind } from "../token.js";
import { applyTransSlice, scanVMMode } from "./scan.js";
import {
  type CompiledVM,
  type VMTrans,
  hasMask,
  isWordSpace,
  matchPrefixFold,
  PAT_OP_ANY_UTF8,
  PAT_OP_ASSERT,
  PAT_OP_BALANCED,
  PAT_OP_CHOICE,
  PAT_OP_CLASS,
  PAT_OP_COMMIT,
  PAT_OP_EMBED,
  PAT_OP_EMIT,
  PAT_OP_EMIT_TABLE,
  PAT_OP_JUMP,
  PAT_OP_LIT,
  PAT_OP_LIT_FOLD,
  PAT_OP_LOOK,
  PAT_OP_MARK,
  PAT_OP_RET,
  PAT_OP_SCAN_DELIM_CLOSE,
  PAT_OP_SCAN_ESCAPE,
  PAT_OP_SCAN_FENCE_CLOSE,
  PAT_OP_SCAN_INDENT_BLOCK,
  PAT_OP_SCAN_LINE_CLOSE,
  PAT_OP_SET_LIMIT,
  PAT_OP_SPAN,
  PAT_OP_STD_NUM,
  PAT_OP_UNTIL,
  skipCodePoint,
} from "./format.js";

export function findUntil(
  src: string,
  cur: number,
  limit: number,
  closeStr: string,
  closeLower: string,
  fold: boolean,
  afterMask: Uint8Array | undefined,
): number {
  const clen = closeStr.length;
  if (clen === 0 || limit - cur < clen) return -1;
  if (!fold && afterMask === undefined) {
    const idx = src.indexOf(closeStr, cur);
    return idx >= 0 && idx + clen <= limit ? idx : -1;
  }
  const end = limit - clen;
  const c0 = closeStr.charCodeAt(0);
  const foldFirst = fold && ((c0 >= 65 && c0 <= 90) || (c0 >= 97 && c0 <= 122));
  if (!foldFirst) {
    const firstCh = closeStr[0]!;
    let i = cur;
    while (i <= end) {
      const idx = src.indexOf(firstCh, i);
      if (idx < 0 || idx > end) return -1;
      i = idx;
      const ok = fold ? matchPrefixFold(src, i, closeLower) : src.startsWith(closeStr, i);
      if (
        ok &&
        (afterMask === undefined ||
          i + clen >= limit ||
          hasMask(afterMask, src.charCodeAt(i + clen)))
      ) {
        return i;
      }
      i++;
    }
    return -1;
  }
  const c0lo = c0 | 32;
  for (let i = cur; i <= end; i++) {
    if ((src.charCodeAt(i) | 32) !== c0lo) continue;
    if (!matchPrefixFold(src, i, closeLower)) continue;
    if (
      afterMask === undefined ||
      i + clen >= limit ||
      hasMask(afterMask, src.charCodeAt(i + clen))
    ) {
      return i;
    }
  }
  return -1;
}

function trimRightHSpace(src: string, a: number, b: number): number {
  while (b > a) {
    const c = src.charCodeAt(b - 1);
    if (c !== 32 && c !== 9 && c !== 13) break;
    b--;
  }
  return b;
}

const PAT_SLOTS = 16;
const PAT_MAX_DEPTH = 32;
const PAT_POOL = PAT_SLOTS * PAT_MAX_DEPTH;

const poolMarks = new Int32Array(PAT_POOL);
const poolActA = new Int32Array(PAT_POOL);
const poolActB = new Int32Array(PAT_POOL);
const poolActKind = new Uint8Array(PAT_POOL);
const poolActMode = new Uint8Array(PAT_POOL);
const poolActArg1 = new Uint8Array(PAT_POOL);
const poolActArg2 = new Uint8Array(PAT_POOL);
const poolActFlags = new Uint8Array(PAT_POOL);
const poolBtCur = new Int32Array(PAT_POOL);
const poolBtLim = new Int32Array(PAT_POOL);
const poolBtPC = new Uint16Array(PAT_POOL);
const poolBtNA = new Uint8Array(PAT_POOL);
let patDepth = 0;

export function execPatMatchEnd(src: string, pos: number, cm: CompiledVM, off: number): number {
  return runPat(src, pos, src.length, off, cm, undefined);
}

type PendingClose =
  | { readonly tag: 1; readonly bodyEnd: number; readonly strIdx: number; readonly flags: number; readonly afterMaskIdx: number }
  | { readonly tag: 2; readonly bodyEnd: number; readonly closeEnd: number; readonly ch: number; readonly minLen: number; readonly maxLead: number }
  | { readonly tag: 3; readonly bodyEnd: number; readonly closeEnd: number; readonly flags: number; readonly delimStart: number; readonly delimEnd: number };

function matchPendingClose(
  pc: PendingClose,
  actIdx: number,
  nActs: number,
  base: number,
  actA: Int32Array,
  actB: Int32Array,
  actKind: Uint8Array,
  actFlags: Uint8Array,
  b: number,
  cur: number,
  src: string,
): CloseCond | undefined {
  if (pc.tag === 1) {
    if ((pc.flags & 4) === 0 && b === pc.bodyEnd && actIdx + 1 === nActs && cur === pc.bodyEnd) {
      return { tag: 1, strIdx: pc.strIdx, flags: pc.flags, afterMaskIdx: pc.afterMaskIdx };
    }
    return undefined;
  }
  if (b !== pc.bodyEnd || actIdx + 2 !== nActs) return undefined;
  const nIdx = base + actIdx + 1;
  if ((actFlags[nIdx]! & 2) !== 0 || actA[nIdx] !== pc.bodyEnd || actB[nIdx] !== pc.closeEnd) {
    return undefined;
  }
  if (pc.tag === 2) {
    if (cur === pc.closeEnd || (cur === pc.closeEnd + 1 && src.charCodeAt(pc.closeEnd) === 10)) {
      return { tag: 2, ch: pc.ch, minLen: pc.minLen, maxLead: pc.maxLead, closeKind: actKind[nIdx]! as TokenKind };
    }
    return undefined;
  }
  if (cur !== pc.closeEnd) return undefined;
  const dLen = pc.delimEnd - pc.delimStart;
  if (dLen <= 0 || dLen > 64) return undefined;
  return {
    tag: 3,
    delim: src.slice(pc.delimStart, pc.delimEnd),
    flags: pc.flags,
    closeKind: actKind[nIdx]! as TokenKind,
  };
}

export function runPat(
  src: string,
  startPos: number,
  limit: number,
  startOff: number,
  cm: CompiledVM,
  e: Emitter | undefined,
  outerMode = -1,
  outerStack?: Uint8Array,
  outerStackBase = 0,
  outerSp = 0,
  outerTrans?: VMTrans,
): number {
  const code = cm.patCode;
  let pc = startOff;
  let cur = startPos;
  const usePool = patDepth < PAT_MAX_DEPTH;
  const base = usePool ? patDepth * PAT_SLOTS : 0;
  if (usePool) patDepth++;
  try {
  const marks = usePool ? poolMarks : new Int32Array(PAT_SLOTS);
  const actA = e !== undefined ? (usePool ? poolActA : new Int32Array(PAT_SLOTS)) : undefined;
  const actB = e !== undefined ? (usePool ? poolActB : new Int32Array(PAT_SLOTS)) : undefined;
  const actKind = e !== undefined ? (usePool ? poolActKind : new Uint8Array(PAT_SLOTS)) : undefined;
  const actMode = e !== undefined ? (usePool ? poolActMode : new Uint8Array(PAT_SLOTS)) : undefined;
  const actArg1 = e !== undefined ? (usePool ? poolActArg1 : new Uint8Array(PAT_SLOTS)) : undefined;
  const actArg2 = e !== undefined ? (usePool ? poolActArg2 : new Uint8Array(PAT_SLOTS)) : undefined;
  const actFlags = e !== undefined ? (usePool ? poolActFlags : new Uint8Array(PAT_SLOTS)) : undefined;
  let nActs = 0;

  const btCur = usePool ? poolBtCur : new Int32Array(PAT_SLOTS);
  const btLim = usePool ? poolBtLim : new Int32Array(PAT_SLOTS);
  const btPC = usePool ? poolBtPC : new Uint16Array(PAT_SLOTS);
  const btNA = usePool ? poolBtNA : new Uint8Array(PAT_SLOTS);
  let sp = 0;
  let pending: PendingClose | undefined = undefined;

  while (true) {
    const op = code[pc++]!;
    let failed = false;

    switch (op) {
      case PAT_OP_RET:
        if (e !== undefined && actA !== undefined) {
          for (let i = 1; i < nActs; i++) {
            const bi = base + i;
            const a = actA[bi]!;
            if (actA[bi - 1]! <= a) continue;
            const b = actB![bi]!;
            const k = actKind![bi]!;
            const mo = actMode![bi]!;
            const a1 = actArg1![bi]!;
            const a2 = actArg2![bi]!;
            const fl = actFlags![bi]!;
            let j = i - 1;
            while (j >= 0 && actA[base + j]! > a) {
              const dst = base + j + 1;
              const srcIdx = base + j;
              actA[dst] = actA[srcIdx]!;
              actB![dst] = actB![srcIdx]!;
              actKind![dst] = actKind![srcIdx]!;
              actMode![dst] = actMode![srcIdx]!;
              actArg1![dst] = actArg1![srcIdx]!;
              actArg2![dst] = actArg2![srcIdx]!;
              actFlags![dst] = actFlags![srcIdx]!;
              j--;
            }
            const dst = base + j + 1;
            actA[dst] = a;
            actB![dst] = b;
            actKind![dst] = k;
            actMode![dst] = mo;
            actArg1![dst] = a1;
            actArg2![dst] = a2;
            actFlags![dst] = fl;
          }
          for (let i = 0; i < nActs; i++) {
            if (e.stopped()) break;
            const idx = base + i;
            const a = actA[idx]!;
            const b = actB![idx]!;
            if (b <= a) continue;
            const fl = actFlags![idx]!;
            if (fl & 2) {
              const mode = actMode![idx]!;
              let close: CloseCond | undefined = undefined;
              if (
                pending !== undefined &&
                e.checkpointsActive() &&
                outerMode >= 0 &&
                outerStack !== undefined &&
                outerTrans !== undefined
              ) {
                close = matchPendingClose(
                  pending,
                  i,
                  nActs,
                  base,
                  actA,
                  actB!,
                  actKind!,
                  actFlags!,
                  b,
                  cur,
                  src,
                );
              }
              const post =
                close !== undefined && outerStack !== undefined && outerTrans !== undefined
                  ? applyTransSlice(outerMode, outerStack, outerStackBase, outerSp, outerTrans)
                  : undefined;
              if (mode === 0) {
                const embIdx = actArg1![idx]!;
                const fb = actArg2![idx]! as TokenKind;
                const frame =
                  post !== undefined
                    ? buildEmbedFrame(post.mode, post.stack, close!, { tag: 1, embedIdx: embIdx, fallback: fb })
                    : undefined;
                e.embedOpt(src, a, b, cm.embeds[embIdx]!()?.scan, fb, false, frame);
              } else if (mode === 1 || mode === 2) {
                const lang =
                  mode === 1
                    ? cm.strings[actArg1![idx]!]!
                    : src.slice(marks[base + actArg1![idx]!]!, marks[base + actArg2![idx]!]!);
                if (lang.length === 0) {
                  e.emit(a, b, TokenKind.Plain);
                } else {
                  const frame =
                    post !== undefined
                      ? buildEmbedFrame(post.mode, post.stack, close!, { tag: 2, lang, fallback: TokenKind.Plain })
                      : undefined;
                  e.embedOpt(src, a, b, e.lookup(lang)?.scan, TokenKind.Plain, false, frame);
                }
              } else if (mode === 3) {
                const targetMode = actArg1![idx]!;
                const fb = actArg2![idx]! as TokenKind;
                const frame =
                  post !== undefined
                    ? buildEmbedFrame(post.mode, post.stack, close!, { tag: 3, startMode: targetMode, fallback: fb })
                    : undefined;
                e.embedOpt(src, a, b, (sub, child) => scanVMMode(sub, cm, targetMode, child), fb, false, frame);
              }
            } else {
              const k = actKind![idx]! as TokenKind;
              if (k !== TokenKind.Plain) e.emit(a, b, k);
            }
          }
        }
        return cur;

      case PAT_OP_LIT: {
        const s = cm.strings[code[pc++]!]!;
        const slen = s.length;
        if (
          limit - cur < slen ||
          (slen === 1 ? src.charCodeAt(cur) !== s.charCodeAt(0) : !src.startsWith(s, cur))
        ) {
          failed = true;
        } else {
          cur += slen;
        }
        break;
      }

      case PAT_OP_LIT_FOLD: {
        const sIdx = code[pc++]!;
        const s = cm.strings[sIdx]!;
        if (limit - cur < s.length || !matchPrefixFold(src, cur, cm.stringsLower[sIdx]!)) {
          failed = true;
        } else {
          cur += s.length;
        }
        break;
      }

      case PAT_OP_CLASS: {
        const m = cm.masks[code[pc++]!]!;
        if (cur >= limit) {
          failed = true;
        } else {
          const c = src.charCodeAt(cur);
          if (!hasMask(m, c)) {
            failed = true;
          } else {
            cur = c >= 0x80 ? Math.min(skipCodePoint(src, cur), limit) : cur + 1;
          }
        }
        break;
      }

      case PAT_OP_SPAN: {
        const m = cm.masks[code[pc++]!]!;
        const minLen = code[pc++]!;
        const maxLen = code[pc++]!;
        if (maxLen === 0 && minLen <= 1) {
          const start = cur;
          while (cur < limit && hasMask(m, src.charCodeAt(cur))) cur++;
          if (cur - start < minLen) failed = true;
        } else {
          let count = 0;
          while (cur < limit && (maxLen === 0 || count < maxLen)) {
            const c = src.charCodeAt(cur);
            if (!hasMask(m, c)) break;
            cur = c >= 0x80 ? Math.min(skipCodePoint(src, cur), limit) : cur + 1;
            count++;
          }
          if (count < minLen) failed = true;
        }
        break;
      }

      case PAT_OP_ANY_UTF8:
        if (cur >= limit) {
          failed = true;
        } else {
          cur = skipCodePoint(src, cur);
          if (cur > limit) cur = limit;
        }
        break;

      case PAT_OP_ASSERT: {
        const kind = code[pc++]!;
        let ok = false;
        if (kind === 0) ok = cur >= limit;
        else if (kind === 1) {
          ok =
            cur >= limit ||
            src.charCodeAt(cur) === 10 ||
            (src.charCodeAt(cur) === 13 && cur + 1 < limit && src.charCodeAt(cur + 1) === 10);
        } else if (kind === 2) ok = cur === 0 && (e === undefined || !e.isResumed());
        else if (kind === 3) ok = cur >= limit || isWordSpace(src.charCodeAt(cur));
        if (!ok) failed = true;
        break;
      }

      case PAT_OP_CHOICE: {
        const failOff = code[pc++]! | (code[pc++]! << 8);
        if (code[pc] === PAT_OP_LIT) {
          const s = cm.strings[code[pc + 1]!]!;
          if (limit - cur < s.length || (s.length > 0 && src.charCodeAt(cur) !== s.charCodeAt(0))) {
            pc = failOff;
            break;
          }
        }
        if (sp < PAT_SLOTS) {
          const idx = base + sp;
          btCur[idx] = cur;
          btLim[idx] = limit;
          btPC[idx] = failOff;
          btNA[idx] = nActs;
          sp++;
        }
        break;
      }

      case PAT_OP_COMMIT: {
        const jumpOff = code[pc++]! | (code[pc++]! << 8);
        if (sp > 0) sp--;
        pc = jumpOff;
        break;
      }

      case PAT_OP_JUMP:
        pc = code[pc++]! | (code[pc++]! << 8);
        break;

      case PAT_OP_LOOK: {
        const neg = code[pc++]! !== 0;
        const subOff = code[pc++]! | (code[pc++]! << 8);
        const subOp = code[subOff]!;
        let matched: boolean;
        if (subOp === PAT_OP_CLASS && code[subOff + 2] === PAT_OP_RET) {
          matched = cur < limit && hasMask(cm.masks[code[subOff + 1]!]!, src.charCodeAt(cur));
        } else if (subOp === PAT_OP_LIT && code[subOff + 2] === PAT_OP_RET) {
          const s = cm.strings[code[subOff + 1]!]!;
          matched = limit - cur >= s.length && src.startsWith(s, cur);
        } else {
          matched = runPat(src, cur, limit, subOff, cm, undefined) >= 0;
        }
        if (matched === neg) failed = true;
        break;
      }

      case PAT_OP_MARK:
        marks[base + code[pc++]!] = cur;
        break;

      case PAT_OP_EMIT: {
        const a = marks[base + code[pc++]!]!;
        let b = marks[base + code[pc++]!]!;
        const kind = code[pc++]!;
        const flags = code[pc++]!;
        if (flags & 1) {
          b = trimRightHSpace(src, a, b);
          if (b <= a) failed = true;
        }
        if (!failed && actA !== undefined && nActs < PAT_SLOTS) {
          const idx = base + nActs;
          actA[idx] = a;
          actB![idx] = b;
          actKind![idx] = kind;
          actArg1![idx] = 0;
          actFlags![idx] = 0;
          nActs++;
        }
        break;
      }

      case PAT_OP_EMIT_TABLE: {
        const a = marks[base + code[pc++]!]!;
        let b = marks[base + code[pc++]!]!;
        const la = marks[base + code[pc++]!]!;
        let lb = marks[base + code[pc++]!]!;
        const tIdx = code[pc++]!;
        const fb = code[pc++]!;
        const flags = code[pc++]!;
        if (flags & 1) {
          b = trimRightHSpace(src, a, b);
          lb = trimRightHSpace(src, la, lb);
          if (b <= a) failed = true;
        }
        if (!failed) {
          let k = cm.tables[tIdx]!.lookupSpan(src, la, lb);
          if (k === TokenKind.Plain) {
            if (flags & 2) failed = true;
            else k = fb as TokenKind;
          }
          if (!failed && actA !== undefined && nActs < PAT_SLOTS) {
            const idx = base + nActs;
            actA[idx] = a;
            actB![idx] = b;
            actKind![idx] = k;
            actFlags![idx] = 0;
            nActs++;
          }
        }
        break;
      }

      case PAT_OP_EMBED: {
        const a = marks[base + code[pc++]!]!;
        const b = marks[base + code[pc++]!]!;
        const mode = code[pc++]!;
        const arg1 = code[pc++]!;
        const arg2 = code[pc++]!;
        if (actA !== undefined && nActs < PAT_SLOTS) {
          const idx = base + nActs;
          actA[idx] = a;
          actB![idx] = b;
          actMode![idx] = mode;
          actArg1![idx] = arg1;
          actArg2![idx] = arg2;
          actFlags![idx] = 2;
          nActs++;
        }
        break;
      }

      case PAT_OP_BALANCED: {
        const openB = code[pc++]!;
        const closeB = code[pc++]!;
        const flags = code[pc++]!;
        const requireClose = (flags & 1) !== 0;
        const stopMask = flags & 2 ? cm.masks[code[pc++]!]! : undefined;
        let skipGuard: Uint8Array | undefined;
        let skipOff = 0;
        if (flags & 4) {
          skipGuard = cm.masks[code[pc++]!]!;
          skipOff = code[pc++]! | (code[pc++]! << 8);
        }
        const innerSlot = code[pc++]!;
        const outerSlot = code[pc++]!;
        let depth = 1;
        let hitStop = false;
        while (cur < limit && depth > 0) {
          const ch = src.charCodeAt(cur);
          if (skipGuard !== undefined && hasMask(skipGuard, ch)) {
            const next = runPat(src, cur, limit, skipOff, cm, undefined);
            if (next > cur) {
              cur = next;
              continue;
            }
          }
          if (stopMask !== undefined && hasMask(stopMask, ch)) {
            hitStop = true;
            break;
          }
          if (ch === openB) depth++;
          else if (ch === closeB) depth--;
          cur++;
        }
        if (depth === 0) {
          marks[base + innerSlot] = cur - 1;
          marks[base + outerSlot] = cur;
        } else if (requireClose || hitStop) {
          failed = true;
        } else {
          marks[base + innerSlot] = cur;
          marks[base + outerSlot] = cur;
        }
        break;
      }

      case PAT_OP_UNTIL: {
        const closeIdx = code[pc++]!;
        const closeStr = cm.strings[closeIdx]!;
        const closeLower = cm.stringsLower[closeIdx]!;
        const flags = code[pc++]!;
        let afterMaskIdx = 0xff;
        let afterMask: Uint8Array | undefined = undefined;
        if (flags & 2) {
          afterMaskIdx = code[pc++]!;
          afterMask = cm.masks[afterMaskIdx]!;
        }
        const endSlot = code[pc++]!;
        let idx = findUntil(src, cur, limit, closeStr, closeLower, (flags & 1) !== 0, afterMask);
        if (idx >= 0) {
          if (flags & 4) idx += closeStr.length;
          marks[base + endSlot] = idx;
          cur = idx;
        } else {
          marks[base + endSlot] = limit;
          cur = limit;
        }
        if ((flags & 4) === 0 && e !== undefined && e.checkpointsActive()) {
          pending = { tag: 1, bodyEnd: cur, strIdx: closeIdx, flags, afterMaskIdx };
        }
        break;
      }

      case PAT_OP_SCAN_FENCE_CLOSE: {
        const capStart = marks[base + code[pc++]!]!;
        const capEnd = marks[base + code[pc++]!]!;
        const maxLead = code[pc++]!;
        const bodyEndSlot = code[pc++]!;
        const closeEndSlot = code[pc++]!;
        const [bodyEnd, closeEnd] = scanFenceClose(
          src,
          cur,
          limit,
          src.charCodeAt(capStart),
          capEnd - capStart,
          maxLead,
        );
        marks[base + bodyEndSlot] = bodyEnd;
        marks[base + closeEndSlot] = closeEnd;
        cur = closeEnd;
        if (e !== undefined && e.checkpointsActive() && capEnd > capStart) {
          pending = { tag: 2, bodyEnd, closeEnd, ch: src.charCodeAt(capStart), minLen: capEnd - capStart, maxLead };
        }
        break;
      }

      case PAT_OP_SCAN_DELIM_CLOSE: {
        const capStart = marks[base + code[pc++]!]!;
        const capEnd = marks[base + code[pc++]!]!;
        const preIdx = code[pc++]!;
        const postB = code[pc++]!;
        const flags = code[pc++]!;
        const bodyEndSlot = code[pc++]!;
        const closeEndSlot = code[pc++]!;
        cur = scanDelimClose(
          src,
          cur,
          limit,
          capStart,
          capEnd,
          preIdx,
          postB,
          flags,
          cm,
          marks,
          base,
          bodyEndSlot,
          closeEndSlot,
        );
        break;
      }

      case PAT_OP_SCAN_LINE_CLOSE: {
        const capStart = marks[base + code[pc++]!]!;
        const capEnd = marks[base + code[pc++]!]!;
        const flags = code[pc++]!;
        const bodyEndSlot = code[pc++]!;
        const closeEndSlot = code[pc++]!;
        const [bodyEnd, closeEnd] = scanLineClose(
          src,
          cur,
          limit,
          src.slice(capStart, capEnd),
          flags,
        );
        marks[base + bodyEndSlot] = bodyEnd;
        marks[base + closeEndSlot] = closeEnd;
        cur = closeEnd;
        if (e !== undefined && e.checkpointsActive() && capEnd > capStart) {
          pending = { tag: 3, bodyEnd, closeEnd, flags, delimStart: capStart, delimEnd: capEnd };
        }
        break;
      }

      case PAT_OP_SCAN_INDENT_BLOCK: {
        const blockStart = marks[base + code[pc++]!]!;
        const idA = code[pc++]!;
        const idB = code[pc++]!;
        const prefixB = code[pc++]!;
        const startSlot = code[pc++]!;
        const endSlot = code[pc++]!;
        cur = scanIndentBlock(
          src,
          cur,
          limit,
          blockStart,
          idA,
          idB,
          prefixB,
          marks,
          base,
          startSlot,
          endSlot,
        );
        break;
      }

      case PAT_OP_SET_LIMIT: {
        const maxCp = code[pc++]! | (code[pc++]! << 8);
        if (limit - cur > maxCp) {
          let p = cur;
          let rem = maxCp;
          while (p < limit && rem > 0) {
            const c = src.charCodeAt(p);
            p = c >= 0x80 ? Math.min(skipCodePoint(src, p), limit) : p + 1;
            rem--;
          }
          limit = p;
        }
        break;
      }

      case PAT_OP_STD_NUM: {
        if (
          cur >= limit ||
          (!isDigit(src.charCodeAt(cur)) &&
            (src.charCodeAt(cur) !== 46 || cur + 1 >= limit || !isDigit(src.charCodeAt(cur + 1))))
        ) {
          failed = true;
        } else {
          const end = scanNumber(src, cur);
          cur = end > limit ? limit : end;
        }
        break;
      }

      case PAT_OP_SCAN_ESCAPE: {
        const escFlags = code[pc++]!;
        if (cur >= limit) {
          failed = true;
        } else {
          const end = scanEscape(src, cur, escFlags);
          cur = end > limit ? limit : end;
        }
        break;
      }

      default:
        return -1;
    }

    if (failed) {
      if (sp === 0) {
        return -1;
      }
      sp--;
      const idx = base + sp;
      cur = btCur[idx]!;
      limit = btLim[idx]!;
      pc = btPC[idx]!;
      nActs = btNA[idx]!;
      pending = undefined;
    }
  }
  } finally {
    if (usePool) patDepth--;
  }
}

function findNL(src: string, pos: number, limit: number): number {
  const nl = src.indexOf("\n", pos);
  return nl >= 0 && nl < limit ? nl : limit;
}

export function scanFenceClose(
  src: string,
  cur: number,
  limit: number,
  capCh: number,
  capLen: number,
  maxLead: number,
): [number, number] {
  let pos = cur;
  let bodyEnd = limit;
  let closeEnd = limit;
  while (pos < limit) {
    const le = findNL(src, pos, limit);
    let j = pos;
    while (j < le && j < pos + maxLead && src.charCodeAt(j) === 32) j++;
    let cnt = 0;
    while (j + cnt < le && src.charCodeAt(j + cnt) === capCh) cnt++;
    if (cnt >= capLen) {
      let rest = j + cnt;
      while (rest < le) {
        const rc = src.charCodeAt(rest);
        if (rc !== 32 && rc !== 9 && rc !== 13) break;
        rest++;
      }
      if (rest === le) {
        bodyEnd = pos;
        closeEnd = le;
        break;
      }
    }
    if (le === limit) break;
    pos = le + 1;
  }
  return [bodyEnd, closeEnd];
}

function scanDelimClose(
  src: string,
  cur: number,
  limit: number,
  capStart: number,
  capEnd: number,
  preIdx: number,
  postB: number,
  flags: number,
  cm: CompiledVM,
  marks: Int32Array,
  base: number,
  bodyEndSlot: number,
  closeEndSlot: number,
): number {
  const capStr = src.slice(capStart, capEnd);
  const capLen = capEnd - capStart;
  if (flags & 1) {
    const le = findNL(src, cur, limit);
    const idx = src.indexOf(capStr, cur);
    if (idx >= 0 && idx + capLen <= le) {
      const end = idx + capLen;
      marks[base + bodyEndSlot] = end;
      marks[base + closeEndSlot] = end;
      return end;
    }
    if (cur < le) {
      marks[base + bodyEndSlot] = le;
      marks[base + closeEndSlot] = le;
      return le;
    }
    marks[base + bodyEndSlot] = capStart;
    marks[base + closeEndSlot] = cur;
    return cur;
  }
  const preStr = cm.strings[preIdx]!;
  const preLen = preStr.length;
  const needPost = postB !== 0 ? 1 : 0;
  let bodyEnd = limit;
  let closeEnd = limit;
  let pos = cur;
  while (pos < limit) {
    const rel = src.indexOf(preStr, pos);
    if (rel < 0 || rel + preLen > limit) break;
    const qPos = rel + preLen;
    if (
      qPos + capLen + needPost <= limit &&
      src.startsWith(capStr, qPos) &&
      (needPost === 0 || src.charCodeAt(qPos + capLen) === postB)
    ) {
      bodyEnd = rel;
      closeEnd = qPos + capLen + needPost;
      break;
    }
    pos = rel + 1;
  }
  marks[base + bodyEndSlot] = bodyEnd;
  marks[base + closeEndSlot] = closeEnd;
  return closeEnd;
}

export function scanLineClose(
  src: string,
  cur: number,
  limit: number,
  capStr: string,
  flags: number,
): [number, number] {
  const capLen = capStr.length;
  const stripSpace = (flags & 1) !== 0;
  const stripTab = (flags & 2) !== 0;
  const allowTrail = (flags & 4) !== 0;
  let bodyEnd = limit;
  let closeEnd = limit;
  let pos = cur;
  while (pos < limit) {
    const le = findNL(src, pos, limit);
    let j = pos;
    if (stripSpace || stripTab) {
      while (j < le) {
        const ch = src.charCodeAt(j);
        if ((stripSpace && ch === 32) || (stripTab && ch === 9)) j++;
        else break;
      }
    }
    let contentEnd = le;
    if (contentEnd > j && src.charCodeAt(contentEnd - 1) === 13) contentEnd--;
    if (allowTrail) {
      if (contentEnd - j >= capLen && src.startsWith(capStr, j)) {
        const after = j + capLen;
        const b = after < contentEnd ? src.charCodeAt(after) : 0;
        const isWord =
          (b >= 97 && b <= 122) ||
          (b >= 65 && b <= 90) ||
          (b >= 48 && b <= 57) ||
          b === 95 ||
          b >= 128;
        if (after === contentEnd || !isWord) {
          bodyEnd = pos;
          closeEnd = after === contentEnd ? le : after;
          break;
        }
      }
    } else if (contentEnd - j === capLen && src.startsWith(capStr, j)) {
      bodyEnd = pos;
      closeEnd = le;
      break;
    }
    if (le === limit) break;
    pos = le + 1;
  }
  return [bodyEnd, closeEnd];
}

function scanIndentBlock(
  src: string,
  cur: number,
  limit: number,
  blockStart: number,
  idA: number,
  idB: number,
  prefixB: number,
  marks: Int32Array,
  base: number,
  startSlot: number,
  endSlot: number,
): number {
  let hdrEnd = cur;
  if (hdrEnd > 0 && src.charCodeAt(hdrEnd - 1) === 10) hdrEnd--;
  let hdrStart = hdrEnd;
  while (hdrStart > 0 && src.charCodeAt(hdrStart - 1) !== 10) hdrStart--;
  const allowTab = prefixB === 0;
  let parentIndent = 0;
  while (hdrStart + parentIndent < hdrEnd) {
    const ch = src.charCodeAt(hdrStart + parentIndent);
    if (ch !== 32 && !(allowTab && ch === 9)) break;
    parentIndent++;
  }
  if (prefixB !== 0) {
    while (
      hdrStart + parentIndent + 1 < blockStart &&
      src.charCodeAt(hdrStart + parentIndent) === prefixB &&
      src.charCodeAt(hdrStart + parentIndent + 1) === 32
    ) {
      let q = hdrStart + parentIndent + 1;
      while (q < blockStart && src.charCodeAt(q) === 32) q++;
      if (q < blockStart) {
        parentIndent = q - hdrStart;
      } else {
        break;
      }
    }
  }
  let minIndent = -1;
  if (idA !== 0xff) {
    const capStart = marks[base + idA]!;
    const capEnd = marks[base + idB]!;
    if (capEnd === capStart + 1) {
      const d = src.charCodeAt(capStart);
      if (d >= 49 && d <= 57) minIndent = parentIndent + (d - 48);
    }
  }
  if (minIndent < 0 && allowTab) minIndent = parentIndent + 1;
  let firstStart = -1;
  let lastContentEnd = cur;
  let pos = cur;
  while (pos < limit) {
    const le = findNL(src, pos, limit);
    let indent = 0;
    while (pos + indent < le) {
      const ch = src.charCodeAt(pos + indent);
      if (ch !== 32 && !(allowTab && ch === 9)) break;
      indent++;
    }
    let k = pos + indent;
    while (k < le) {
      const ch = src.charCodeAt(k);
      if (ch !== 32 && ch !== 9 && ch !== 13) break;
      k++;
    }
    if (k === le) {
      if (le === limit) break;
      pos = le + 1;
      continue;
    }
    if (minIndent < 0) {
      if (indent <= parentIndent) break;
      minIndent = indent;
    } else if (indent < minIndent) {
      break;
    }
    let contentEnd = le;
    if (contentEnd > pos && src.charCodeAt(contentEnd - 1) === 13) contentEnd--;
    if (firstStart < 0) firstStart = pos + indent;
    lastContentEnd = contentEnd;
    if (le === limit) break;
    pos = le + 1;
  }
  if (firstStart < 0) {
    marks[base + startSlot] = cur;
    marks[base + endSlot] = cur;
    return cur;
  }
  marks[base + startSlot] = firstStart;
  marks[base + endSlot] = lastContentEnd;
  return lastContentEnd;
}
