import {
  CCBit,
  type PatNode,
  type RuleDef,
  TOKEN_KIND_ID,
  type TransSpec,
  VMOp,
  VMTransOp,
} from "../ir.ts";

export const BYTE_CC = new Uint8Array(256);
for (let b = 0; b < 256; b++) {
  let c = 0;
  if ((b >= 97 && b <= 122) || (b >= 65 && b <= 90)) c |= CCBit.Alpha;
  else if (b >= 48 && b <= 57) c |= CCBit.Digit;
  else if (b === 95) c |= CCBit.Under;
  else if (b >= 0x80) c |= CCBit.NonASCII;
  else if (b === 45) c |= CCBit.Hyphen;
  else if (b === 46) c |= CCBit.Dot;
  else if (b === 58) c |= CCBit.Colon;
  if (b !== 32 && b !== 9 && b !== 13 && b !== 10) c |= CCBit.NonSpace;
  BYTE_CC[b] = c;
}

function byteSetOf(s: string | undefined): Set<number> {
  const out = new Set<number>();
  if (!s) return out;
  for (let i = 0; i < s.length; i++) out.add(s.charCodeAt(i) & 0xff);
  return out;
}

export function checkTrans(
  lang: string,
  modes: ReadonlyMap<string, number>,
  t: TransSpec | undefined,
): void {
  if (!t || !("mode" in t) || t.mode === undefined) return;
  if (!modes.has(t.mode)) {
    throw new Error(`${lang}: unknown mode ${t.mode}`);
  }
  if ("retMode" in t && t.retMode !== undefined && !modes.has(t.retMode)) {
    throw new Error(`${lang}: unknown retMode ${t.retMode}`);
  }
}

export function encodeTrans(
  t: TransSpec | undefined,
  modeIdx: ReadonlyMap<string, number>,
): number[] {
  if (!t || t.op === "stay") return [VMTransOp.Stay];
  switch (t.op) {
    case "set":
      return [VMTransOp.Set, modeIdx.get(t.mode)!];
    case "push":
      if (t.retMode !== undefined) {
        return [
          VMTransOp.PushRet,
          modeIdx.get(t.mode)!,
          modeIdx.get(t.retMode)!,
        ];
      }
      return [VMTransOp.Push, modeIdx.get(t.mode)!];
    case "pop":
      return [VMTransOp.Pop, t.mode ? modeIdx.get(t.mode)! : 0];
    case "reset":
      return [VMTransOp.Reset, modeIdx.get(t.mode)!];
    case "resetIfEmpty":
      return [VMTransOp.ResetIfEmpty, modeIdx.get(t.mode)!];
    case "popReconsume":
      return [VMTransOp.PopReconsume];
    case "setReconsume":
      return [VMTransOp.SetReconsume, modeIdx.get(t.mode)!];
  }
}

function addCand(cands: number[][], b: number, rIdx: number): void {
  const cs = cands[b]!;
  if (cs.length > 0 && cs[cs.length - 1] === rIdx) return;
  cs.push(rIdx);
}

function addLitCand(cands: number[][], first: number, rIdx: number, fold: boolean): void {
  addCand(cands, first, rIdx);
  if (fold) {
    if (first >= 65 && first <= 90) addCand(cands, first + 32, rIdx);
    else if (first >= 97 && first <= 122) addCand(cands, first - 32, rIdx);
  }
}

export function registerRuleCands(cands: number[][], r: RuleDef, rIdx: number): void {
  switch (r.op) {
    case VMOp.Lit:
      for (const s of r.lits) {
        if (s.length > 0) addLitCand(cands, s.charCodeAt(0) & 0xff, rIdx, !!r.caseInsensitive);
      }
      break;
    case VMOp.Word: {
      const extra = byteSetOf(r.extraStartBytes);
      for (let b = 0; b < 256; b++) {
        if ((BYTE_CC[b]! & r.startCC) !== 0 || extra.has(b)) addCand(cands, b, rIdx);
      }
      break;
    }
    case VMOp.Number:
      if (r.dotLeading) {
        addCand(cands, 46, rIdx);
      } else {
        for (let b = 48; b <= 57; b++) addCand(cands, b, rIdx);
      }
      break;
    case VMOp.Quoted:
      if (r.prefix && r.prefix.length > 0) {
        addLitCand(cands, r.prefix.charCodeAt(0) & 0xff, rIdx, !!r.prefixFold);
      } else {
        addCand(cands, r.quoteByte, rIdx);
      }
      break;
    case VMOp.Comment:
      if (r.block) {
        if (r.open && r.open.length > 0) addCand(cands, r.open.charCodeAt(0) & 0xff, rIdx);
      } else {
        for (const s of r.lits ?? []) {
          if (s.length > 0) addCand(cands, s.charCodeAt(0) & 0xff, rIdx);
        }
      }
      break;
    case VMOp.Pat: {
      if (r.allNonNl) {
        for (let b = 0; b < 256; b++) {
          if (b !== 10) addCand(cands, b, rIdx);
        }
      } else if (r.notFirstBytes) {
        const excluded = byteSetOf(r.notFirstBytes);
        for (let b = 0; b < 256; b++) {
          if (!excluded.has(b)) addCand(cands, b, rIdx);
        }
      } else {
        const firstCC = r.firstCC ?? 0;
        const firstBytes = byteSetOf(r.firstBytes);
        for (let b = 0; b < 256; b++) {
          if ((BYTE_CC[b]! & firstCC) !== 0 || firstBytes.has(b)) addCand(cands, b, rIdx);
        }
      }
      break;
    }
  }
}

export function isFastIdentRule(r: RuleDef): boolean {
  return (
    r.op === VMOp.Word &&
    !r.atLineStart &&
    !r.prevNot &&
    !r.boundaryBytes &&
    !r.requireTableHit
  );
}

export function canEmitSingle(lits: readonly string[], b: number): boolean {
  for (const s of lits) {
    if (s.length > 1 && (s.charCodeAt(0) & 0xff) === b) return false;
  }
  return true;
}

function flattenSeq(node: PatNode, out: PatNode[]): void {
  if (node.p === "seq") {
    for (const it of node.items) flattenSeq(it, out);
  } else if (node.p === "token" || node.p === "embedBody") {
    flattenSeq(node.body, out);
  } else if (node.p !== "mark") {
    out.push(node);
  }
}

function patSecondBytes(node: PatNode, b: number): Set<number> | null {
  if (node.p === "token" || node.p === "embedBody") {
    return patSecondBytes(node.body, b);
  }
  if (node.p === "seq") {
    const items: PatNode[] = [];
    flattenSeq(node, items);
    if (items.length === 0) return null;
    const first = items[0]!;
    if (first.p === "lit" && !first.fold && first.s.length > 0) {
      if ((first.s.charCodeAt(0) & 0xff) !== b) return new Set();
      if (first.s.length >= 2) return new Set([first.s.charCodeAt(1) & 0xff]);
      const second = items[1];
      if (!second) return null;
      if (second.p === "lit" && !second.fold && second.s.length > 0) {
        return new Set([second.s.charCodeAt(0) & 0xff]);
      }
      if (second.p === "capRun" && second.mode === 0 && second.min >= 1) {
        return byteSetOf(second.bytes);
      }
      if (second.p === "cls" && !second.cc && second.bytes) {
        return byteSetOf(second.bytes);
      }
      return null;
    }
    if (first.p === "choice") {
      // e.g. seq(choice("br","cr","r"), capRun("#", 1), ...)
      const out = new Set<number>();
      for (const alt of first.alts) {
        const sub = patSecondBytes({ p: "seq", items: [alt, ...items.slice(1)] }, b);
        if (sub === null) return null;
        for (const x of sub) out.add(x);
      }
      return out;
    }
    return null;
  }
  if (node.p === "choice") {
    const out = new Set<number>();
    for (const alt of node.alts) {
      const sub = patSecondBytes(alt, b);
      if (sub === null) return null;
      for (const x of sub) out.add(x);
    }
    return out;
  }
  return null;
}

function ruleSecondBytes(r: RuleDef, b: number): Set<number> | null {
  if (r.atLineStart || r.prevNot || r.boundaryBytes) return null;
  const out = new Set<number>();
  const addSecondByte = (c: number, fold: boolean): void => {
    out.add(c);
    if (fold) {
      if (c >= 65 && c <= 90) out.add(c + 32);
      else if (c >= 97 && c <= 122) out.add(c - 32);
    }
  };
  const sameByte = (a: number, c: number, fold: boolean): boolean => {
    if (a === c) return true;
    if (!fold) return false;
    return (a | 32) === (c | 32) && ((a | 32) >= 97 && (a | 32) <= 122);
  };
  if (r.op === VMOp.Lit) {
    if (r.requireSpaceAfter) return null;
    const fold = !!r.caseInsensitive;
    for (const s of r.lits) {
      if (s.length === 0 || !sameByte(s.charCodeAt(0) & 0xff, b, fold)) continue;
      if (s.length >= 2) {
        addSecondByte(s.charCodeAt(1) & 0xff, fold);
      } else if (r.nextBytes) {
        for (const nb of byteSetOf(r.nextBytes)) out.add(nb);
      } else {
        return null;
      }
    }
    return out.size > 0 ? out : null;
  }
  if (r.op === VMOp.Number) {
    if (r.dotLeading && b === 46) {
      for (let d = 48; d <= 57; d++) out.add(d);
      return out;
    }
    return null;
  }
  if (r.op === VMOp.Quoted) {
    const fold = !!r.prefixFold;
    if (!r.prefix || r.prefix.length === 0 || !sameByte(r.prefix.charCodeAt(0) & 0xff, b, fold)) {
      return null;
    }
    if (r.prefix.length >= 2) {
      addSecondByte(r.prefix.charCodeAt(1) & 0xff, fold);
    } else {
      out.add(r.quoteByte);
    }
    return out;
  }
  if (r.op === VMOp.Comment) {
    if (r.block) {
      if (!r.open || r.open.length < 2 || (r.open.charCodeAt(0) & 0xff) !== b) return null;
      out.add(r.open.charCodeAt(1) & 0xff);
      return out;
    }
    for (const s of r.lits ?? []) {
      if (s.length === 0 || (s.charCodeAt(0) & 0xff) !== b) continue;
      if (s.length < 2) return null;
      out.add(s.charCodeAt(1) & 0xff);
    }
    return out.size > 0 ? out : null;
  }
  if (r.op === VMOp.Pat) {
    const sub = patSecondBytes(r.node, b);
    return sub && sub.size > 0 ? sub : null;
  }
  return null;
}

export function maskStrFromSet(bytes: ReadonlySet<number>): string {
  return [...bytes]
    .sort((a, b) => a - b)
    .map((x) => String.fromCharCode(x))
    .join("");
}

export function collectIdentGuard(
  b: number,
  cs: readonly number[],
  rules: readonly RuleDef[],
  fastIdentIdx: number,
  guardBytes: Set<number>,
): boolean {
  if (fastIdentIdx < 0 || cs.length < 2 || cs[cs.length - 1] !== fastIdentIdx) {
    return false;
  }
  const local = new Set<number>();
  for (let i = 0; i < cs.length - 1; i++) {
    const sub = ruleSecondBytes(rules[cs[i]!]!, b);
    if (sub === null) return false;
    for (const x of sub) local.add(x);
  }
  for (const x of local) guardBytes.add(x);
  return true;
}

export interface LitGuardSlot {
  readonly byte: number;
  readonly maskStr: string;
  readonly chainIdx: number;
  readonly emit: number;
  readonly trans: number[];
}

export function collectLitGuard(
  b: number,
  cs: readonly number[],
  rules: readonly RuleDef[],
): { maskStr: string; emit: number; transSpec: TransSpec | undefined } | null {
  if (cs.length < 2) return null;
  const last = rules[cs[cs.length - 1]!]!;
  if (
    last.op !== VMOp.Lit ||
    last.atLineStart ||
    last.prevNot ||
    last.boundaryBytes ||
    last.caseInsensitive ||
    last.requireSpaceAfter ||
    last.nextBytes ||
    last.lits.length !== 1 ||
    last.lits[0]!.length !== 1 ||
    (last.lits[0]!.charCodeAt(0) & 0xff) !== b
  ) {
    return null;
  }
  const local = new Set<number>();
  for (let i = 0; i < cs.length - 1; i++) {
    const sub = ruleSecondBytes(rules[cs[i]!]!, b);
    if (sub === null) return null;
    for (const x of sub) local.add(x);
  }
  return {
    maskStr: maskStrFromSet(local),
    emit: TOKEN_KIND_ID[last.emit ?? "plain"],
    transSpec: last.trans,
  };
}

export interface SingleLitSlot {
  readonly emit: number;
  readonly trans: number[];
}

export interface CompiledModeIR {
  readonly defaultKind: number;
  readonly newlineTrans: number[];
  readonly defaultTrans: number[];
  readonly numTrans: number[];
  readonly fastIdentIdx: number;
  readonly identGuardMask: string | undefined;
  readonly guardEntries: Array<readonly [byte: number, chainIdx: number]>;
  readonly litGuards: LitGuardSlot[];
  readonly fastQuoted: number[];
  readonly singleLits: SingleLitSlot[];
  readonly chains: number[][];
  readonly directRules: Map<number, number>;
  readonly action: Uint8Array;
}

export function rleEncode256(action: Uint8Array): number[] {
  const out: number[] = [];
  let i = 0;
  while (i < 256) {
    const val = action[i]!;
    let cnt = 1;
    while (i + cnt < 256 && cnt < 255 && action[i + cnt] === val) cnt++;
    out.push(cnt, val);
    i += cnt;
  }
  return out;
}
