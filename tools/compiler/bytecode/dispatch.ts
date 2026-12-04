import {
  type ByteMask,
  byteMaskFromRangeMask,
  emptyByteMask,
  forEachFoldByte,
  forEachRangeMaskByte,
  hasAnyByte,
  type RangeMask,
  rangeMaskFromMask,
  sameByte,
  singleByteMask,
  unionByteMask,
} from "../../../syntax/mask.ts";
import {
  type LangSpec,
  type NumSuffixDef,
  type PatNode,
  type RuleDef,
  TOKEN_KIND_ID,
  type TransSpec,
} from "../ir.ts";
import {
  MAX_DIRECT_RULES,
  MAX_EMIT_TRANS_SLOTS,
  VMAct,
  VMOp,
  VMQuotedEsc,
  VMTransOp,
} from "../vm-format.ts";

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

/**
 * Splits a multi-literal `VMOp.Lit` rule containing multi-byte strings into
 * per-first-byte buckets so unrelated literals don't share candidate chains.
 */
export function expandLitRule(r: RuleDef): RuleDef[] {
  if (r.op !== VMOp.Lit || r.lits.length <= 1) return [r];
  if (r.lits.every((s) => s.length === 1)) return [r];
  const groups = new Map<number, string[]>();
  const order: number[] = [];
  for (const s of r.lits) {
    if (s.length === 0) continue;
    let key = s.charCodeAt(0);
    if (r.caseInsensitive && key >= 65 && key <= 90) key += 32;
    let arr = groups.get(key);
    if (!arr) {
      arr = [];
      groups.set(key, arr);
      order.push(key);
    }
    arr.push(s);
  }
  if (order.length <= 1) return [r];
  return order.map((k) => ({ ...r, lits: groups.get(k)! }));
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
  forEachFoldByte(first, fold, (b) => addCand(cands, rules, b, rIdx));
}

function registerRuleCands(
  cands: number[][],
  rules: readonly RuleDef[],
  r: RuleDef,
  rIdx: number,
): void {
  switch (r.op) {
    case VMOp.Lit:
      for (const s of r.lits) {
        if (s.length > 0) {
          addLitCand(cands, rules, s.charCodeAt(0), rIdx, !!r.caseInsensitive);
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
        addLitCand(cands, rules, r.prefix.charCodeAt(0), rIdx, !!r.prefixFold);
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

function isFastIdentRule(r: RuleDef): boolean {
  return (
    r.op === VMOp.Word &&
    !r.atLineStart &&
    !r.prevMask &&
    !r.requireTableHit
  );
}

function canEmitSingle(lits: readonly string[], b: number): boolean {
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
      if ((first.s.charCodeAt(0) & 0xff) !== b) return emptyByteMask();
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
      const out = emptyByteMask();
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
    const out = emptyByteMask();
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
  const out = emptyByteMask();
  if (r.op === VMOp.Lit) {
    if (r.requireSpaceAfter) return null;
    const fold = !!r.caseInsensitive;
    for (const s of r.lits) {
      if (s.length === 0 || !sameByte(s.charCodeAt(0) & 0xff, b, fold)) continue;
      if (s.length >= 2) {
        forEachFoldByte(s.charCodeAt(1), fold, (c) => {
          out[c] = 1;
        });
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
      forEachFoldByte(r.prefix.charCodeAt(1), fold, (c) => {
        out[c] = 1;
      });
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

function collectIdentGuard(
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
  const local = emptyByteMask();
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

function collectLitGuard(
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
  const local = emptyByteMask();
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

/**
 * Compiles every mode's 256-entry dispatch table and specialized fast paths
 * (`IdentSimple`, `IdentFast`, `IdentGuard`, `LitGuard`, `NumberFast`, `QuotedFast`,
 * `EmitSingle`, `EmitTrans`, `Direct`, and candidate chains).
 */
export function compileModes(
  lang: LangSpec,
  modeIdx: ReadonlyMap<string, number>,
  rawPool: readonly RuleDef[],
  modeRuleIds: readonly (readonly number[])[],
): {
  readonly compiledModes: CompiledModeIR[];
  readonly referencedRules: Set<number>;
} {
  const compiledModes: CompiledModeIR[] = [];
  const referencedRules = new Set<number>();

  for (let mi = 0; mi < lang.modes.length; mi++) {
    const m = lang.modes[mi]!;
    const rIds = modeRuleIds[mi]!;
    const cands: number[][] = Array.from({ length: 256 }, () => []);
    for (const rIdx of rIds) registerRuleCands(cands, rawPool, rawPool[rIdx]!, rIdx);

    let fastIdentIdx = -1;
    for (let b = 0; b < 256; b++) {
      const cs = cands[b]!;
      if (cs.length === 1 && isFastIdentRule(rawPool[cs[0]!]!)) {
        fastIdentIdx = cs[0]!;
        break;
      }
    }
    const fastIdentRule = fastIdentIdx >= 0 ? rawPool[fastIdentIdx]! : undefined;
    const fastIdentSimple =
      fastIdentRule !== undefined &&
      fastIdentRule.op === VMOp.Word &&
      (!fastIdentRule.checks || fastIdentRule.checks.length === 0) &&
      (!fastIdentRule.fallbackKind || fastIdentRule.fallbackKind === "plain") &&
      (!fastIdentRule.trans || fastIdentRule.trans.op === "stay") &&
      (!fastIdentRule.kindTrans || fastIdentRule.kindTrans.trans.op === "stay");

    const skipSpaces = !!m.skipSpaces;
    const defaultKind = TOKEN_KIND_ID[m.defaultKind ?? "plain"];
    const newlineTrans = encodeTrans(m.newlineTrans, modeIdx);
    const defaultTrans = encodeTrans(m.defaultTrans, modeIdx);
    let numTrans = [VMTransOp.Stay];
    let numSuffix: NumSuffixDef | undefined;
    const mergeWSNL =
      skipSpaces &&
      cands[10]!.length === 0 &&
      newlineTrans[0] === VMTransOp.Stay;

    const fastQuoted: number[] = [];
    const singleLits: SingleLitSlot[] = [];
    const chains: number[][] = [];
    const chainMap = new Map<string, number>();
    const internChain = (cs: readonly number[]): number => {
      const key = cs.join(",");
      let idx = chainMap.get(key);
      if (idx === undefined) {
        idx = chains.length;
        if (idx >= 256 - VMAct.ChainBase) {
          throw new Error(
            `${lang.name}.${m.name}: chain count > ${256 - VMAct.ChainBase}`,
          );
        }
        chains.push([...cs]);
        chainMap.set(key, idx);
      }
      return idx;
    };

    const guardBytes = emptyByteMask();
    const guardEntries: Array<readonly [number, number]> = [];
    const litGuards: LitGuardSlot[] = [];
    const directRules = new Map<number, number>();
    const action = new Uint8Array(256);

    for (let b = 0; b < 256; b++) {
      const cs = cands[b]!;
      if (cs.length === 0) {
        if (b === 10) {
          if (mergeWSNL) action[b] = VMAct.SkipWSNL;
          else if (
            newlineTrans[0] === VMTransOp.Stay &&
            defaultKind !== 0 &&
            defaultTrans[0] === VMTransOp.Stay
          ) {
            action[b] = VMAct.DefaultRun;
          } else {
            action[b] = VMAct.Newline;
          }
        } else if (skipSpaces && (b === 32 || b === 9 || b === 13)) {
          action[b] = mergeWSNL ? VMAct.SkipWSNL : VMAct.SkipWS;
        } else if (
          defaultTrans[0] === VMTransOp.PopReconsume ||
          defaultTrans[0] === VMTransOp.SetReconsume
        ) {
          action[b] = VMAct.PopReconsume;
        } else {
          action[b] = VMAct.DefaultRun;
        }
      } else if (cs.length === 1) {
        const rIdx = cs[0]!;
        const r = rawPool[rIdx]!;
        if (rIdx === fastIdentIdx) {
          action[b] = fastIdentSimple ? VMAct.IdentSimple : VMAct.IdentFast;
          referencedRules.add(rIdx);
        } else if (
          r.op === VMOp.Number &&
          !r.dotLeading &&
          !r.atLineStart &&
          !r.prevMask
        ) {
          numTrans = encodeTrans(r.trans, modeIdx);
          numSuffix = r.suffix;
          action[b] = VMAct.NumberFast;
        } else if (
          r.op === VMOp.Quoted &&
          !r.atLineStart &&
          !r.prevMask &&
          !r.triple &&
          !r.prefix &&
          r.escape !== VMQuotedEsc.Doubled &&
          (fastQuoted.length < 2 || fastQuoted.includes(rIdx))
        ) {
          let slot = fastQuoted.indexOf(rIdx);
          if (slot < 0) {
            slot = fastQuoted.length;
            fastQuoted.push(rIdx);
          }
          referencedRules.add(rIdx);
          action[b] = VMAct.QuotedFast0 + slot;
        } else if (
          r.op === VMOp.Lit &&
          !r.atLineStart &&
          !r.prevMask &&
          (!r.trans || r.trans.op === "stay") &&
          !r.caseInsensitive &&
          !r.requireSpaceAfter &&
          !r.nextMask &&
          r.emit &&
          r.emit !== "plain" &&
          canEmitSingle(r.lits, b)
        ) {
          action[b] = VMAct.EmitSingleBase + TOKEN_KIND_ID[r.emit];
        } else if (
          r.op === VMOp.Lit &&
          !r.atLineStart &&
          !r.prevMask &&
          !r.caseInsensitive &&
          !r.requireSpaceAfter &&
          !r.nextMask &&
          canEmitSingle(r.lits, b) &&
          singleLits.length < MAX_EMIT_TRANS_SLOTS
        ) {
          const emit = TOKEN_KIND_ID[r.emit ?? "plain"];
          const trBytes = encodeTrans(r.trans, modeIdx);
          const key = `${emit}:${trBytes.join(",")}`;
          let slot = singleLits.findIndex(
            (s) => `${s.emit}:${s.trans.join(",")}` === key,
          );
          if (slot < 0) {
            slot = singleLits.length;
            singleLits.push({ emit, trans: trBytes });
          }
          action[b] = VMAct.EmitTransBase + slot;
        } else {
          referencedRules.add(rIdx);
          directRules.set(b, rIdx);
          action[b] = VMAct.DirectBase;
        }
      } else {
        if (collectIdentGuard(b, cs, rawPool, fastIdentIdx, guardBytes)) {
          for (const id of cs) referencedRules.add(id);
          guardEntries.push([b, internChain(cs)]);
          action[b] = VMAct.IdentGuard;
        } else {
          const lg = collectLitGuard(b, cs, rawPool);
          if (lg !== null) {
            const prefix = cs.slice(0, -1);
            for (const id of prefix) referencedRules.add(id);
            litGuards.push({
              byte: b,
              mask: lg.mask,
              chainIdx: internChain(prefix),
              emit: lg.emit,
              trans: encodeTrans(lg.transSpec, modeIdx),
            });
            action[b] = VMAct.LitGuard;
          } else {
            for (const id of cs) referencedRules.add(id);
            action[b] = VMAct.ChainBase + internChain(cs);
          }
        }
      }
    }

    const identGuardMask =
      guardEntries.length > 0 ? rangeMaskFromMask(guardBytes) : undefined;

    compiledModes.push({
      defaultKind,
      newlineTrans,
      defaultTrans,
      numTrans,
      numSuffix,
      fastIdentIdx,
      identGuardMask,
      guardEntries,
      litGuards,
      fastQuoted,
      singleLits,
      chains,
      directRules,
      action,
    });
  }

  return { compiledModes, referencedRules };
}

/**
 * Remaps mode chain/quoted/direct rule indices after unreferenced rules are pruned,
 * assigning `DirectBase` or spilling to a 1-element chain when index >= `MAX_DIRECT_RULES`.
 */
export function remapCompiledModes(
  lang: LangSpec,
  compiledModes: readonly CompiledModeIR[],
  oldToNew: ReadonlyMap<number, number>,
): void {
  for (let mi = 0; mi < lang.modes.length; mi++) {
    const cm = compiledModes[mi]!;
    const mName = lang.modes[mi]!.name;

    const chainMap = new Map<string, number>();
    cm.chains.forEach((ch, idx) => {
      for (let k = 0; k < ch.length; k++) ch[k] = oldToNew.get(ch[k]!)!;
      chainMap.set(ch.join(","), idx);
    });
    for (let k = 0; k < cm.fastQuoted.length; k++) {
      cm.fastQuoted[k] = oldToNew.get(cm.fastQuoted[k]!)!;
    }
    for (const [b, oldIdx] of cm.directRules) {
      const newIdx = oldToNew.get(oldIdx)!;
      if (newIdx < MAX_DIRECT_RULES) {
        cm.action[b] = VMAct.DirectBase + newIdx;
      } else {
        const key = String(newIdx);
        let cIdx = chainMap.get(key);
        if (cIdx === undefined) {
          cIdx = cm.chains.length;
          if (cIdx >= 256 - VMAct.ChainBase) {
            throw new Error(
              `${lang.name}.${mName}: chain count > ${256 - VMAct.ChainBase}`,
            );
          }
          cm.chains.push([newIdx]);
          chainMap.set(key, cIdx);
        }
        cm.action[b] = VMAct.ChainBase + cIdx;
      }
    }
  }
}

function rleEncode256(action: Uint8Array): number[] {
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

/** Encodes a mode's 256-byte action table using RLE or delta against an earlier mode. */
export function encodeModeActionTable(
  compiledModes: readonly CompiledModeIR[],
  mi: number,
): number[] {
  const action = compiledModes[mi]!.action;
  const rle = rleEncode256(action);
  let bestDelta: number[] | null = null;
  let bestLen = rle.length;
  for (let bi = 0; bi < mi; bi++) {
    const baseAct = compiledModes[bi]!.action;
    let diffCount = 0;
    for (let b = 0; b < 256; b++) {
      if (action[b] !== baseAct[b]) diffCount++;
    }
    if (diffCount <= 255 && 3 + diffCount * 2 < bestLen) {
      bestLen = 3 + diffCount * 2;
      const delta: number[] = [0, bi, diffCount];
      for (let b = 0; b < 256; b++) {
        if (action[b] !== baseAct[b]) delta.push(b, action[b]!);
      }
      bestDelta = delta;
    }
  }
  return bestDelta ?? rle;
}
