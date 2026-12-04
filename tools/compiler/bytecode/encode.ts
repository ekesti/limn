import {
  collectDerivedEntryModes,
  collectPatBindings,
  forEachModePat,
  type LangGroup,
  type LangSpec,
  type PatNode,
  type RuleDef,
  TOKEN_KIND_ID,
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
  type CompiledModeIR,
  compileModes,
  encodeModeActionTable,
  encodeTrans,
  expandLitRule,
  remapCompiledModes,
} from "./dispatch.ts";
import {
  createPoolBuilder,
  type EncodedPool,
  internSharedRules,
  type PoolBuilder,
  type SharedRuleCandidate,
  toEncodedPool,
} from "./pool.ts";

export type { EncodedPool } from "./pool.ts";

export interface EncodedLang {
  readonly spec: LangSpec;
  readonly poolId: string;
  readonly featureGroups: readonly LangGroup[];
  readonly baseLang?: string;
  readonly startMode: number;
  readonly embeds: readonly string[];
  readonly code: readonly number[];
}

export interface EncodedBundle {
  readonly pools: readonly EncodedPool[];
  readonly langs: readonly EncodedLang[];
}

interface EncodedRuleEntry extends SharedRuleCandidate {
  readonly op: number;
  readonly hdrBase: number;
  readonly prevMaskByte: number | undefined;
  readonly transBytes: readonly number[] | undefined;
  readonly bodyBytes: readonly number[];
}

interface PreparedLang {
  readonly spec: LangSpec;
  readonly poolId: string;
  readonly featureGroups: readonly LangGroup[];
  readonly embeds: readonly string[];
  readonly modeIdx: ReadonlyMap<string, number>;
  readonly rules: readonly EncodedRuleEntry[];
  readonly compiledModes: readonly CompiledModeIR[];
  readonly oldToNew: ReadonlyMap<number, number>;
}

function encodeRuleEntry(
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

function prepareLang(
  lang: LangSpec,
  pool: PoolBuilder,
  featureGroups: readonly LangGroup[],
  extraEntryModes?: ReadonlySet<string>,
): PreparedLang {
  assertValidLangStructure(lang, extraEntryModes);

  const modeIdx = new Map<string, number>();
  lang.modes.forEach((m, i) => modeIdx.set(m.name, i));

  // Initial rule pool deduplication.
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
  const resolveModeIdx = (name: string): number => modeIdx.get(name)!;
  const patOff = (node: PatNode): number => pool.patOff(node, embedIdx, resolveModeIdx);

  const rules = rulePool.map((r) => encodeRuleEntry(r, pool, modeIdx, patOff));

  return {
    spec: lang,
    poolId: pool.id,
    featureGroups,
    embeds,
    modeIdx,
    rules,
    compiledModes,
    oldToNew,
  };
}

function findInheritedMode(keys: readonly string[], key: string, limit: number): number {
  for (let bi = 0; bi < limit && bi < 128; bi++) {
    if (keys[bi] === key) return bi;
  }
  return -1;
}

function finalizePool(
  pool: PoolBuilder,
  prepared: readonly PreparedLang[],
): EncodedLang[] {
  const sharedOff = internSharedRules(
    pool,
    prepared.map((pl) => pl.rules),
  );

  const encoded: EncodedLang[] = [];
  for (const pl of prepared) {
    const code: number[] = [pl.rules.length, pl.compiledModes.length];
    for (const r of pl.rules) {
      const off = sharedOff.get(r.matcherKey);
      if (off !== undefined) {
        if (r.transBytes) {
          code.push(VMOp.SharedRefTrans, off & 0xff, (off >>> 8) & 0xff, ...r.transBytes);
        } else {
          code.push(VMOp.SharedRef, off & 0xff, (off >>> 8) & 0xff);
        }
      } else {
        const hdr = r.hdrBase | (r.transBytes ? VMHdrFlag.Trans : 0);
        code.push(r.op, hdr);
        if (r.prevMaskByte !== undefined) code.push(r.prevMaskByte);
        if (r.transBytes) code.push(...r.transBytes);
        code.push(...r.bodyBytes);
      }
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
    const singleLitsKeys: string[] = [];
    const chainsKeys: string[] = [];

    for (let mi = 0; mi < pl.compiledModes.length; mi++) {
      const cm = pl.compiledModes[mi]!;
      const geKey = cm.guardEntries.map(([b, c]) => `${b}:${c}`).join(",");
      const lgKey = cm.litGuards
        .map(
          (lg) =>
            `${lg.byte}:${pool.maskIdx(lg.mask)}:${lg.chainIdx}:${lg.emit}:${lg.trans.join(".")}`,
        )
        .join(";");
      const fullGuardKey = `${geKey}|${lgKey}`;
      const slKey = cm.singleLits.map((sl) => `${sl.emit}:${sl.trans.join(".")}`).join(";");
      const chKey = cm.chains.map((ch) => ch.join(".")).join(";");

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
      if (mflags & VMModeFlag.HasFastIdent) {
        code.push(pl.oldToNew.get(cm.fastIdentIdx)!);
      }

      const guardInherit =
        mflags & (VMModeFlag.HasIdentGuard | VMModeFlag.HasLitGuard)
          ? findInheritedMode(guardKeys, fullGuardKey, mi)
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

      const slInherit =
        cm.singleLits.length > 0 ? findInheritedMode(singleLitsKeys, slKey, mi) : -1;
      if (slInherit >= 0) {
        code.push(0x80 | slInherit);
      } else {
        code.push(cm.singleLits.length);
        for (const sl of cm.singleLits) code.push(sl.emit, ...sl.trans);
      }

      const chInherit =
        cm.chains.length > 0 ? findInheritedMode(chainsKeys, chKey, mi) : -1;
      if (chInherit >= 0) {
        code.push(0x80 | chInherit);
      } else {
        code.push(cm.chains.length);
        for (const ch of cm.chains) code.push(ch.length, ...ch);
      }

      guardKeys.push(fullGuardKey);
      singleLitsKeys.push(slKey);
      chainsKeys.push(chKey);

      code.push(...encodeModeActionTable(pl.compiledModes, mi));
    }

    encoded.push({
      spec: pl.spec,
      poolId: pl.poolId,
      featureGroups: pl.featureGroups,
      startMode: 0,
      embeds: pl.embeds,
      code,
    });
  }
  return encoded;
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
    for (const mode of lang.modes) {
      forEachModePat(mode, (node) => {
        for (const target of collectPatBindings(node).direct) {
          if (!byName.has(target)) {
            throw new Error(`${lang.name}.${mode.name}: unknown direct embed ${JSON.stringify(target)}`);
          }
          deps.add(target);
        }
      });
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
  const prepared = prepareLang(lang, pool, featureGroups, extraEntryModes);
  const [enc] = finalizePool(pool, [prepared]);
  return {
    ...enc!,
    pool: toEncodedPool(pool),
  };
}

export function encodeAllLangs(langs: readonly LangSpec[]): EncodedBundle {
  const derivedEntries = collectDerivedEntryModes(langs);
  const featureGroupsMap = computeFeatureGroups(langs);

  const poolBuilders = new Map<string, PoolBuilder>();
  const preparedByPool = new Map<string, PreparedLang[]>();
  for (const lang of langs) {
    if (lang.baseLang) continue;
    const featureGroups = featureGroupsMap.get(lang.name)!;
    const poolId = featureGroups.length > 1 ? lang.name : lang.group;
    let pool = poolBuilders.get(poolId);
    if (!pool) {
      pool = createPoolBuilder(poolId, featureGroups);
      poolBuilders.set(poolId, pool);
      preparedByPool.set(poolId, []);
    }
    preparedByPool
      .get(poolId)!
      .push(prepareLang(lang, pool, featureGroups, derivedEntries.get(lang.name)));
  }

  const byName = new Map<string, EncodedLang>();
  const pools: EncodedPool[] = [];
  for (const [poolId, pool] of poolBuilders) {
    const encodedList = finalizePool(pool, preparedByPool.get(poolId)!);
    for (const enc of encodedList) byName.set(enc.spec.name, enc);
    pools.push(toEncodedPool(pool));
  }

  const result: EncodedLang[] = [];
  for (const lang of langs) {
    if (!lang.baseLang) {
      result.push(byName.get(lang.name)!);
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
    result.push({
      spec: lang,
      poolId: base.poolId,
      featureGroups: featureGroupsMap.get(lang.name)!,
      baseLang: lang.baseLang,
      startMode,
      embeds: base.embeds,
      code: [],
    });
  }
  return { pools, langs: result };
}
