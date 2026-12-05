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
  readonly ruleCode: readonly number[];
}

export interface SharedRuleCandidate {
  readonly matcherKey: string;
  readonly matcherBytes: readonly number[];
}

export interface PoolBuilder {
  readonly id: string;
  readonly featureGroups: readonly LangGroup[];
  readonly strings: string[];
  readonly masks: RangeMask[];
  readonly patCode: number[];
  readonly ruleCode: number[];
  strIdx(s: string): number;
  maskIdx(m: RangeMask): number;
  patOff(
    node: PatNode,
    embedIdx: (name: string) => number,
    resolveModeIdx: (name: string) => number,
  ): number;
  clone(): PoolBuilder;
}

export function createPoolBuilder(
  id: string,
  featureGroups: readonly LangGroup[],
  seed?: {
    readonly strings: readonly string[];
    readonly masks: readonly RangeMask[];
    readonly patCode: readonly number[];
    readonly patMap: ReadonlyMap<string, number>;
  },
): PoolBuilder {
  const strings: string[] = seed ? [...seed.strings] : [];
  const strMap = new Map<string, number>(strings.map((s, i) => [s, i]));
  const masks: RangeMask[] = seed ? [...seed.masks] : [];
  const maskMap = new Map<RangeMask, number>(masks.map((m, i) => [m, i]));
  const patCode: number[] = seed ? [...seed.patCode] : [];
  const patMap = new Map<string, number>(seed?.patMap);
  const ruleCode: number[] = [];

  const strIdx = (s: string): number => {
    let idx = strMap.get(s);
    if (idx === undefined) {
      idx = strings.length;
      if (idx > 254) throw new Error(`pool ${id}: string pool > 254`);
      strings.push(s);
      strMap.set(s, idx);
    }
    return idx;
  };

  const maskIdx = (m: RangeMask): number => {
    let idx = maskMap.get(m);
    if (idx === undefined) {
      idx = masks.length;
      if (idx > 254) throw new Error(`pool ${id}: mask pool > 254`);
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
        buf: patCode,
      };
      off = compilePat(node, patCtx);
      if (off > 0xffff) throw new Error(`pool ${id}: patCode offset > 65535`);
      patMap.set(key, off);
    }
    return off;
  };

  return {
    id,
    featureGroups,
    strings,
    masks,
    patCode,
    ruleCode,
    strIdx,
    maskIdx,
    patOff,
    clone: () =>
      createPoolBuilder(id, featureGroups, {
        strings,
        masks,
        patCode,
        patMap,
      }),
  };
}

/**
 * Interns rule matchers that repeat across languages in the same pool when
 * sharing (`SharedRef`, 3 bytes per ref) saves net bytecode bytes.
 */
export function internSharedRules(
  pool: PoolBuilder,
  ruleLists: ReadonlyArray<readonly SharedRuleCandidate[]>,
): Map<string, number> {
  const counts = new Map<string, { count: number; bytes: readonly number[] }>();
  for (const rules of ruleLists) {
    for (const r of rules) {
      const cur = counts.get(r.matcherKey);
      if (cur) cur.count++;
      else counts.set(r.matcherKey, { count: 1, bytes: r.matcherBytes });
    }
  }

  const sharedOff = new Map<string, number>();
  for (const [key, { count, bytes }] of counts) {
    // Sharing saves bytes when count * bytes.length > bytes.length + count * 3.
    if (count >= 2 && bytes.length * (count - 1) > count * 3) {
      const off = pool.ruleCode.length;
      if (off > 0xffff) throw new Error(`pool ${pool.id}: ruleCode offset > 65535`);
      sharedOff.set(key, off);
      pool.ruleCode.push(...bytes);
    }
  }
  return sharedOff;
}

export function toEncodedPool(pool: PoolBuilder): EncodedPool {
  return {
    id: pool.id,
    featureGroups: pool.featureGroups,
    strings: pool.strings,
    masks: pool.masks,
    patCode: pool.patCode,
    ruleCode: pool.ruleCode,
  };
}
