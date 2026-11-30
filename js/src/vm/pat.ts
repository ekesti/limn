import { Cursor, emitCommentWithTodo, isDigit, scanEscape, scanNumber } from "../cursor.js";
import type { Emitter } from "../engine.js";
import { TokenKind } from "../token.js";
import {
  charCC,
  type CompiledVM,
  hasMask,
  isWordSpace,
  matchPrefixFold,
  PAT_OP_ANY_UTF8,
  PAT_OP_ASSERT,
  PAT_OP_BALANCED,
  PAT_OP_CAP_RUN,
  PAT_OP_CHOICE,
  PAT_OP_CLASS,
  PAT_OP_COMMIT,
  PAT_OP_EMBED,
  PAT_OP_EMIT,
  PAT_OP_EMIT_TABLE,
  PAT_OP_JUMP,
  PAT_OP_LINE_CONT_LIMIT,
  PAT_OP_LIT,
  PAT_OP_LIT_FOLD,
  PAT_OP_LOOK,
  PAT_OP_MARK,
  PAT_OP_NOT_CLASS,
  PAT_OP_RET,
  PAT_OP_SCAN_CAP_CLOSE,
  PAT_OP_SCAN_ESCAPE,
  PAT_OP_SCAN_INDENT_BLOCK,
  PAT_OP_SET_LIMIT,
  PAT_OP_SKIP_TO_LIMIT,
  PAT_OP_SPAN,
  PAT_OP_SPAN_NOT,
  PAT_OP_STD_NUM,
  PAT_OP_TABLE_HAS,
  PAT_OP_UNTIL,
  skipCodePoint,
} from "./format.js";

function skipCodeNonText(src: string, pos: number, limit: number): number {
  const b = src.charCodeAt(pos);
  if (b === 34 || b === 39 || b === 96) {
    let cur = pos + 1;
    while (cur < limit) {
      if (src.charCodeAt(cur) === 92 && cur + 1 < limit) {
        cur += 2;
        continue;
      }
      if (src.charCodeAt(cur) === b) return cur + 1;
      cur++;
    }
    return limit;
  }
  if (b === 47 && pos + 1 < limit) {
    const nx = src.charCodeAt(pos + 1);
    if (nx === 47) {
      const nl = src.indexOf("\n", pos + 2);
      return nl >= 0 && nl < limit ? nl : limit;
    }
    if (nx === 42) {
      const idx = src.indexOf("*/", pos + 2);
      return idx >= 0 && idx + 2 <= limit ? idx + 2 : limit;
    }
  }
  return pos;
}

function findUntil(
  src: string,
  cur: number,
  limit: number,
  closeStr: string,
  closeLower: string,
  fold: boolean,
  tagBoundary: boolean,
): number {
  const clen = closeStr.length;
  if (clen === 0 || limit - cur < clen) return -1;
  if (!fold && !tagBoundary) {
    const idx = src.indexOf(closeStr, cur);
    return idx >= 0 && idx + clen <= limit ? idx : -1;
  }
  const end = limit - clen;
  for (let i = cur; i <= end; i++) {
    const ok = fold ? matchPrefixFold(src, i, closeLower) : src.startsWith(closeStr, i);
    if (!ok) continue;
    if (tagBoundary) {
      const after = i + clen;
      if (after < limit) {
        const c = src.charCodeAt(after);
        if (c !== 62 && c !== 32 && c !== 9 && c !== 10 && c !== 13 && c !== 47) continue;
      }
    }
    return i;
  }
  return -1;
}

function firstWord(s: string): string {
  let i = 0;
  while (i < s.length && (s.charCodeAt(i) === 32 || s.charCodeAt(i) === 9)) i++;
  const start = i;
  while (i < s.length && !isWordSpace(s.charCodeAt(i))) i++;
  return s.slice(start, i);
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
const poolBtCS = new Int32Array(PAT_POOL);
const poolBtCE = new Int32Array(PAT_POOL);
const poolBtPC = new Uint16Array(PAT_POOL);
const poolBtNA = new Uint8Array(PAT_POOL);
let patDepth = 0;

export function execPatMatch(src: string, pos: number, cm: CompiledVM, off: number): boolean {
  return runPat(src, pos, src.length, 0, 0, off, cm, undefined) >= 0;
}

export function runPat(
  src: string,
  startPos: number,
  limit: number,
  capStart: number,
  capEnd: number,
  startOff: number,
  cm: CompiledVM,
  e: Emitter | undefined,
): number {
  const code = cm.patCode;
  const byteCC = cm.byteCC;
  let pc = startOff;
  let cur = startPos;
  const usePool = patDepth < PAT_MAX_DEPTH;
  const base = usePool ? patDepth * PAT_SLOTS : 0;
  if (usePool) patDepth++;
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
  const btCS = usePool ? poolBtCS : new Int32Array(PAT_SLOTS);
  const btCE = usePool ? poolBtCE : new Int32Array(PAT_SLOTS);
  const btPC = usePool ? poolBtPC : new Uint16Array(PAT_SLOTS);
  const btNA = usePool ? poolBtNA : new Uint8Array(PAT_SLOTS);
  let sp = 0;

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
            const idx = base + i;
            const a = actA[idx]!;
            const b = actB![idx]!;
            if (b <= a) continue;
            const fl = actFlags![idx]!;
            if (fl & 2) {
              const mode = actMode![idx]!;
              if (mode === 0) {
                e.embed(src, a, b, cm.embeds[actArg1![idx]!]!(), actArg2![idx]! as TokenKind);
              } else if (mode === 1) {
                e.embed(src, a, b, e.lookup(cm.strings[actArg1![idx]!]!), TokenKind.Plain);
              } else {
                const lang = firstWord(
                  src.slice(marks[base + actArg1![idx]!]!, marks[base + actArg2![idx]!]!),
                );
                if (lang.length > 0) {
                  e.embed(src, a, b, e.lookup(lang), TokenKind.Plain);
                } else {
                  e.emit(a, b, TokenKind.Plain);
                }
              }
            } else if (fl & 1) {
              emitCommentWithTodo(src, a, b, e);
            } else {
              const k = actKind![idx]! as TokenKind;
              if (k !== TokenKind.Plain) e.emit(a, b, k);
            }
          }
        }
        if (usePool) patDepth--;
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
        const cc = code[pc++]!;
        const mIdx = code[pc++]!;
        if (cur >= limit) {
          failed = true;
        } else {
          const b = src.charCodeAt(cur);
          if ((charCC(byteCC, b) & cc) === 0 && (mIdx === 0xff || !hasMask(cm.masks[mIdx]!, b))) {
            failed = true;
          } else {
            cur++;
          }
        }
        break;
      }

      case PAT_OP_NOT_CLASS: {
        const m = cm.masks[code[pc++]!]!;
        if (cur >= limit || hasMask(m, src.charCodeAt(cur))) failed = true;
        else cur++;
        break;
      }

      case PAT_OP_SPAN: {
        const cc = code[pc++]!;
        const mIdx = code[pc++]!;
        const minLen = code[pc++]!;
        const maxLen = code[pc++]!;
        const start = cur;
        const endLim = maxLen > 0 && cur + maxLen < limit ? cur + maxLen : limit;
        if (mIdx === 0xff) {
          while (cur < endLim && (charCC(byteCC, src.charCodeAt(cur)) & cc) !== 0) cur++;
        } else if (cc === 0) {
          const m = cm.masks[mIdx]!;
          while (cur < endLim && hasMask(m, src.charCodeAt(cur))) cur++;
        } else {
          const m = cm.masks[mIdx]!;
          while (cur < endLim) {
            const b = src.charCodeAt(cur);
            if ((charCC(byteCC, b) & cc) === 0 && !hasMask(m, b)) break;
            cur++;
          }
        }
        if (cur - start < minLen) failed = true;
        break;
      }

      case PAT_OP_SPAN_NOT: {
        const m = cm.masks[code[pc++]!]!;
        const minLen = code[pc++]!;
        const start = cur;
        while (cur < limit && !hasMask(m, src.charCodeAt(cur))) cur++;
        if (cur - start < minLen) failed = true;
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
        else if (kind === 1) ok = cur >= limit || src.charCodeAt(cur) === 10;
        else if (kind === 2) ok = cur === 0;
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
          btCS[idx] = capStart;
          btCE[idx] = capEnd;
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
        if (subOp === PAT_OP_CLASS && code[subOff + 3] === PAT_OP_RET) {
          if (cur < limit) {
            const b = src.charCodeAt(cur);
            const cc = code[subOff + 1]!;
            const mIdx = code[subOff + 2]!;
            matched = (charCC(byteCC, b) & cc) !== 0 || (mIdx !== 0xff && hasMask(cm.masks[mIdx]!, b));
          } else {
            matched = false;
          }
        } else if (subOp === PAT_OP_LIT && code[subOff + 2] === PAT_OP_RET) {
          const s = cm.strings[code[subOff + 1]!]!;
          matched = limit - cur >= s.length && src.startsWith(s, cur);
        } else {
          matched = runPat(src, cur, limit, capStart, capEnd, subOff, cm, undefined) >= 0;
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
        if (flags & 2) {
          b = trimRightHSpace(src, a, b);
          if (b <= a) failed = true;
        }
        if (!failed && actA !== undefined && nActs < PAT_SLOTS) {
          const idx = base + nActs;
          actA[idx] = a;
          actB![idx] = b;
          actKind![idx] = kind;
          actFlags![idx] = flags & 1;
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
        const stopMask = flags & 4 ? cm.masks[code[pc++]!]! : undefined;
        const innerSlot = code[pc++]!;
        const outerSlot = code[pc++]!;
        if (flags & 2) {
          let depth = 1;
          let hitStop = false;
          while (cur < limit && depth > 0) {
            const next = skipCodeNonText(src, cur, limit);
            if (next !== cur) {
              cur = next;
              continue;
            }
            const ch = src.charCodeAt(cur);
            if (stopMask !== undefined && hasMask(stopMask, ch)) {
              hitStop = true;
              break;
            }
            if (ch === openB) depth++;
            else if (ch === closeB && (closeB !== 62 || cur === 0 || src.charCodeAt(cur - 1) !== 61)) {
              depth--;
            }
            cur++;
          }
          if (hitStop || depth !== 0) {
            failed = true;
          } else {
            marks[base + innerSlot] = cur - 1;
            marks[base + outerSlot] = cur;
          }
        } else {
          const c = new Cursor(limit === src.length ? src : src.slice(0, limit), cur);
          const closed = c.scanBalanced(openB, closeB, (flags & 1) !== 0);
          cur = c.pos;
          marks[base + innerSlot] = closed ? cur - 1 : cur;
          marks[base + outerSlot] = cur;
        }
        break;
      }

      case PAT_OP_UNTIL: {
        const closeIdx = code[pc++]!;
        const closeStr = cm.strings[closeIdx]!;
        const closeLower = cm.stringsLower[closeIdx]!;
        const flags = code[pc++]!;
        const fbStr = flags & 8 ? cm.strings[code[pc++]!]! : "";
        const endSlot = code[pc++]!;
        let idx = findUntil(src, cur, limit, closeStr, closeLower, (flags & 1) !== 0, (flags & 2) !== 0);
        if (idx >= 0) {
          if (flags & 4) idx += closeStr.length;
          marks[base + endSlot] = idx;
          cur = idx;
        } else {
          let end = limit;
          if (fbStr.length > 0) {
            const fidx = src.indexOf(fbStr, cur);
            if (fidx >= 0 && fidx < limit) end = fidx;
          }
          marks[base + endSlot] = end;
          cur = end;
        }
        break;
      }

      case PAT_OP_CAP_RUN: {
        const mode = code[pc++]!;
        const m = cm.masks[code[pc++]!]!;
        const minLen = code[pc++]!;
        const maxLen = code[pc++]!;
        const start = cur;
        const endLim = maxLen > 0 && cur + maxLen < limit ? cur + maxLen : limit;
        if (mode === 0) {
          if (cur < endLim && hasMask(m, src.charCodeAt(cur))) {
            const ch = src.charCodeAt(cur);
            while (cur < endLim && src.charCodeAt(cur) === ch) cur++;
          }
        } else {
          while (cur < endLim && !hasMask(m, src.charCodeAt(cur))) cur++;
        }
        if (cur - start < minLen) failed = true;
        else {
          capStart = start;
          capEnd = cur;
        }
        break;
      }

      case PAT_OP_SCAN_CAP_CLOSE: {
        const mode = code[pc++]!;
        const arg0 = code[pc++]!;
        const arg1 = code[pc++]!;
        const bodyEndSlot = code[pc++]!;
        const closeEndSlot = code[pc++]!;
        const capStr = src.slice(capStart, capEnd);
        const capLen = capEnd - capStart;
        if (mode === 0) {
          const capCh = src.charCodeAt(capStart);
          let pos = cur;
          let bodyEnd = limit;
          let closeEnd = limit;
          while (pos < limit) {
            const nl = src.indexOf("\n", pos);
            const le = nl >= 0 && nl < limit ? nl : limit;
            let j = pos;
            while (j < le && j < pos + arg0 && src.charCodeAt(j) === 32) j++;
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
          marks[base + bodyEndSlot] = bodyEnd;
          marks[base + closeEndSlot] = closeEnd;
          cur = closeEnd;
        } else if (mode === 1) {
          const preStr = String.fromCharCode(arg0);
          const needPost = arg1 !== 0 ? 1 : 0;
          let bodyEnd = limit;
          let closeEnd = limit;
          let pos = cur;
          while (pos < limit) {
            const rel = src.indexOf(preStr, pos);
            if (rel < 0 || rel >= limit) break;
            const qPos = rel + 1;
            if (
              qPos + capLen + needPost <= limit &&
              src.startsWith(capStr, qPos) &&
              (needPost === 0 || src.charCodeAt(qPos + capLen) === arg1)
            ) {
              bodyEnd = rel;
              closeEnd = qPos + capLen + needPost;
              break;
            }
            pos = qPos;
          }
          marks[base + bodyEndSlot] = bodyEnd;
          marks[base + closeEndSlot] = closeEnd;
          cur = closeEnd;
        } else if (mode === 2) {
          const nl = src.indexOf("\n", cur);
          const le = nl >= 0 && nl < limit ? nl : limit;
          const idx = src.indexOf(capStr, cur);
          if (idx >= 0 && idx + capLen <= le) {
            const end = idx + capLen;
            marks[base + bodyEndSlot] = end;
            marks[base + closeEndSlot] = end;
            cur = end;
          } else if (cur < le) {
            marks[base + bodyEndSlot] = le;
            marks[base + closeEndSlot] = le;
            cur = le;
          } else {
            marks[base + bodyEndSlot] = marks[base]!;
            marks[base + closeEndSlot] = cur;
          }
        } else {
          const stripB = arg0;
          let bodyEnd = limit;
          let closeEnd = limit;
          let pos = cur;
          while (pos < limit) {
            const nl = src.indexOf("\n", pos);
            const le = nl >= 0 && nl < limit ? nl : limit;
            let j = pos;
            if (stripB !== 0) {
              while (j < le && src.charCodeAt(j) === stripB) j++;
            }
            let contentEnd = le;
            if (contentEnd > j && src.charCodeAt(contentEnd - 1) === 13) contentEnd--;
            if (contentEnd - j === capLen && src.startsWith(capStr, j)) {
              bodyEnd = pos;
              closeEnd = le;
              break;
            }
            if (le === limit) break;
            pos = le + 1;
          }
          marks[base + bodyEndSlot] = bodyEnd;
          marks[base + closeEndSlot] = closeEnd;
          cur = closeEnd;
        }
        break;
      }

      case PAT_OP_LINE_CONT_LIMIT: {
        const contB = code[pc++]!;
        let nl = src.indexOf("\n", cur);
        let end = nl >= 0 && nl < limit ? nl : limit;
        while (end < limit && end > cur && src.charCodeAt(end - 1) === contB) {
          nl = src.indexOf("\n", end + 1);
          end = nl >= 0 && nl < limit ? nl : limit;
        }
        limit = end;
        break;
      }

      case PAT_OP_SET_LIMIT: {
        const maxBytes = code[pc++]! | (code[pc++]! << 8);
        if (cur + maxBytes < limit) limit = cur + maxBytes;
        break;
      }

      case PAT_OP_TABLE_HAS: {
        const tIdx = code[pc++]!;
        const a = marks[base + code[pc++]!]!;
        const b = marks[base + code[pc++]!]!;
        if (cm.tables[tIdx]!.lookupSpan(src, a, b) === TokenKind.Plain) failed = true;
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

      case PAT_OP_SCAN_ESCAPE:
        if (cur >= limit) {
          failed = true;
        } else {
          const end = scanEscape(src, cur);
          cur = end > limit ? limit : end;
        }
        break;

      case PAT_OP_SKIP_TO_LIMIT:
        cur = limit;
        break;

      case PAT_OP_SCAN_INDENT_BLOCK: {
        const startSlot = code[pc++]!;
        const endSlot = code[pc++]!;
        let hdrEnd = cur;
        if (hdrEnd > 0 && src.charCodeAt(hdrEnd - 1) === 10) hdrEnd--;
        let hdrStart = hdrEnd;
        while (hdrStart > 0 && src.charCodeAt(hdrStart - 1) !== 10) hdrStart--;
        let parentIndent = 0;
        while (hdrStart + parentIndent < hdrEnd && src.charCodeAt(hdrStart + parentIndent) === 32) {
          parentIndent++;
        }
        while (
          hdrStart + parentIndent + 1 < hdrEnd &&
          src.charCodeAt(hdrStart + parentIndent) === 45 &&
          src.charCodeAt(hdrStart + parentIndent + 1) === 32
        ) {
          let q = hdrStart + parentIndent + 1;
          while (q < hdrEnd && src.charCodeAt(q) === 32) q++;
          if (q < hdrEnd && src.charCodeAt(q) !== 124 && src.charCodeAt(q) !== 62) {
            parentIndent = q - hdrStart;
          } else {
            break;
          }
        }
        let minIndent = -1;
        if (capEnd === capStart + 1) {
          const d = src.charCodeAt(capStart);
          if (d >= 49 && d <= 57) minIndent = parentIndent + (d - 48);
        }
        let firstStart = -1;
        let lastContentEnd = cur;
        let pos = cur;
        while (pos < limit) {
          const nl = src.indexOf("\n", pos);
          const le = nl >= 0 && nl < limit ? nl : limit;
          let indent = 0;
          while (pos + indent < le && src.charCodeAt(pos + indent) === 32) indent++;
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
        } else {
          marks[base + startSlot] = firstStart;
          marks[base + endSlot] = lastContentEnd;
          cur = lastContentEnd;
        }
        break;
      }

      default:
        if (usePool) patDepth--;
        return -1;
    }

    if (failed) {
      if (sp === 0) {
        if (usePool) patDepth--;
        return -1;
      }
      sp--;
      const idx = base + sp;
      cur = btCur[idx]!;
      limit = btLim[idx]!;
      capStart = btCS[idx]!;
      capEnd = btCE[idx]!;
      pc = btPC[idx]!;
      nActs = btNA[idx]!;
    }
  }
}
