import { isDigit, scanEscape, scanNumber } from "../cursor.js";
import {
  buildEmbedFrame,
  type CloseCond,
  type EmbedFrame,
  type EmbedTarget,
  type Emitter,
} from "../engine.js";
import { TokenKind } from "../token.js";
import * as F from "./format.js";
import { applyTransSlice, scanVMMode } from "./scan.js";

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
      const ok = fold ? F.matchPrefixFold(src, i, closeLower) : src.startsWith(closeStr, i);
      if (ok && (afterMask === undefined || i + clen >= limit || F.hasMask(afterMask, src.charCodeAt(i + clen)))) {
        return i;
      }
      i++;
    }
    return -1;
  }
  const c0lo = c0 | 32;
  for (let i = cur; i <= end; i++) {
    if ((src.charCodeAt(i) | 32) !== c0lo || !F.matchPrefixFold(src, i, closeLower)) continue;
    if (afterMask === undefined || i + clen >= limit || F.hasMask(afterMask, src.charCodeAt(i + clen))) {
      return i;
    }
  }
  return -1;
}

/** Shared embed dispatcher used by both PAT_OP_RET and resumeEmbedded. */
export function dispatchEmbed(
  src: string,
  a: number,
  b: number,
  target: EmbedTarget,
  cm: F.CompiledVM,
  e: Emitter,
  resumed: boolean,
  frame: EmbedFrame | undefined,
): void {
  if (target.tag === 1) {
    const loader = cm.embeds[target.embedIdx];
    e.embedOpt(src, a, b, loader !== undefined ? loader()?.scan : undefined, target.fallback, resumed, frame);
  } else if (target.tag === 2) {
    if (target.lang.length === 0) {
      e.emitVM(a, b, target.fallback);
      return;
    }
    const g = e.lookup(target.lang);
    e.embedOpt(src, a, b, g?.scan, target.fallback, resumed, g !== undefined ? frame : undefined);
  } else {
    const targetMode = target.startMode;
    e.embedOpt(src, a, b, (sub, child) => scanVMMode(sub, cm, targetMode, child), target.fallback, resumed, frame);
  }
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

interface PatFrame {
  readonly marks: Int32Array;
  readonly actA: Int32Array;
  readonly actB: Int32Array;
  readonly actKind: Uint8Array;
  readonly actMode: Uint8Array;
  readonly actArg1: Uint8Array;
  readonly actArg2: Uint8Array;
  readonly actFlags: Uint8Array;
  readonly btCur: Int32Array;
  readonly btLim: Int32Array;
  readonly btPC: Uint16Array;
  readonly btNA: Uint8Array;
}

function makePatFrame(): PatFrame {
  return {
    marks: new Int32Array(PAT_SLOTS),
    actA: new Int32Array(PAT_SLOTS),
    actB: new Int32Array(PAT_SLOTS),
    actKind: new Uint8Array(PAT_SLOTS),
    actMode: new Uint8Array(PAT_SLOTS),
    actArg1: new Uint8Array(PAT_SLOTS),
    actArg2: new Uint8Array(PAT_SLOTS),
    actFlags: new Uint8Array(PAT_SLOTS),
    btCur: new Int32Array(PAT_SLOTS),
    btLim: new Int32Array(PAT_SLOTS),
    btPC: new Uint16Array(PAT_SLOTS),
    btNA: new Uint8Array(PAT_SLOTS),
  };
}

const patPool: PatFrame[] = [];
let patDepth = 0;

export function execPatMatchEnd(src: string, pos: number, cm: F.CompiledVM, off: number): number {
  return runPat(src, pos, src.length, off, cm, undefined);
}

function flushPatActs(
  src: string,
  nActs: number,
  f: PatFrame,
  lastClose: CloseCond | undefined,
  cm: F.CompiledVM,
  e: Emitter,
  outerMode: number,
  outerStack: Uint8Array | undefined,
  outerStackBase: number,
  outerSp: number,
  outerTrans: F.VMTrans | undefined,
): void {
  const { marks, actA, actB, actKind, actMode, actArg1, actArg2, actFlags } = f;
  for (let i = 1; i < nActs; i++) {
    const a = actA[i]!;
    if (actA[i - 1]! <= a) continue;
    const b = actB[i]!;
    const k = actKind[i]!;
    const mo = actMode[i]!;
    const a1 = actArg1[i]!;
    const a2 = actArg2[i]!;
    const fl = actFlags[i]!;
    let j = i - 1;
    while (j >= 0 && actA[j]! > a) {
      actA[j + 1] = actA[j]!;
      actB[j + 1] = actB[j]!;
      actKind[j + 1] = actKind[j]!;
      actMode[j + 1] = actMode[j]!;
      actArg1[j + 1] = actArg1[j]!;
      actArg2[j + 1] = actArg2[j]!;
      actFlags[j + 1] = actFlags[j]!;
      j--;
    }
    actA[j + 1] = a;
    actB[j + 1] = b;
    actKind[j + 1] = k;
    actMode[j + 1] = mo;
    actArg1[j + 1] = a1;
    actArg2[j + 1] = a2;
    actFlags[j + 1] = fl;
  }

  for (let i = 0; i < nActs; i++) {
    if (e.stopped()) break;
    const a = actA[i]!;
    const b = actB[i]!;
    if (b <= a) continue;
    if (actFlags[i]! & 2) {
      const modeFlags = actMode[i]!;
      const mode = modeFlags & F.PEMB_MODE_MASK;
      const arg1 = actArg1[i]!;
      const arg2 = actArg2[i]!;
      const target: EmbedTarget =
        mode === 0
          ? { tag: 1, embedIdx: arg1, fallback: arg2 as TokenKind }
          : mode === 1
            ? { tag: 2, lang: cm.strings[arg1]!, fallback: TokenKind.Plain }
            : mode === 2
              ? { tag: 2, lang: src.slice(marks[arg1]!, marks[arg2]!), fallback: TokenKind.Plain }
              : { tag: 3, startMode: arg1, fallback: arg2 as TokenKind };
      let frame: EmbedFrame | undefined;
      if (
        (modeFlags & F.PEMB_TRACKED) !== 0 &&
        lastClose !== undefined &&
        e.checkpointsActive() &&
        outerMode >= 0 &&
        outerStack !== undefined &&
        outerTrans !== undefined
      ) {
        const post = applyTransSlice(outerMode, outerStack, outerStackBase, outerSp, outerTrans);
        const close: CloseCond =
          lastClose.tag === 2
            ? { ...lastClose, closeKind: (modeFlags >>> F.PEMB_CLOSE_KIND_SHIFT) as TokenKind }
            : lastClose;
        frame = buildEmbedFrame(post.mode, post.stack, close, target);
      }
      dispatchEmbed(src, a, b, target, cm, e, false, frame);
    } else {
      const k = actKind[i]! as TokenKind;
      if (k !== TokenKind.Plain) e.emitVM(a, b, k);
    }
  }
}

export function runPat(
  src: string,
  startPos: number,
  limit: number,
  startOff: number,
  cm: F.CompiledVM,
  e: Emitter | undefined,
  outerMode = -1,
  outerStack?: Uint8Array,
  outerStackBase = 0,
  outerSp = 0,
  outerTrans?: F.VMTrans,
): number {
  const code = cm.patCode;
  let pc = startOff;
  let cur = startPos;
  const usePool = patDepth < PAT_MAX_DEPTH;
  let f: PatFrame;
  if (usePool) {
    f = patPool[patDepth] ?? (patPool[patDepth] = makePatFrame());
    patDepth++;
  } else {
    f = makePatFrame();
  }
  try {
    const { marks, actA, actB, actKind, actMode, actArg1, actArg2, actFlags, btCur, btLim, btPC, btNA } = f;
    let nActs = 0;
    let sp = 0;
    let lastClose: CloseCond | undefined;
    const trackCP = e !== undefined && e.checkpointsActive();

    while (true) {
      const op = code[pc++]!;
      let failed = false;

      switch (op) {
        case F.PAT_OP_RET:
          if (e !== undefined && nActs > 0) {
            flushPatActs(src, nActs, f, lastClose, cm, e, outerMode, outerStack, outerStackBase, outerSp, outerTrans);
          }
          return cur;

        case F.PAT_OP_BYTE: {
          const b = code[pc++]!;
          if (cur >= limit || src.charCodeAt(cur) !== b) failed = true;
          else cur++;
          break;
        }

        case F.PAT_OP_LIT: {
          const s = cm.strings[code[pc++]!]!;
          const slen = s.length;
          if (limit - cur < slen || (slen === 1 ? src.charCodeAt(cur) !== s.charCodeAt(0) : !src.startsWith(s, cur))) {
            failed = true;
          } else {
            cur += slen;
          }
          break;
        }

        case F.PAT_OP_LIT_FOLD: {
          const sIdx = code[pc++]!;
          const slen = cm.strings[sIdx]!.length;
          if (limit - cur < slen || !F.matchPrefixFold(src, cur, cm.stringsLower[sIdx]!)) failed = true;
          else cur += slen;
          break;
        }

        case F.PAT_OP_CLASS: {
          const m = cm.masks[code[pc++]!]!;
          if (cur >= limit) {
            failed = true;
          } else {
            const c = src.charCodeAt(cur);
            if (!F.hasMask(m, c)) failed = true;
            else cur = c >= 0x80 ? Math.min(F.skipCodePoint(src, cur), limit) : cur + 1;
          }
          break;
        }

        case F.PAT_OP_SPAN0:
        case F.PAT_OP_SPAN1: {
          const m = cm.masks[code[pc++]!]!;
          const start = cur;
          while (cur < limit && F.hasMask(m, src.charCodeAt(cur))) cur++;
          if (op === F.PAT_OP_SPAN1 && cur === start) failed = true;
          break;
        }

        case F.PAT_OP_SPAN_RANGE: {
          const m = cm.masks[code[pc++]!]!;
          const minLen = code[pc++]!;
          const maxLen = code[pc++]!;
          let count = 0;
          while (cur < limit && (maxLen === 0 || count < maxLen)) {
            const c = src.charCodeAt(cur);
            if (!F.hasMask(m, c)) break;
            cur = c >= 0x80 ? Math.min(F.skipCodePoint(src, cur), limit) : cur + 1;
            count++;
          }
          if (count < minLen) failed = true;
          break;
        }

        case F.PAT_OP_ANY_UTF8:
          if (cur >= limit) failed = true;
          else cur = Math.min(F.skipCodePoint(src, cur), limit);
          break;

        case F.PAT_OP_ASSERT: {
          const kind = code[pc++]!;
          const ok =
            kind === 0
              ? cur >= limit
              : kind === 1
                ? cur >= limit ||
                  src.charCodeAt(cur) === 10 ||
                  (src.charCodeAt(cur) === 13 && cur + 1 < limit && src.charCodeAt(cur + 1) === 10)
                : kind === 2
                  ? cur === 0 && (e === undefined || !e.isResumed())
                  : kind === 3 && (cur >= limit || F.isWordSpace(src.charCodeAt(cur)));
          if (!ok) failed = true;
          break;
        }

        case F.PAT_OP_CHOICE8:
        case F.PAT_OP_CHOICE16: {
          const rel =
            op === F.PAT_OP_CHOICE8
              ? (code[pc++]! << 24) >> 24
              : ((code[pc++]! | (code[pc++]! << 8)) << 16) >> 16;
          const failOff = pc + rel;
          const nextOp = code[pc];
          if (nextOp === F.PAT_OP_BYTE) {
            if (cur >= limit || src.charCodeAt(cur) !== code[pc + 1]!) {
              pc = failOff;
              break;
            }
          } else if (nextOp === F.PAT_OP_LIT) {
            const s = cm.strings[code[pc + 1]!]!;
            if (limit - cur < s.length || (s.length > 0 && src.charCodeAt(cur) !== s.charCodeAt(0))) {
              pc = failOff;
              break;
            }
          }
          if (sp < PAT_SLOTS) {
            btCur[sp] = cur;
            btLim[sp] = limit;
            btPC[sp] = failOff;
            btNA[sp] = nActs;
            sp++;
          }
          break;
        }

        case F.PAT_OP_COMMIT8:
        case F.PAT_OP_COMMIT16: {
          const rel =
            op === F.PAT_OP_COMMIT8
              ? (code[pc++]! << 24) >> 24
              : ((code[pc++]! | (code[pc++]! << 8)) << 16) >> 16;
          if (sp > 0) sp--;
          pc += rel;
          break;
        }

        case F.PAT_OP_LOOK: {
          const hdr = code[pc++]!;
          const neg = (hdr & 1) !== 0;
          const len = hdr & 2 ? code[pc++]! | (code[pc++]! << 8) : code[pc++]!;
          const subOff = pc;
          pc += len;
          const subOp = code[subOff]!;
          let matched: boolean;
          if (subOp === F.PAT_OP_BYTE && code[subOff + 2] === F.PAT_OP_RET) {
            matched = cur < limit && src.charCodeAt(cur) === code[subOff + 1]!;
          } else if (subOp === F.PAT_OP_CLASS && code[subOff + 2] === F.PAT_OP_RET) {
            matched = cur < limit && F.hasMask(cm.masks[code[subOff + 1]!]!, src.charCodeAt(cur));
          } else if (subOp === F.PAT_OP_LIT && code[subOff + 2] === F.PAT_OP_RET) {
            const s = cm.strings[code[subOff + 1]!]!;
            matched = limit - cur >= s.length && src.startsWith(s, cur);
          } else {
            matched = runPat(src, cur, limit, subOff, cm, undefined) >= 0;
          }
          if (matched === neg) failed = true;
          break;
        }

        case F.PAT_OP_MARK:
          marks[code[pc++]!] = cur;
          break;

        case F.PAT_OP_EMIT_CUR:
        case F.PAT_OP_EMIT_SPAN: {
          const a = marks[code[pc++]!]!;
          let b = op === F.PAT_OP_EMIT_CUR ? cur : marks[code[pc++]!]!;
          const kf = code[pc++]!;
          if (kf & 0x80) {
            b = trimRightHSpace(src, a, b);
            if (b <= a) failed = true;
          }
          if (!failed && e !== undefined && nActs < PAT_SLOTS) {
            actA[nActs] = a;
            actB[nActs] = b;
            actKind[nActs] = kf & 0x7f;
            actFlags[nActs] = 0;
            nActs++;
          }
          break;
        }

        case F.PAT_OP_EMIT_TABLE: {
          const a = marks[code[pc++]!]!;
          let b = marks[code[pc++]!]!;
          const la = marks[code[pc++]!]!;
          let lb = marks[code[pc++]!]!;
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
            if (!failed && e !== undefined && nActs < PAT_SLOTS) {
              actA[nActs] = a;
              actB[nActs] = b;
              actKind[nActs] = k;
              actFlags[nActs] = 0;
              nActs++;
            }
          }
          break;
        }

        case F.PAT_OP_EMBED: {
          const a = marks[code[pc++]!]!;
          const b = marks[code[pc++]!]!;
          const modeFlags = code[pc++]!;
          const arg1 = code[pc++]!;
          const arg2 = code[pc++]!;
          if (e !== undefined && nActs < PAT_SLOTS) {
            actA[nActs] = a;
            actB[nActs] = b;
            actMode[nActs] = modeFlags;
            actArg1[nActs] = arg1;
            actArg2[nActs] = arg2;
            actFlags[nActs] = 2;
            nActs++;
          }
          break;
        }

        case F.PAT_OP_BALANCED: {
          const openB = code[pc++]!;
          const closeB = code[pc++]!;
          const flags = code[pc++]!;
          const stopMask = flags & 2 ? cm.masks[code[pc++]!]! : undefined;
          const skipGuard = flags & 4 ? cm.masks[code[pc++]!]! : undefined;
          const skipOff = flags & 4 ? code[pc++]! | (code[pc++]! << 8) : 0;
          const res = scanBalanced(
            src, cur, limit, openB, closeB, (flags & 1) !== 0, stopMask, skipGuard, skipOff,
            cm, marks, code[pc++]!, code[pc++]!,
          );
          if (res < 0) failed = true;
          else cur = res;
          break;
        }

        case F.PAT_OP_UNTIL: {
          const closeIdx = code[pc++]!;
          const flags = code[pc++]!;
          const afterMaskIdx = flags & 2 ? code[pc++]! : 0xff;
          const afterMask = afterMaskIdx !== 0xff ? cm.masks[afterMaskIdx]! : undefined;
          const endSlot = code[pc++]!;
          const closeStr = cm.strings[closeIdx]!;
          let idx = findUntil(src, cur, limit, closeStr, cm.stringsLower[closeIdx]!, (flags & 1) !== 0, afterMask);
          cur = idx >= 0 ? (flags & 4 ? idx + closeStr.length : idx) : limit;
          marks[endSlot] = cur;
          if ((flags & 4) === 0 && trackCP) lastClose = { tag: 1, strIdx: closeIdx, flags, afterMaskIdx };
          break;
        }

        case F.PAT_OP_SCAN_DELIM_CLOSE:
          cur = scanDelimClose(
            src, cur, limit, marks[code[pc++]!]!, marks[code[pc++]!]!,
            code[pc++]!, code[pc++]!, code[pc++]!, cm, marks, code[pc++]!, code[pc++]!,
          );
          break;

        case F.PAT_OP_SCAN_LINE_CLOSE: {
          const capStart = marks[code[pc++]!]!;
          const capEnd = marks[code[pc++]!]!;
          const flags = code[pc++]!;
          const maxLead = code[pc++]!;
          const bodyEndSlot = code[pc++]!;
          const closeEndSlot = code[pc++]!;
          const delim = src.slice(capStart, capEnd);
          const [bodyEnd, closeEnd] = scanLineClose(src, cur, limit, delim, flags, maxLead);
          marks[bodyEndSlot] = bodyEnd;
          marks[closeEndSlot] = closeEnd;
          cur = closeEnd;
          if (trackCP && capEnd > capStart && capEnd - capStart <= 64) {
            lastClose = { tag: 2, delim, flags, maxLead, closeKind: TokenKind.Plain };
          }
          break;
        }

        case F.PAT_OP_SCAN_INDENT_BLOCK:
          cur = scanIndentBlock(
            src, cur, limit, marks[code[pc++]!]!, code[pc++]!, code[pc++]!,
            code[pc++]!, marks, code[pc++]!, code[pc++]!,
          );
          break;

        case F.PAT_OP_SET_LIMIT: {
          const maxBytes = code[pc++]! | (code[pc++]! << 8);
          if (limit - cur > maxBytes) limit = cur + maxBytes;
          break;
        }

        case F.PAT_OP_STD_NUM:
          if (
            cur >= limit ||
            (!isDigit(src.charCodeAt(cur)) &&
              (src.charCodeAt(cur) !== 46 || cur + 1 >= limit || !isDigit(src.charCodeAt(cur + 1))))
          ) {
            failed = true;
          } else {
            cur = Math.min(scanNumber(src, cur), limit);
          }
          break;

        case F.PAT_OP_SCAN_ESCAPE: {
          const escFlags = code[pc++]!;
          if (cur >= limit) failed = true;
          else cur = Math.min(scanEscape(src, cur, escFlags), limit);
          break;
        }

        default:
          return -1;
      }

      if (failed) {
        if (sp === 0) return -1;
        sp--;
        cur = btCur[sp]!;
        limit = btLim[sp]!;
        pc = btPC[sp]!;
        nActs = btNA[sp]!;
        lastClose = undefined;
      }
    }
  } finally {
    if (usePool) patDepth--;
  }
}

function scanBalanced(
  src: string, cur: number, limit: number, openB: number, closeB: number,
  requireClose: boolean, stopMask: Uint8Array | undefined, skipGuard: Uint8Array | undefined,
  skipOff: number, cm: F.CompiledVM, marks: Int32Array, innerSlot: number, outerSlot: number,
): number {
  let depth = 1;
  let hitStop = false;
  while (cur < limit && depth > 0) {
    const ch = src.charCodeAt(cur);
    if (skipGuard !== undefined && F.hasMask(skipGuard, ch)) {
      const next = runPat(src, cur, limit, skipOff, cm, undefined);
      if (next > cur) {
        cur = next;
        continue;
      }
    }
    if (stopMask !== undefined && F.hasMask(stopMask, ch)) {
      hitStop = true;
      break;
    }
    if (ch === openB) depth++;
    else if (ch === closeB) depth--;
    cur++;
  }
  if (depth === 0) {
    marks[innerSlot] = cur - 1;
    marks[outerSlot] = cur;
    return cur;
  }
  if (requireClose || hitStop) return -1;
  marks[innerSlot] = cur;
  marks[outerSlot] = cur;
  return cur;
}

function findNL(src: string, pos: number, limit: number): number {
  const nl = src.indexOf("\n", pos);
  return nl >= 0 && nl < limit ? nl : limit;
}

function scanDelimClose(
  src: string, cur: number, limit: number, capStart: number, capEnd: number,
  preIdx: number, postB: number, flags: number, cm: F.CompiledVM,
  marks: Int32Array, bodyEndSlot: number, closeEndSlot: number,
): number {
  const capStr = src.slice(capStart, capEnd);
  const capLen = capEnd - capStart;
  if (flags & 1) {
    const le = findNL(src, cur, limit);
    const idx = src.indexOf(capStr, cur);
    const end = idx >= 0 && idx + capLen <= le ? idx + capLen : cur < le ? le : -1;
    if (end >= 0) {
      marks[bodyEndSlot] = end;
      marks[closeEndSlot] = end;
      return end;
    }
    marks[bodyEndSlot] = capStart;
    marks[closeEndSlot] = cur;
    return cur;
  }
  const preStr = cm.strings[preIdx]!;
  const preLen = preStr.length;
  const needPost = postB !== 0 ? 1 : 0;
  let bodyEnd = limit;
  let closeEnd = limit;
  for (let pos = cur; pos < limit; ) {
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
  marks[bodyEndSlot] = bodyEnd;
  marks[closeEndSlot] = closeEnd;
  return closeEnd;
}

export function scanLineClose(
  src: string,
  cur: number,
  limit: number,
  capStr: string,
  flags: number,
  maxLead: number,
): [number, number] {
  const capLen = capStr.length;
  if ((flags & F.PLC_FENCE_REPEAT) !== 0) {
    if (capLen === 0) return [limit, limit];
    const capCh = capStr.charCodeAt(0);
    for (let pos = cur; pos < limit; ) {
      const le = findNL(src, pos, limit);
      let j = pos;
      const leadLim = pos + maxLead < le ? pos + maxLead : le;
      while (j < leadLim && src.charCodeAt(j) === 32) j++;
      let cnt = 0;
      while (j + cnt < le && src.charCodeAt(j + cnt) === capCh) cnt++;
      if (cnt >= capLen) {
        let rest = j + cnt;
        while (rest < le) {
          const rc = src.charCodeAt(rest);
          if (rc !== 32 && rc !== 9 && rc !== 13) break;
          rest++;
        }
        if (rest === le) return [pos, le];
      }
      if (le === limit) break;
      pos = le + 1;
    }
    return [limit, limit];
  }

  const stripSpace = (flags & F.PLC_STRIP_SPACE) !== 0;
  const stripTab = (flags & F.PLC_STRIP_TAB) !== 0;
  const allowTrail = (flags & F.PLC_ALLOW_TRAIL) !== 0;
  for (let pos = cur; pos < limit; ) {
    const le = findNL(src, pos, limit);
    let j = pos;
    if (stripSpace || stripTab) {
      while (j < le) {
        const ch = src.charCodeAt(j);
        if ((stripSpace && ch === 32) || (stripTab && ch === 9)) j++;
        else break;
      }
    }
    const contentEnd = le > j && src.charCodeAt(le - 1) === 13 ? le - 1 : le;
    if (allowTrail) {
      if (contentEnd - j >= capLen && src.startsWith(capStr, j)) {
        const after = j + capLen;
        const b = after < contentEnd ? src.charCodeAt(after) : 0;
        const isWord =
          (b >= 97 && b <= 122) || (b >= 65 && b <= 90) || (b >= 48 && b <= 57) || b === 95 || b >= 128;
        if (after === contentEnd || !isWord) return [pos, after === contentEnd ? le : after];
      }
    } else if (contentEnd - j === capLen && src.startsWith(capStr, j)) {
      return [pos, le];
    }
    if (le === limit) break;
    pos = le + 1;
  }
  return [limit, limit];
}

function scanIndentBlock(
  src: string, cur: number, limit: number, blockStart: number,
  idA: number, idB: number, prefixB: number,
  marks: Int32Array, startSlot: number, endSlot: number,
): number {
  let hdrEnd = cur > 0 && src.charCodeAt(cur - 1) === 10 ? cur - 1 : cur;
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
      if (q < blockStart) parentIndent = q - hdrStart;
      else break;
    }
  }
  let minIndent = -1;
  if (idA !== 0xff && marks[idB]! === marks[idA]! + 1) {
    const d = src.charCodeAt(marks[idA]!);
    if (d >= 49 && d <= 57) minIndent = parentIndent + (d - 48);
  }
  if (minIndent < 0 && allowTab) minIndent = parentIndent + 1;
  let firstStart = -1;
  let lastContentEnd = cur;
  for (let pos = cur; pos < limit; ) {
    const le = findNL(src, pos, limit);
    let indent = 0;
    while (pos + indent < le) {
      const ch = src.charCodeAt(pos + indent);
      if (ch !== 32 && !(allowTab && ch === 9)) break;
      indent++;
    }
    let k = pos + indent;
    while (k < le && (src.charCodeAt(k) === 32 || src.charCodeAt(k) === 9 || src.charCodeAt(k) === 13)) k++;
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
    const contentEnd = le > pos && src.charCodeAt(le - 1) === 13 ? le - 1 : le;
    if (firstStart < 0) firstStart = pos + indent;
    lastContentEnd = contentEnd;
    if (le === limit) break;
    pos = le + 1;
  }
  marks[startSlot] = firstStart < 0 ? cur : firstStart;
  marks[endSlot] = firstStart < 0 ? cur : lastContentEnd;
  return firstStart < 0 ? cur : lastContentEnd;
}
