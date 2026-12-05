import type { LangGroup, LangSpec, ModeDef, PatNode } from "../ir.ts";
import { VMAct } from "../vm-format.ts";
import {
  alignCompiledModes,
  type CompiledModeIR,
  remapCompiledModes,
} from "./dispatch.ts";
import {
  collectLangEmbeds,
  compileRawRules,
  type EncodedRuleEntry,
  encodeRuleBytes,
  encodeRuleEntry,
  encodeSingleMode,
  modeGuardKey,
  type PreparedLang,
} from "./encode.ts";
import type { PoolBuilder } from "./pool.ts";

export interface PreparedDeltaLang {
  readonly spec: LangSpec;
  readonly parent: PreparedLang;
  readonly poolId: string;
  readonly featureGroups: readonly LangGroup[];
  readonly embeds: readonly string[];
  readonly modeIdx: ReadonlyMap<string, number>;
  readonly numRules: number;
  readonly numModes: number;
  readonly rulePatches: readonly (readonly [idx: number, rule: EncodedRuleEntry])[];
  readonly compiledModes: readonly (CompiledModeIR | undefined)[];
}

function ruleFullKey(r: EncodedRuleEntry): string {
  return `${r.matcherKey}|${r.transBytes ? r.transBytes.join(".") : ""}`;
}

function isSupersetGroups(
  parent: readonly LangGroup[],
  child: readonly LangGroup[],
): boolean {
  return child.every((g) => parent.includes(g));
}

function modesEqual(
  a: CompiledModeIR,
  b: CompiledModeIR,
  pool: PoolBuilder,
  patOffA: (node: PatNode) => number,
  patOffB: (node: PatNode) => number,
): boolean {
  if (
    a.defaultKind !== b.defaultKind ||
    a.fastIdentIdx !== b.fastIdentIdx ||
    a.identGuardMask !== b.identGuardMask ||
    a.newlineTrans.join(".") !== b.newlineTrans.join(".") ||
    a.defaultTrans.join(".") !== b.defaultTrans.join(".") ||
    a.numTrans.join(".") !== b.numTrans.join(".") ||
    Boolean(a.numSuffix) !== Boolean(b.numSuffix)
  ) {
    return false;
  }
  if (a.numSuffix && b.numSuffix) {
    if (
      a.numSuffix.guardMask !== b.numSuffix.guardMask ||
      patOffA(a.numSuffix.node) !== patOffB(b.numSuffix.node)
    ) {
      return false;
    }
  }
  if (
    a.fastQuoted.length !== b.fastQuoted.length ||
    !a.fastQuoted.every((v, i) => v === b.fastQuoted[i]) ||
    modeGuardKey(a, pool) !== modeGuardKey(b, pool) ||
    a.singleLits.length !== b.singleLits.length ||
    !a.singleLits.every(
      (sa, i) =>
        sa.emit === b.singleLits[i]!.emit &&
        sa.trans.join(".") === b.singleLits[i]!.trans.join("."),
    ) ||
    a.chains.length !== b.chains.length ||
    !a.chains.every((ch, i) => ch.join(".") === b.chains[i]!.join("."))
  ) {
    return false;
  }
  for (let i = 0; i < 256; i++) {
    if (a.action[i] !== b.action[i]) return false;
  }
  return true;
}

function prepareDeltaLang(
  lang: LangSpec,
  parent: PreparedLang,
  pool: PoolBuilder,
  featureGroups: readonly LangGroup[],
): PreparedDeltaLang | null {
  // Align embeds: parent embeds must be a prefix of child embeds.
  const childRawEmbeds = collectLangEmbeds(lang);
  for (const pe of parent.embeds) {
    if (!childRawEmbeds.includes(pe)) return null;
  }
  const embeds: string[] = [...parent.embeds];
  const embedMap = new Map<string, number>();
  embeds.forEach((e, i) => embedMap.set(e, i));
  for (const ce of childRawEmbeds) {
    if (!embedMap.has(ce)) {
      embedMap.set(ce, embeds.length);
      embeds.push(ce);
    }
  }
  if (embeds.length > 254) return null;

  // Align child modes to parent mode indices by name (gaps stay unpatched).
  const childByName = new Map(lang.modes.map((m) => [m.name, m]));
  const alignedModes: ModeDef[] = [];
  const isGap: boolean[] = [];
  const placed = new Set<string>();
  for (const pm of parent.spec.modes) {
    const cm = childByName.get(pm.name);
    if (cm) {
      alignedModes.push(cm);
      isGap.push(false);
      placed.add(pm.name);
    } else {
      alignedModes.push({ name: `__gap_${alignedModes.length}`, rules: [] });
      isGap.push(true);
    }
  }
  for (const m of lang.modes) {
    if (!placed.has(m.name)) {
      alignedModes.push(m);
      isGap.push(false);
    }
  }
  if (alignedModes.length > 128) return null;

  const alignedSpec: LangSpec = { ...lang, modes: alignedModes };
  const modeIdx = new Map(alignedModes.map((m, i) => [m.name, i]));
  const { rawPool, compiledModes: rawCompiledModes, referencedRules } =
    compileRawRules(alignedSpec, modeIdx);

  const patOff = (node: PatNode): number =>
    pool.patOff(
      node,
      (name) => embedMap.get(name)!,
      (name) => modeIdx.get(name)!,
    );

  const refOldIds: number[] = [];
  const refEncoded: EncodedRuleEntry[] = [];
  for (let i = 0; i < rawPool.length; i++) {
    if (!referencedRules.has(i)) continue;
    refOldIds.push(i);
    refEncoded.push(encodeRuleEntry(rawPool[i]!, pool, modeIdx, patOff));
  }

  const parentByKey = new Map<string, number[]>();
  parent.rules.forEach((r, idx) => {
    const k = ruleFullKey(r);
    const list = parentByKey.get(k);
    if (list) list.push(idx);
    else parentByKey.set(k, [idx]);
  });

  const claimedParentSlots = new Set<number>();
  const oldToNew = new Map<number, number>();
  const unmatchedRefIndices: number[] = [];

  // Pass 1: exact rule matches reuse their parent slot (0 patch bytes).
  for (let ri = 0; ri < refOldIds.length; ri++) {
    const slot = parentByKey
      .get(ruleFullKey(refEncoded[ri]!))
      ?.find((s) => !claimedParentSlots.has(s));
    if (slot !== undefined) {
      claimedParentSlots.add(slot);
      oldToNew.set(refOldIds[ri]!, slot);
    } else {
      unmatchedRefIndices.push(ri);
    }
  }

  // Pass 2: same-op in-place replacement of unclaimed parent fastIdent/direct slots
  // so modes whose only change is a patched rule stay identical to parent.
  const preferredParentSlot = new Map<number, number>();
  for (let mi = 0; mi < parent.compiledModes.length; mi++) {
    if (isGap[mi]) continue;
    const cm = rawCompiledModes[mi]!;
    const pm = parent.compiledModes[mi]!;
    if (
      cm.fastIdentIdx >= 0 &&
      pm.fastIdentIdx >= 0 &&
      !oldToNew.has(cm.fastIdentIdx) &&
      !preferredParentSlot.has(cm.fastIdentIdx)
    ) {
      preferredParentSlot.set(cm.fastIdentIdx, pm.fastIdentIdx);
    }
    for (const [b, oldId] of cm.directRules) {
      if (oldToNew.has(oldId) || preferredParentSlot.has(oldId)) continue;
      const pAct = pm.action[b]!;
      if (pAct >= VMAct.DirectBase && pAct < VMAct.ChainBase) {
        preferredParentSlot.set(oldId, pAct - VMAct.DirectBase);
      }
    }
  }

  const rulePatches: [number, EncodedRuleEntry][] = [];
  let nextSlot = parent.rules.length;
  const stillUnmatched: number[] = [];

  for (const ri of unmatchedRefIndices) {
    const oldId = refOldIds[ri]!;
    const entry = refEncoded[ri]!;
    const pref = preferredParentSlot.get(oldId);
    if (
      pref !== undefined &&
      !claimedParentSlots.has(pref) &&
      parent.rules[pref]!.op === entry.op
    ) {
      claimedParentSlots.add(pref);
      oldToNew.set(oldId, pref);
      rulePatches.push([pref, entry]);
    } else {
      stillUnmatched.push(ri);
    }
  }

  // Pass 3: append remaining new rules after parent.rules.
  for (const ri of stillUnmatched) {
    const slot = nextSlot++;
    if (slot > 254) return null;
    oldToNew.set(refOldIds[ri]!, slot);
    rulePatches.push([slot, refEncoded[ri]!]);
  }

  remapCompiledModes(alignedSpec, rawCompiledModes, oldToNew);
  const compiledModes: (CompiledModeIR | undefined)[] = rawCompiledModes.map(
    (cm, mi) => (isGap[mi] ? undefined : cm),
  );
  alignCompiledModes(compiledModes, parent.compiledModes);

  return {
    spec: lang,
    parent,
    poolId: pool.id,
    featureGroups,
    embeds,
    modeIdx,
    numRules: nextSlot,
    numModes: alignedModes.length,
    rulePatches,
    compiledModes,
  };
}

export function encodeDeltaBytes(
  pool: PoolBuilder,
  dl: PreparedDeltaLang,
  sharedOff: ReadonlyMap<string, number>,
): number[] {
  const code: number[] = [dl.numRules, dl.numModes, dl.rulePatches.length];
  for (const [idx, r] of dl.rulePatches) {
    code.push(idx, ...encodeRuleBytes(r, sharedOff));
  }

  const patOffChild = (node: PatNode): number =>
    pool.patOff(
      node,
      (name) => dl.embeds.indexOf(name),
      (name) => dl.modeIdx.get(name)!,
    );
  const patOffParent = (node: PatNode): number =>
    pool.patOff(
      node,
      (name) => dl.parent.embeds.indexOf(name),
      (name) => dl.parent.modeIdx.get(name)!,
    );

  const liveModes: (CompiledModeIR | undefined)[] = dl.parent.compiledModes.slice();
  const guardKeys: (string | undefined)[] = dl.parent.compiledModes.map((cm) =>
    modeGuardKey(cm, pool),
  );
  let validLimit = dl.parent.compiledModes.length;

  const modePatchChunks: number[][] = [];
  for (let mi = 0; mi < dl.numModes; mi++) {
    const cm = dl.compiledModes[mi];
    if (!cm) continue;
    if (
      mi < dl.parent.compiledModes.length &&
      modesEqual(cm, dl.parent.compiledModes[mi]!, pool, patOffChild, patOffParent)
    ) {
      continue;
    }
    const encoded = encodeSingleMode(
      pool,
      liveModes,
      guardKeys,
      cm,
      Math.max(mi, validLimit),
      patOffChild,
    );
    modePatchChunks.push([mi, ...encoded]);
    liveModes[mi] = cm;
    guardKeys[mi] = modeGuardKey(cm, pool);
    if (mi + 1 > validLimit) validLimit = mi + 1;
  }

  code.push(modePatchChunks.length);
  for (const chunk of modePatchChunks) code.push(...chunk);
  return code;
}

/**
 * Selects a 1-level cross-language inheritance forest inside a pool by scoring
 * candidate pairs against a throwaway pool clone (avoiding leaked patterns from
 * rejected candidates), then materializing only winning deltas into `pool`.
 */
export function selectPoolDeltas(
  pool: PoolBuilder,
  poolLangs: readonly LangSpec[],
  standaloneByName: ReadonlyMap<string, PreparedLang>,
  standLenByName: ReadonlyMap<string, number>,
  featureGroupsMap: ReadonlyMap<string, readonly LangGroup[]>,
): Map<string, PreparedDeltaLang> {
  const modeNamesByName = new Map(
    poolLangs.map((l) => [l.name, new Set(l.modes.map((m) => m.name))]),
  );
  const emptyShared = new Map<string, number>();

  interface DeltaScore {
    readonly parentName: string;
    readonly childSpec: LangSpec;
    readonly savings: number;
  }
  const candidates: DeltaScore[] = [];

  for (const childSpec of poolLangs) {
    const cModes = modeNamesByName.get(childSpec.name)!;
    const cStandLen = standLenByName.get(childSpec.name)!;
    for (const parentSpec of poolLangs) {
      if (parentSpec.name === childSpec.name) continue;
      if (parentSpec.modes[0]?.name !== childSpec.modes[0]?.name) continue;
      if (childSpec.modes.length < parentSpec.modes.length) continue;
      if (childSpec.tables.length < parentSpec.tables.length) continue;
      if (
        !isSupersetGroups(
          featureGroupsMap.get(parentSpec.name)!,
          featureGroupsMap.get(childSpec.name)!,
        )
      ) {
        continue;
      }
      const pModes = modeNamesByName.get(parentSpec.name)!;
      let shared = 0;
      for (const m of pModes) if (cModes.has(m)) shared++;
      if (shared < 4 || shared * 2 < pModes.size) continue;

      // Score against a throwaway clone so rejected pairs never pollute `pool`.
      const scratch = pool.clone();
      const parent = standaloneByName.get(parentSpec.name)!;
      const dl = prepareDeltaLang(
        childSpec,
        parent,
        scratch,
        featureGroupsMap.get(childSpec.name)!,
      );
      if (!dl) continue;
      const deltaLen = encodeDeltaBytes(scratch, dl, emptyShared).length;
      const savings = cStandLen - deltaLen;
      if (savings >= 120 && savings * 4 >= cStandLen) {
        candidates.push({ parentName: parentSpec.name, childSpec, savings });
      }
    }
  }

  candidates.sort(
    (a, b) =>
      b.savings - a.savings ||
      a.parentName.length - b.parentName.length ||
      a.parentName.localeCompare(b.parentName) ||
      a.childSpec.name.localeCompare(b.childSpec.name),
  );

  const chosenParents = new Set<string>();
  const activeDelta = new Map<string, PreparedDeltaLang>();
  for (const cand of candidates) {
    const childName = cand.childSpec.name;
    if (activeDelta.has(childName) || activeDelta.has(cand.parentName)) continue;
    if (chosenParents.has(childName)) continue;
    const dl = prepareDeltaLang(
      cand.childSpec,
      standaloneByName.get(cand.parentName)!,
      pool,
      featureGroupsMap.get(childName)!,
    );
    if (!dl) continue;
    chosenParents.add(cand.parentName);
    activeDelta.set(childName, dl);
  }
  return activeDelta;
}
