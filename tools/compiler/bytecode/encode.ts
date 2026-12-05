import {
  collectDerivedEntryModes,
  collectPatBindings,
  forEachModePat,
  type LangGroup,
  type LangSpec,
  type PatNode,
  type RuleDef,
  TOKEN_KIND_ID,
  type TokenKey,
  type WordTableDef,
} from "../ir.ts";
import { assertValidLangStructure } from "../lower/validate.ts";
import {
  VMCommentFlag,
  VMHdrFlag,
  VMLitFlag,
  VMModeFlag,
  VMNumFlag,
  VMOp,
  VMQuotedEsc,
  VMQuotedFlag,
  VMTransOp,
  VMWordFlag,
} from "../vm-format.ts";
import {
  alignCompiledModes,
  type CompiledModeIR,
  compileModes,
  encodeModeActionTable,
  encodeModeChains,
  encodeModeSingleLits,
  encodeTrans,
  expandLitRule,
  remapCompiledModes,
} from "./dispatch.ts";
import { encodeDeltaBytes, selectPoolDeltas } from "./inherit.ts";
import {
  createPoolBuilder,
  type EncodedPool,
  internSharedRules,
  type PoolBuilder,
  type SharedRuleCandidate,
  toEncodedPool,
} from "./pool.ts";

export type { EncodedPool } from "./pool.ts";

export interface CompressedWordTable {
  readonly foldCase: boolean;
  /** 0 = standalone; k > 0 = inherits words from table k - 1 of this language. */
  readonly base: number;
  readonly groups: readonly (readonly [TokenKey, string])[];
}

export interface EncodedLang {
  readonly spec: LangSpec;
  readonly tables: readonly CompressedWordTable[];
  readonly poolId: string;
  readonly featureGroups: readonly LangGroup[];
  readonly baseLang?: string;
  readonly parentLang?: string;
  readonly startMode: number;
  readonly embeds: readonly string[];
  readonly code: readonly number[];
}

export interface EncodedBundle {
  readonly pools: readonly EncodedPool[];
  readonly langs: readonly EncodedLang[];
}

export interface EncodedRuleEntry extends SharedRuleCandidate {
  readonly op: number;
  readonly hdrBase: number;
  readonly prevMaskByte: number | undefined;
  readonly transBytes: readonly number[] | undefined;
  readonly bodyBytes: readonly number[];
}

export interface PreparedLang {
  readonly spec: LangSpec;
  readonly poolId: string;
  readonly featureGroups: readonly LangGroup[];
  readonly embeds: readonly string[];
  readonly modeIdx: ReadonlyMap<string, number>;
  readonly rules: readonly EncodedRuleEntry[];
  readonly compiledModes: readonly CompiledModeIR[];
}

function compressWordTables(
  tables: readonly WordTableDef[],
): CompressedWordTable[] {
  const parsed = tables.map((tbl) => {
    const words = new Map<string, TokenKey>();
    for (const [k, ws] of tbl.groups) {
      for (const w of ws.split(/\s+/)) {
        if (w) words.set(w, k);
      }
    }
    return { foldCase: !!tbl.foldCase, words };
  });

  const groupsLen = (groups: readonly (readonly [TokenKey, string])[]): number =>
    groups.reduce((s, [, w]) => s + 3 + w.length, 0);

  return tables.map((tbl, i) => {
    const cur = parsed[i]!;
    let bestBase = 0;
    let bestGroups: readonly (readonly [TokenKey, string])[] = tbl.groups;
    let bestLen = groupsLen(tbl.groups);

    for (let j = 0; j < tables.length; j++) {
      if (j === i) continue;
      const cand = parsed[j]!;
      if (cand.foldCase !== cur.foldCase) continue;
      // Require strict subset so the inheritance graph is strictly acyclic.
      if (cand.words.size === 0 || cand.words.size >= cur.words.size) continue;
      let isSubset = true;
      for (const [w, k] of cand.words) {
        if (cur.words.get(w) !== k) {
          isSubset = false;
          break;
        }
      }
      if (!isSubset) continue;

      const byKind = new Map<TokenKey, string[]>();
      for (const [w, k] of cur.words) {
        if (cand.words.has(w)) continue;
        let list = byKind.get(k);
        if (!list) {
          list = [];
          byKind.set(k, list);
        }
        list.push(w);
      }
      const extraGroups: [TokenKey, string][] = [];
      for (const [k, ws] of byKind) extraGroups.push([k, ws.join(" ")]);
      const candLen = 3 + groupsLen(extraGroups);
      if (candLen < bestLen) {
        bestLen = candLen;
        bestBase = j + 1;
        bestGroups = extraGroups;
      }
    }
    return { foldCase: cur.foldCase, base: bestBase, groups: bestGroups };
  });
}

export function encodeRuleEntry(
  r: RuleDef,
  pool: PoolBuilder,
  modeIdx: ReadonlyMap<string, number>,
  patOff: (node: PatNode) => number,
): EncodedRuleEntry {
  let hdrBase = 0;
  if (r.atLineStart) hdrBase |= VMHdrFlag.AtLineStart;
  if (r.prevMask !== undefined) {
    hdrBase |= VMHdrFlag.PrevMask;
    if (r.prevInvert) hdrBase |= VMHdrFlag.PrevInvert;
  }
  const prevMaskByte = r.prevMask !== undefined ? pool.maskIdx(r.prevMask) : undefined;
  const transBytes =
    r.trans && r.trans.op !== "stay" ? encodeTrans(r.trans, modeIdx) : undefined;

  const bodyBytes: number[] = [];
  switch (r.op) {
    case VMOp.Lit: {
      let sub = 0;
      if (r.caseInsensitive) sub |= VMLitFlag.CaseInsensitive;
      if (r.requireSpaceAfter) sub |= VMLitFlag.RequireSpaceAfter;
      if (r.nextMask !== undefined) sub |= VMLitFlag.HasNextMask;
      bodyBytes.push(TOKEN_KIND_ID[r.emit ?? "plain"], sub, r.lits.length);
      for (const s of r.lits) bodyBytes.push(pool.strIdx(s));
      if (r.nextMask !== undefined) bodyBytes.push(pool.maskIdx(r.nextMask));
      break;
    }
    case VMOp.Word: {
      const checks = r.checks ?? [];
      let sub = (checks.length & 3) << VMWordFlag.CheckCountShift;
      if (r.requireTableHit) sub |= VMWordFlag.RequireTableHit;
      if (r.callParenSpaces) sub |= VMWordFlag.CallParen;
      if (r.fallbackKind && r.fallbackKind !== "plain") {
        sub |= VMWordFlag.HasFallback;
      }
      if (r.wordTrans?.length) sub |= VMWordFlag.HasWordTrans;
      if (r.kindTrans && r.kindTrans.trans.op !== "stay") {
        sub |= VMWordFlag.HasKindTrans;
      }

      bodyBytes.push(sub, pool.maskIdx(r.contMask), r.table ?? 0xff);
      if (sub & VMWordFlag.HasFallback) {
        bodyBytes.push(TOKEN_KIND_ID[r.fallbackKind!]);
      }
      if (r.wordTrans?.length) {
        bodyBytes.push(r.wordTrans.length);
        for (const wt of r.wordTrans) {
          bodyBytes.push(pool.strIdx(wt.word), ...encodeTrans(wt.trans, modeIdx));
        }
      }
      if (sub & VMWordFlag.HasKindTrans) {
        bodyBytes.push(
          TOKEN_KIND_ID[r.kindTrans!.kind],
          ...encodeTrans(r.kindTrans!.trans, modeIdx),
        );
      }
      for (const chk of checks) {
        const off = patOff(chk.node);
        const chkHdr =
          (chk.when & 3) | (chk.consume ? 4 : 0) | (chk.noSpace ? 8 : 0);
        bodyBytes.push(
          chkHdr,
          TOKEN_KIND_ID[chk.kind],
          chk.skipTable ?? 0xff,
          pool.maskIdx(chk.guardMask),
          off & 0xff,
          (off >>> 8) & 0xff,
        );
      }
      break;
    }
    case VMOp.Number: {
      let sub = r.dotLeading ? VMNumFlag.DotLeading : 0;
      if (r.suffix) sub |= VMNumFlag.HasSuffix;
      bodyBytes.push(sub);
      if (r.suffix) {
        const off = patOff(r.suffix.node);
        bodyBytes.push(
          pool.maskIdx(r.suffix.guardMask),
          off & 0xff,
          (off >>> 8) & 0xff,
        );
      }
      break;
    }
    case VMOp.Quoted: {
      let sub = r.escape & VMQuotedFlag.EscMask;
      if (r.multiline) sub |= VMQuotedFlag.Multiline;
      if (r.triple) sub |= VMQuotedFlag.Triple;
      if (r.prefix) sub |= VMQuotedFlag.HasPrefix;
      if (r.prefixFold) sub |= VMQuotedFlag.PrefixFold;
      const hasEscFlags =
        r.escape === VMQuotedEsc.Backslash &&
        r.escFlags !== undefined &&
        r.escFlags !== 0;
      if (hasEscFlags) sub |= VMQuotedFlag.HasEscFlags;
      bodyBytes.push(r.quoteByte, TOKEN_KIND_ID[r.emit ?? "plain"], sub);
      if (r.prefix) bodyBytes.push(pool.strIdx(r.prefix));
      if (hasEscFlags) bodyBytes.push(r.escFlags!);
      break;
    }
    case VMOp.Comment: {
      let sub = 0;
      if (r.block) sub |= VMCommentFlag.Block;
      if (r.nested) sub |= VMCommentFlag.Nested;
      bodyBytes.push(sub);
      if (r.block) {
        bodyBytes.push(pool.strIdx(r.open!), pool.strIdx(r.close!));
      } else {
        bodyBytes.push(r.lits!.length);
        for (const s of r.lits!) bodyBytes.push(pool.strIdx(s));
      }
      break;
    }
    case VMOp.Pat: {
      const off = patOff(r.node);
      bodyBytes.push(off & 0xff, (off >>> 8) & 0xff);
      break;
    }
  }

  const matcherBytes: number[] = [r.op, hdrBase];
  if (prevMaskByte !== undefined) matcherBytes.push(prevMaskByte);
  matcherBytes.push(...bodyBytes);
  return {
    op: r.op,
    hdrBase,
    prevMaskByte,
    transBytes,
    bodyBytes,
    matcherBytes,
    matcherKey: matcherBytes.join(","),
  };
}

export function compileRawRules(
  lang: LangSpec,
  modeIdx: ReadonlyMap<string, number>,
): {
  readonly rawPool: RuleDef[];
  readonly compiledModes: CompiledModeIR[];
  readonly referencedRules: Set<number>;
} {
  const rawPool: RuleDef[] = [];
  const rawIdsByKey = new Map<string, number>();
  const modeRuleIds: number[][] = [];
  for (const m of lang.modes) {
    const ids: number[] = [];
    for (const rawRule of m.rules) {
      for (const r of expandLitRule(rawRule)) {
        const key = JSON.stringify(r);
        let id = rawIdsByKey.get(key);
        if (id === undefined) {
          id = rawPool.length;
          rawPool.push(r);
          rawIdsByKey.set(key, id);
        }
        ids.push(id);
      }
    }
    modeRuleIds.push(ids);
  }
  const { compiledModes, referencedRules } = compileModes(
    lang,
    modeIdx,
    rawPool,
    modeRuleIds,
  );
  return { rawPool, compiledModes, referencedRules };
}

export function collectLangEmbeds(lang: LangSpec): string[] {
  const embeds: string[] = [];
  const seen = new Set<string>();
  for (const m of lang.modes) {
    forEachModePat(m, (node) => {
      for (const name of collectPatBindings(node).direct) {
        if (!seen.has(name)) {
          seen.add(name);
          embeds.push(name);
        }
      }
    });
  }
  return embeds;
}

function prepareLang(
  lang: LangSpec,
  pool: PoolBuilder,
  featureGroups: readonly LangGroup[],
  extraEntryModes?: ReadonlySet<string>,
): PreparedLang {
  assertValidLangStructure(lang, extraEntryModes);

  const modeIdx = new Map(lang.modes.map((m, i) => [m.name, i]));
  const { rawPool, compiledModes, referencedRules } = compileRawRules(lang, modeIdx);

  // Prune unreferenced rules and remap rule indices compactly.
  const rulePool: RuleDef[] = [];
  const oldToNew = new Map<number, number>();
  for (let i = 0; i < rawPool.length; i++) {
    if (!referencedRules.has(i)) continue;
    oldToNew.set(i, rulePool.length);
    rulePool.push(rawPool[i]!);
  }

  if (rulePool.length > 254) {
    throw new Error(`${lang.name}: rule pool ${rulePool.length} exceeds 254`);
  }
  if (lang.modes.length > 128) {
    throw new Error(`${lang.name}: mode count ${lang.modes.length} exceeds 128`);
  }

  remapCompiledModes(lang, compiledModes, oldToNew);
  alignCompiledModes(compiledModes);

  const embeds: string[] = [];
  const embedMap = new Map<string, number>();
  const embedIdx = (name: string): number => {
    let idx = embedMap.get(name);
    if (idx === undefined) {
      idx = embeds.length;
      if (idx > 254) throw new Error(`${lang.name}: embed pool > 254`);
      embeds.push(name);
      embedMap.set(name, idx);
    }
    return idx;
  };
  const patOff = (node: PatNode): number =>
    pool.patOff(node, embedIdx, (name) => modeIdx.get(name)!);

  return {
    spec: lang,
    poolId: pool.id,
    featureGroups,
    embeds,
    modeIdx,
    rules: rulePool.map((r) => encodeRuleEntry(r, pool, modeIdx, patOff)),
    compiledModes,
  };
}

export function modeGuardKey(cm: CompiledModeIR, pool: PoolBuilder): string {
  const geKey = cm.guardEntries.map(([b, c]) => `${b}:${c}`).join(",");
  const lgKey = cm.litGuards
    .map(
      (lg) =>
        `${lg.byte}:${pool.maskIdx(lg.mask)}:${lg.chainIdx}:${lg.emit}:${lg.trans.join(".")}`,
    )
    .join(";");
  return `${geKey}|${lgKey}`;
}

function findInheritedMode(
  keys: readonly (string | undefined)[],
  key: string,
  limit: number,
): number {
  for (let bi = 0; bi < limit && bi < 128; bi++) {
    if (keys[bi] === key) return bi;
  }
  return -1;
}

export function encodeRuleBytes(
  r: EncodedRuleEntry,
  sharedOff: ReadonlyMap<string, number>,
): number[] {
  const off = sharedOff.get(r.matcherKey);
  if (off !== undefined) {
    if (r.transBytes) {
      return [VMOp.SharedRefTrans, off & 0xff, (off >>> 8) & 0xff, ...r.transBytes];
    }
    return [VMOp.SharedRef, off & 0xff, (off >>> 8) & 0xff];
  }
  const hdr = r.hdrBase | (r.transBytes ? VMHdrFlag.Trans : 0);
  const out: number[] = [r.op, hdr];
  if (r.prevMaskByte !== undefined) out.push(r.prevMaskByte);
  if (r.transBytes) out.push(...r.transBytes);
  out.push(...r.bodyBytes);
  return out;
}

export function encodeSingleMode(
  pool: PoolBuilder,
  liveModes: readonly (CompiledModeIR | undefined)[],
  guardKeys: readonly (string | undefined)[],
  cm: CompiledModeIR,
  searchLimit: number,
  patOff: (node: PatNode) => number,
): number[] {
  const code: number[] = [];
  const fullGuardKey = modeGuardKey(cm, pool);

  let mflags = 0;
  if (cm.litGuards.length > 0) mflags |= VMModeFlag.HasLitGuard;
  if (cm.defaultKind !== 0) mflags |= VMModeFlag.HasDefaultKind;
  if (cm.newlineTrans[0] !== VMTransOp.Stay) mflags |= VMModeFlag.HasNewlineTrans;
  if (cm.defaultTrans[0] !== VMTransOp.Stay) mflags |= VMModeFlag.HasDefaultTrans;
  if (cm.fastIdentIdx >= 0) mflags |= VMModeFlag.HasFastIdent;
  if (cm.identGuardMask !== undefined) mflags |= VMModeFlag.HasIdentGuard;
  if (cm.fastQuoted.length > 0) mflags |= VMModeFlag.HasFastQuoted;
  const hasNumTrans = cm.numTrans[0] !== VMTransOp.Stay;
  const hasNumSuffix = cm.numSuffix !== undefined;
  if (hasNumTrans || hasNumSuffix) mflags |= VMModeFlag.HasFastNum;

  code.push(mflags);
  if (mflags & VMModeFlag.HasDefaultKind) code.push(cm.defaultKind);
  if (mflags & VMModeFlag.HasNewlineTrans) code.push(...cm.newlineTrans);
  if (mflags & VMModeFlag.HasDefaultTrans) code.push(...cm.defaultTrans);
  if (mflags & VMModeFlag.HasFastIdent) code.push(cm.fastIdentIdx);

  const guardInherit =
    mflags & (VMModeFlag.HasIdentGuard | VMModeFlag.HasLitGuard)
      ? findInheritedMode(guardKeys, fullGuardKey, searchLimit)
      : -1;

  if (mflags & VMModeFlag.HasIdentGuard) {
    if (guardInherit >= 0) {
      code.push(pool.maskIdx(cm.identGuardMask!), 0x80 | guardInherit);
    } else {
      code.push(pool.maskIdx(cm.identGuardMask!), cm.guardEntries.length);
      for (const [b, cIdx] of cm.guardEntries) code.push(b, cIdx);
    }
  }
  if (mflags & VMModeFlag.HasLitGuard) {
    if (guardInherit >= 0) {
      code.push(0x80 | guardInherit);
    } else {
      code.push(cm.litGuards.length);
      for (const lg of cm.litGuards) {
        code.push(lg.byte, pool.maskIdx(lg.mask), lg.chainIdx, lg.emit, ...lg.trans);
      }
    }
  }
  if (mflags & VMModeFlag.HasFastQuoted) {
    code.push(cm.fastQuoted.length, ...cm.fastQuoted);
  }
  if (mflags & VMModeFlag.HasFastNum) {
    const nflags = (hasNumTrans ? 1 : 0) | (hasNumSuffix ? 2 : 0);
    code.push(nflags);
    if (hasNumTrans) code.push(...cm.numTrans);
    if (hasNumSuffix) {
      const off = patOff(cm.numSuffix!.node);
      code.push(
        pool.maskIdx(cm.numSuffix!.guardMask),
        off & 0xff,
        (off >>> 8) & 0xff,
      );
    }
  }

  code.push(...encodeModeSingleLits(liveModes, cm, searchLimit));
  code.push(...encodeModeChains(liveModes, cm, searchLimit));
  code.push(...encodeModeActionTable(liveModes, cm, searchLimit));
  return code;
}

function encodeStandaloneBytes(
  pool: PoolBuilder,
  pl: PreparedLang,
  sharedOff: ReadonlyMap<string, number>,
): number[] {
  const code: number[] = [pl.rules.length, pl.compiledModes.length];
  for (const r of pl.rules) {
    code.push(...encodeRuleBytes(r, sharedOff));
  }
  const patOff = (node: PatNode): number =>
    pool.patOff(
      node,
      (name) => {
        const idx = pl.embeds.indexOf(name);
        if (idx < 0) throw new Error(`${pl.spec.name}: missing embed ${name}`);
        return idx;
      },
      (name) => pl.modeIdx.get(name)!,
    );
  const guardKeys: string[] = [];
  for (let mi = 0; mi < pl.compiledModes.length; mi++) {
    const cm = pl.compiledModes[mi]!;
    code.push(...encodeSingleMode(pool, pl.compiledModes, guardKeys, cm, mi, patOff));
    guardKeys.push(modeGuardKey(cm, pool));
  }
  return code;
}

function finalizePool(
  pool: PoolBuilder,
  poolLangs: readonly LangSpec[],
  featureGroupsMap: ReadonlyMap<string, readonly LangGroup[]>,
  derivedEntries: ReadonlyMap<string, ReadonlySet<string>>,
): EncodedLang[] {
  const standaloneByName = new Map<string, PreparedLang>();
  const emptyShared = new Map<string, number>();
  const standLenByName = new Map<string, number>();
  for (const lang of poolLangs) {
    const pl = prepareLang(
      lang,
      pool,
      featureGroupsMap.get(lang.name)!,
      derivedEntries.get(lang.name),
    );
    standaloneByName.set(lang.name, pl);
    standLenByName.set(lang.name, encodeStandaloneBytes(pool, pl, emptyShared).length);
  }

  const activeDelta = selectPoolDeltas(
    pool,
    poolLangs,
    standaloneByName,
    standLenByName,
    featureGroupsMap,
  );

  // Intern shared rule matchers only over rules that will actually be emitted.
  const sharedOff = internSharedRules(
    pool,
    poolLangs.map((lang) => {
      const dl = activeDelta.get(lang.name);
      return dl ? dl.rulePatches.map(([, r]) => r) : standaloneByName.get(lang.name)!.rules;
    }),
  );

  return poolLangs.map((lang) => {
    const dl = activeDelta.get(lang.name);
    const tables = compressWordTables(lang.tables);
    if (dl) {
      return {
        spec: lang,
        tables,
        poolId: pool.id,
        featureGroups: dl.featureGroups,
        parentLang: dl.parent.spec.name,
        startMode: 0,
        embeds: dl.embeds,
        code: encodeDeltaBytes(pool, dl, sharedOff),
      };
    }
    const pl = standaloneByName.get(lang.name)!;
    return {
      spec: lang,
      tables,
      poolId: pool.id,
      featureGroups: pl.featureGroups,
      startMode: 0,
      embeds: pl.embeds,
      code: encodeStandaloneBytes(pool, pl, sharedOff),
    };
  });
}

/**
 * Computes the transitive closure of `LangGroup`s that require each language
 * (via its own group, `baseLang` derivation, or direct `embed`).
 */
function computeFeatureGroups(
  langs: readonly LangSpec[],
): Map<string, readonly LangGroup[]> {
  const byName = new Map(langs.map((l) => [l.name, l]));
  const groupsByName = new Map<string, Set<LangGroup>>();
  const depsByName = new Map<string, Set<string>>();

  for (const lang of langs) {
    groupsByName.set(lang.name, new Set([lang.group]));
    const deps = new Set<string>();
    if (lang.baseLang) {
      if (!byName.has(lang.baseLang)) {
        throw new Error(`${lang.name}: unknown baseLang ${lang.baseLang}`);
      }
      deps.add(lang.baseLang);
    }
    for (const target of collectLangEmbeds(lang)) {
      if (!byName.has(target)) {
        throw new Error(`${lang.name}: unknown direct embed ${JSON.stringify(target)}`);
      }
      deps.add(target);
    }
    depsByName.set(lang.name, deps);
  }

  let changed = true;
  while (changed) {
    changed = false;
    for (const [name, deps] of depsByName) {
      const srcGroups = groupsByName.get(name)!;
      for (const dep of deps) {
        const dstGroups = groupsByName.get(dep)!;
        for (const g of srcGroups) {
          if (!dstGroups.has(g)) {
            dstGroups.add(g);
            changed = true;
          }
        }
      }
    }
  }

  const out = new Map<string, readonly LangGroup[]>();
  for (const [name, set] of groupsByName) {
    out.set(name, [...set].sort());
  }
  return out;
}

export function encodeLang(
  lang: LangSpec,
  extraEntryModes?: ReadonlySet<string>,
): EncodedLang & { readonly pool: EncodedPool } {
  const featureGroups: readonly LangGroup[] = [lang.group];
  const pool = createPoolBuilder(lang.group, featureGroups);
  const fgMap = new Map([[lang.name, featureGroups]]);
  const derived = new Map(
    extraEntryModes ? [[lang.name, extraEntryModes]] : [],
  );
  const [enc] = finalizePool(pool, [lang], fgMap, derived);
  return {
    ...enc!,
    pool: toEncodedPool(pool),
  };
}

export function encodeAllLangs(langs: readonly LangSpec[]): EncodedBundle {
  const derivedEntries = collectDerivedEntryModes(langs);
  const featureGroupsMap = computeFeatureGroups(langs);

  const poolBuilders = new Map<string, PoolBuilder>();
  const langsByPool = new Map<string, LangSpec[]>();
  for (const lang of langs) {
    if (lang.baseLang) continue;
    const featureGroups = featureGroupsMap.get(lang.name)!;
    const poolId = featureGroups.length > 1 ? lang.name : lang.group;
    let pool = poolBuilders.get(poolId);
    if (!pool) {
      pool = createPoolBuilder(poolId, featureGroups);
      poolBuilders.set(poolId, pool);
      langsByPool.set(poolId, []);
    }
    langsByPool.get(poolId)!.push(lang);
  }

  const byName = new Map<string, EncodedLang>();
  const pools: EncodedPool[] = [];
  for (const [poolId, pool] of poolBuilders) {
    const encodedList = finalizePool(
      pool,
      langsByPool.get(poolId)!,
      featureGroupsMap,
      derivedEntries,
    );
    for (const enc of encodedList) byName.set(enc.spec.name, enc);
    pools.push(toEncodedPool(pool));
  }

  const unordered: EncodedLang[] = [];
  for (const lang of langs) {
    if (!lang.baseLang) {
      unordered.push(byName.get(lang.name)!);
      continue;
    }
    const base = byName.get(lang.baseLang);
    if (!base) {
      throw new Error(`${lang.name}: unknown baseLang ${lang.baseLang}`);
    }
    const startMode = lang.entryMode
      ? base.spec.modes.findIndex((m) => m.name === lang.entryMode)
      : 0;
    if (startMode < 0) {
      throw new Error(
        `${lang.name}: unknown entryMode ${lang.entryMode} in ${lang.baseLang}`,
      );
    }
    unordered.push({
      spec: lang,
      tables: base.tables,
      poolId: base.poolId,
      featureGroups: featureGroupsMap.get(lang.name)!,
      baseLang: lang.baseLang,
      startMode,
      embeds: base.embeds,
      code: [],
    });
  }

  // Emit parents / baseLangs before their children so generated JS consts resolve in order.
  const result: EncodedLang[] = [];
  const emitted = new Set<string>();
  const visit = (enc: EncodedLang): void => {
    if (emitted.has(enc.spec.name)) return;
    const dep = enc.baseLang ?? enc.parentLang;
    if (dep && !emitted.has(dep)) {
      const depEnc = unordered.find((e) => e.spec.name === dep);
      if (depEnc) visit(depEnc);
    }
    emitted.add(enc.spec.name);
    result.push(enc);
  };
  for (const enc of unordered) visit(enc);

  return { pools, langs: result };
}
