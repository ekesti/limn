import {
  collectPatBindings,
  type LangGroup,
  type PatNode,
  type RangeMask,
} from "../ir.ts";
import { compilePat, type PatCompileCtx } from "./pat.ts";

export interface EncodedPool {
  readonly id: string;
  readonly featureGroups: readonly LangGroup[];
  readonly strings: readonly string[];
  readonly masks: readonly RangeMask[];
  readonly patCode: readonly number[];
}

export class PoolOverflowError extends Error {}

export interface PoolSnapshot {
  readonly stringsLen: number;
  readonly masksLen: number;
  readonly patCodeLen: number;
  readonly patKeys: readonly string[];
}

export interface PoolBuilder {
  readonly id: string;
  readonly featureGroups: readonly LangGroup[];
  readonly strings: string[];
  readonly masks: RangeMask[];
  readonly patCode: number[];
  snapshot(): PoolSnapshot;
  restore(snap: PoolSnapshot): void;
  strIdx(s: string): number;
  maskIdx(m: RangeMask): number;
  patOff(
    node: PatNode,
    embedIdx: (name: string) => number,
    resolveModeIdx: (name: string) => number,
  ): number;
}

export function createPoolBuilder(
  id: string,
  featureGroups: readonly LangGroup[],
  inlinePat2?: ReadonlySet<string>,
): PoolBuilder {
  const strings: string[] = [];
  const strMap = new Map<string, number>();
  const masks: RangeMask[] = [];
  const maskMap = new Map<RangeMask, number>();
  const patCode: number[] = [];
  const patMap = new Map<string, number>();

  const strIdx = (s: string): number => {
    let idx = strMap.get(s);
    if (idx === undefined) {
      idx = strings.length;
      if (idx > 254) throw new PoolOverflowError(`pool ${id}: string pool > 254`);
      strings.push(s);
      strMap.set(s, idx);
    }
    return idx;
  };

  const maskIdx = (m: RangeMask): number => {
    let idx = maskMap.get(m);
    if (idx === undefined) {
      idx = masks.length;
      if (idx > 254) throw new PoolOverflowError(`pool ${id}: mask pool > 254`);
      masks.push(m);
      maskMap.set(m, idx);
    }
    return idx;
  };

  const patOff = (
    node: PatNode,
    embedIdx: (name: string) => number,
    resolveModeIdx: (name: string) => number,
  ): number => {
    const { direct, selfModes } = collectPatBindings(node);
    const directSig = direct.map((n) => `e:${n}=${embedIdx(n)}`).join(",");
    const selfSig = selfModes.map((n) => `m:${n}=${resolveModeIdx(n)}`).join(",");
    const sig = directSig && selfSig ? `${directSig};${selfSig}` : directSig || selfSig;
    const key = sig ? `${JSON.stringify(node)}|${sig}` : JSON.stringify(node);
    let off = patMap.get(key);
    if (off === undefined) {
      const patCtx: PatCompileCtx = {
        strIdx,
        maskIdx,
        embedIdx,
        modeIdx: resolveModeIdx,
        subPatOff: (sub) => patOff(sub, embedIdx, resolveModeIdx),
        inlinePat2,
        buf: patCode,
      };
      off = compilePat(node, patCtx);
      if (off > 0xffff) throw new PoolOverflowError(`pool ${id}: patCode offset > 65535`);
      patMap.set(key, off);
    }
    return off;
  };

  const snapshot = (): PoolSnapshot => ({
    stringsLen: strings.length,
    masksLen: masks.length,
    patCodeLen: patCode.length,
    patKeys: [...patMap.keys()],
  });

  const restore = (snap: PoolSnapshot): void => {
    while (strings.length > snap.stringsLen) {
      strMap.delete(strings.pop()!);
    }
    while (masks.length > snap.masksLen) {
      maskMap.delete(masks.pop()!);
    }
    patCode.length = snap.patCodeLen;
    if (patMap.size > snap.patKeys.length) {
      const keep = new Set(snap.patKeys);
      for (const k of patMap.keys()) {
        if (!keep.has(k)) patMap.delete(k);
      }
    }
  };

  return {
    id,
    featureGroups,
    strings,
    masks,
    patCode,
    snapshot,
    restore,
    strIdx,
    maskIdx,
    patOff,
  };
}

export function toEncodedPool(pool: PoolBuilder): EncodedPool {
  return {
    id: pool.id,
    featureGroups: pool.featureGroups,
    strings: pool.strings,
    masks: pool.masks,
    patCode: pool.patCode,
  };
}
