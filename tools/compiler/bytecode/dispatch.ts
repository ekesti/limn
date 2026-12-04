import {
  type ByteMask,
  byteMaskFromRangeMask,
  forEachRangeMaskByte,
  type NumSuffixDef,
  type PatNode,
  type RangeMask,
  rangeMaskFromMask,
  type RuleDef,
  TOKEN_KIND_ID,
  type TransSpec,
  unionByteMask,
  VMOp,
  VMTransOp,
} from "../ir.ts";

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
    case "popReconsume":
      return [VMTransOp.PopReconsume];
    case "setReconsume":
      return [VMTransOp.SetReconsume, modeIdx.get(t.mode)!];
  }
}

function sameByte(a: number, b: number, fold: boolean): boolean {
  if (a === b) return true;
  if (!fold) return false;
  return (a | 32) === (b | 32) && (a | 32) >= 97 && (a | 32) <= 122;
}

function isUnconditionalSingleByte(r: RuleDef, b: number): boolean {
  if (
    r.op !== VMOp.Lit ||
    r.atLineStart ||
    r.prevMask ||
    r.requireSpaceAfter ||
    r.nextMask
  ) {
    return false;
  }
  const fold = !!r.caseInsensitive;
  for (const s of r.lits) {
    if (s.length === 1 && sameByte(s.charCodeAt(0) & 0xff, b, fold)) return true;
  }
  return false;
}

function addCand(
  cands: number[][],
  rules: readonly RuleDef[],
  b: number,
  rIdx: number,
): void {
  const cs = cands[b]!;
  if (cs.length > 0) {
    const last = cs[cs.length - 1]!;
    if (last === rIdx || isUnconditionalSingleByte(rules[last]!, b)) return;
  }
  cs.push(rIdx);
}

function addLitCand(
  cands: number[][],
  rules: readonly RuleDef[],
  first: number,
  rIdx: number,
  fold: boolean,
): void {
  addCand(cands, rules, first, rIdx);
  if (fold) {
    if (first >= 65 && first <= 90) addCand(cands, rules, first + 32, rIdx);
    else if (first >= 97 && first <= 122) addCand(cands, rules, first - 32, rIdx);
  }
}

export function registerRuleCands(
  cands: number[][],
  rules: readonly RuleDef[],
  r: RuleDef,
  rIdx: number,
): void {
  switch (r.op) {
    case VMOp.Lit:
      for (const s of r.lits) {
        if (s.length > 0) {
          addLitCand(
            cands,
            rules,
            s.charCodeAt(0) & 0xff,
            rIdx,
            !!r.caseInsensitive,
          );
        }
      }
      break;
    case VMOp.Word:
      forEachRangeMaskByte(r.startMask, (b) => addCand(cands, rules, b, rIdx));
      break;
    case VMOp.Number:
      if (r.dotLeading) {
        addCand(cands, rules, 46, rIdx);
      } else {
        for (let b = 48; b <= 57; b++) addCand(cands, rules, b, rIdx);
      }
      break;
    case VMOp.Quoted:
      if (r.prefix && r.prefix.length > 0) {
        addLitCand(
          cands,
          rules,
          r.prefix.charCodeAt(0) & 0xff,
          rIdx,
          !!r.prefixFold,
        );
      } else {
        addCand(cands, rules, r.quoteByte, rIdx);
      }
      break;
    case VMOp.Comment:
      if (r.block) {
        if (r.open && r.open.length > 0) {
          addCand(cands, rules, r.open.charCodeAt(0) & 0xff, rIdx);
        }
      } else {
        for (const s of r.lits ?? []) {
          if (s.length > 0) addCand(cands, rules, s.charCodeAt(0) & 0xff, rIdx);
        }
      }
      break;
    case VMOp.Pat:
      forEachRangeMaskByte(r.firstMask, (b) => addCand(cands, rules, b, rIdx));
      break;
  }
}

export function isFastIdentRule(r: RuleDef): boolean {
  return (
    r.op === VMOp.Word &&
    !r.atLineStart &&
    !r.prevMask &&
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

function singleByteMask(b: number): ByteMask {
  const m = new Uint8Array(256);
  m[b & 0xff] = 1;
  return m;
}

function hasAnyByte(m: ByteMask): boolean {
  for (let i = 0; i < 256; i++) {
    if (m[i]) return true;
  }
  return false;
}

function patSecondBytes(node: PatNode, b: number): ByteMask | null {
  if (node.p === "token" || node.p === "embedBody") {
    return patSecondBytes(node.body, b);
  }
  if (node.p === "seq") {
    const items: PatNode[] = [];
    flattenSeq(node, items);
    if (items.length === 0) return null;
    const first = items[0]!;
    if (first.p === "lit" && !first.fold && first.s.length > 0) {
      if ((first.s.charCodeAt(0) & 0xff) !== b) return new Uint8Array(256);
      if (first.s.length >= 2) return singleByteMask(first.s.charCodeAt(1));
      const second = items[1];
      if (!second) return null;
      if (second.p === "lit" && !second.fold && second.s.length > 0) {
        return singleByteMask(second.s.charCodeAt(0));
      }
      if (second.p === "span" && (second.min ?? 0) >= 1) {
        return byteMaskFromRangeMask(second.mask);
      }
      if (second.p === "cls") {
        return byteMaskFromRangeMask(second.mask);
      }
      return null;
    }
    if (first.p === "choice") {
      const out = new Uint8Array(256);
      for (const alt of first.alts) {
        const sub = patSecondBytes(
          { p: "seq", items: [alt, ...items.slice(1)] },
          b,
        );
        if (sub === null) return null;
        unionByteMask(out, sub);
      }
      return out;
    }
    return null;
  }
  if (node.p === "choice") {
    const out = new Uint8Array(256);
    for (const alt of node.alts) {
      const sub = patSecondBytes(alt, b);
      if (sub === null) return null;
      unionByteMask(out, sub);
    }
    return out;
  }
  return null;
}

function ruleSecondBytes(r: RuleDef, b: number): ByteMask | null {
  if (r.atLineStart || r.prevMask) return null;
  const out = new Uint8Array(256);
  const addSecondByte = (c: number, fold: boolean): void => {
    out[c & 0xff] = 1;
    if (fold) {
      if (c >= 65 && c <= 90) out[c + 32] = 1;
      else if (c >= 97 && c <= 122) out[c - 32] = 1;
    }
  };
  const sameByte = (a: number, c: number, fold: boolean): boolean => {
    if (a === c) return true;
    if (!fold) return false;
    return (a | 32) === (c | 32) && (a | 32) >= 97 && (a | 32) <= 122;
  };
  if (r.op === VMOp.Lit) {
    if (r.requireSpaceAfter) return null;
    const fold = !!r.caseInsensitive;
    for (const s of r.lits) {
      if (s.length === 0 || !sameByte(s.charCodeAt(0) & 0xff, b, fold)) continue;
      if (s.length >= 2) {
        addSecondByte(s.charCodeAt(1) & 0xff, fold);
      } else if (r.nextMask) {
        forEachRangeMaskByte(r.nextMask, (nb) => {
          out[nb] = 1;
        });
      } else {
        return null;
      }
    }
    return hasAnyByte(out) ? out : null;
  }
  if (r.op === VMOp.Number) {
    if (r.dotLeading && b === 46) {
      out.fill(1, 48, 58);
      return out;
    }
    return null;
  }
  if (r.op === VMOp.Quoted) {
    const fold = !!r.prefixFold;
    if (
      !r.prefix ||
      r.prefix.length === 0 ||
      !sameByte(r.prefix.charCodeAt(0) & 0xff, b, fold)
    ) {
      return null;
    }
    if (r.prefix.length >= 2) {
      addSecondByte(r.prefix.charCodeAt(1) & 0xff, fold);
    } else {
      out[r.quoteByte & 0xff] = 1;
    }
    return out;
  }
  if (r.op === VMOp.Comment) {
    if (r.block) {
      if (!r.open || r.open.length < 2 || (r.open.charCodeAt(0) & 0xff) !== b) {
        return null;
      }
      out[r.open.charCodeAt(1) & 0xff] = 1;
      return out;
    }
    for (const s of r.lits ?? []) {
      if (s.length === 0 || (s.charCodeAt(0) & 0xff) !== b) continue;
      if (s.length < 2) return null;
      out[s.charCodeAt(1) & 0xff] = 1;
    }
    return hasAnyByte(out) ? out : null;
  }
  if (r.op === VMOp.Pat) {
    const sub = patSecondBytes(r.node, b);
    return sub && hasAnyByte(sub) ? sub : null;
  }
  return null;
}

export function collectIdentGuard(
  b: number,
  cs: readonly number[],
  rules: readonly RuleDef[],
  fastIdentIdx: number,
  guardBytes: ByteMask,
): boolean {
  if (
    fastIdentIdx < 0 ||
    cs.length < 2 ||
    cs[cs.length - 1] !== fastIdentIdx
  ) {
    return false;
  }
  const local = new Uint8Array(256);
  for (let i = 0; i < cs.length - 1; i++) {
    const sub = ruleSecondBytes(rules[cs[i]!]!, b);
    if (sub === null) return false;
    unionByteMask(local, sub);
  }
  unionByteMask(guardBytes, local);
  return true;
}

export interface LitGuardSlot {
  readonly byte: number;
  readonly mask: RangeMask;
  readonly chainIdx: number;
  readonly emit: number;
  readonly trans: number[];
}

export function collectLitGuard(
  b: number,
  cs: readonly number[],
  rules: readonly RuleDef[],
): { mask: RangeMask; emit: number; transSpec: TransSpec | undefined } | null {
  if (cs.length < 2) return null;
  const last = rules[cs[cs.length - 1]!]!;
  if (
    last.op !== VMOp.Lit ||
    last.atLineStart ||
    last.prevMask ||
    last.caseInsensitive ||
    last.requireSpaceAfter ||
    last.nextMask ||
    !canEmitSingle(last.lits, b)
  ) {
    return null;
  }
  const local = new Uint8Array(256);
  for (let i = 0; i < cs.length - 1; i++) {
    const sub = ruleSecondBytes(rules[cs[i]!]!, b);
    if (sub === null) return null;
    unionByteMask(local, sub);
  }
  return {
    mask: rangeMaskFromMask(local),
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
  readonly numSuffix: NumSuffixDef | undefined;
  readonly fastIdentIdx: number;
  readonly identGuardMask: RangeMask | undefined;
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
