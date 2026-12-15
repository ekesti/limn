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
  type TransSpec,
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
  createPoolBuilder,
  type EncodedPool,
  type PoolBuilder,
  PoolOverflowError,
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
  readonly startMode: number;
  readonly embeds: readonly string[];
  readonly code: readonly number[];
}

export interface EncodedBundle {
  readonly pools: readonly EncodedPool[];
  readonly langs: readonly EncodedLang[];
}

function encodeTrans(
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

function isAllAsciiSingleByte(lits: readonly string[]): boolean {
  return lits.length > 0 && lits.every((s) => s.length === 1 && s.charCodeAt(0) < 0x80);
}

function encodeRule(
  r: RuleDef,
  pool: PoolBuilder,
  modeIdx: ReadonlyMap<string, number>,
  patOff: (node: PatNode) => number,
  out: number[],
): void {
  const hasTrans = r.trans !== undefined && r.trans.op !== "stay";
  let hdr = 0;
  if (r.atLineStart) hdr |= VMHdrFlag.AtLineStart;
  if (r.prevMask !== undefined) {
    hdr |= VMHdrFlag.PrevMask;
    if (r.prevInvert) hdr |= VMHdrFlag.PrevInvert;
  }
  if (hasTrans) hdr |= VMHdrFlag.Trans;

  out.push(r.op, hdr);
  if (r.prevMask !== undefined) out.push(pool.maskIdx(r.prevMask));
  if (hasTrans) out.push(...encodeTrans(r.trans, modeIdx));

  switch (r.op) {
    case VMOp.Lit: {
      const inlineBytes = isAllAsciiSingleByte(r.lits);
      let sub = 0;
      if (r.caseInsensitive) sub |= VMLitFlag.CaseInsensitive;
      if (r.requireSpaceAfter) sub |= VMLitFlag.RequireSpaceAfter;
      if (r.nextMask !== undefined) sub |= VMLitFlag.HasNextMask;
      if (inlineBytes) sub |= VMLitFlag.InlineBytes;
      out.push(TOKEN_KIND_ID[r.emit ?? "plain"], sub, r.lits.length);
      if (inlineBytes) {
        for (const s of r.lits) out.push(s.charCodeAt(0));
      } else {
        for (const s of r.lits) out.push(pool.strIdx(s));
      }
      if (r.nextMask !== undefined) out.push(pool.maskIdx(r.nextMask));
      break;
    }
    case VMOp.Word: {
      const checks = r.checks ?? [];
      let sub = (checks.length & 3) << VMWordFlag.CheckCountShift;
      if (r.requireTableHit) sub |= VMWordFlag.RequireTableHit;
      if (r.callParenSpaces) sub |= VMWordFlag.CallParen;
      if (r.camelType) sub |= VMWordFlag.CamelType;
      if (r.fallbackKind && r.fallbackKind !== "plain") {
        sub |= VMWordFlag.HasFallback;
      }
      if (r.wordTrans?.length) sub |= VMWordFlag.HasWordTrans;
      if (r.kindTrans && r.kindTrans.trans.op !== "stay") {
        sub |= VMWordFlag.HasKindTrans;
      }

      out.push(
        sub,
        pool.maskIdx(r.startMask),
        pool.maskIdx(r.contMask),
        r.table ?? 0xff,
      );
      if (sub & VMWordFlag.HasFallback) {
        out.push(TOKEN_KIND_ID[r.fallbackKind!]);
      }
      if (r.wordTrans?.length) {
        out.push(r.wordTrans.length);
        for (const wt of r.wordTrans) {
          out.push(pool.strIdx(wt.word), ...encodeTrans(wt.trans, modeIdx));
        }
      }
      if (sub & VMWordFlag.HasKindTrans) {
        out.push(
          TOKEN_KIND_ID[r.kindTrans!.kind],
          ...encodeTrans(r.kindTrans!.trans, modeIdx),
        );
      }
      for (const chk of checks) {
        const off = patOff(chk.node);
        const chkHdr =
          (chk.when & 3) | (chk.consume ? 4 : 0) | (chk.noSpace ? 8 : 0);
        out.push(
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
      out.push(sub);
      if (r.suffix) {
        const off = patOff(r.suffix.node);
        out.push(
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
      out.push(r.quoteByte, TOKEN_KIND_ID[r.emit ?? "plain"], sub);
      if (r.prefix) out.push(pool.strIdx(r.prefix));
      if (hasEscFlags) out.push(r.escFlags!);
      break;
    }
    case VMOp.Comment: {
      let sub = 0;
      if (r.block) sub |= VMCommentFlag.Block;
      if (r.nested) sub |= VMCommentFlag.Nested;
      out.push(sub);
      if (r.block) {
        out.push(pool.strIdx(r.open!), pool.strIdx(r.close!));
      } else {
        out.push(r.lits!.length);
        for (const s of r.lits!) out.push(pool.strIdx(s));
      }
      break;
    }
    case VMOp.Pat: {
      const off = patOff(r.node);
      out.push(pool.maskIdx(r.firstMask), off & 0xff, (off >>> 8) & 0xff);
      break;
    }
  }
}

function collectLangEmbeds(lang: LangSpec): string[] {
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

function encodeLangIntoPool(
  lang: LangSpec,
  pool: PoolBuilder,
  featureGroups: readonly LangGroup[],
  extraEntryModes?: ReadonlySet<string>,
): EncodedLang {
  assertValidLangStructure(lang, extraEntryModes);

  const modeIdx = new Map(lang.modes.map((m, i) => [m.name, i]));
  const rulePool: RuleDef[] = [];
  const ruleIdsByKey = new Map<string, number>();
  const modeRuleIds: number[][] = [];

  for (const m of lang.modes) {
    const ids: number[] = [];
    for (const r of m.rules) {
      const key = JSON.stringify(r);
      let id = ruleIdsByKey.get(key);
      if (id === undefined) {
        id = rulePool.length;
        rulePool.push(r);
        ruleIdsByKey.set(key, id);
      }
      ids.push(id);
    }
    modeRuleIds.push(ids);
  }

  if (rulePool.length > 255) {
    throw new Error(`${lang.name}: rule pool ${rulePool.length} exceeds 255`);
  }
  if (lang.modes.length > 128) {
    throw new Error(`${lang.name}: mode count ${lang.modes.length} exceeds 128`);
  }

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

  const code: number[] = [rulePool.length, lang.modes.length];
  for (const r of rulePool) {
    encodeRule(r, pool, modeIdx, patOff, code);
  }

  for (let mi = 0; mi < lang.modes.length; mi++) {
    const m = lang.modes[mi]!;
    const ids = modeRuleIds[mi]!;
    if (ids.length > 255) {
      throw new Error(`${lang.name}.${m.name}: mode rule count ${ids.length} exceeds 255`);
    }
    const defaultKind = TOKEN_KIND_ID[m.defaultKind ?? "plain"];
    const hasNewlineTrans = m.newlineTrans !== undefined && m.newlineTrans.op !== "stay";
    const hasDefaultTrans = m.defaultTrans !== undefined && m.defaultTrans.op !== "stay";

    let mflags = 0;
    if (m.skipSpaces) mflags |= VMModeFlag.SkipSpaces;
    if (defaultKind !== 0) mflags |= VMModeFlag.HasDefaultKind;
    if (hasNewlineTrans) mflags |= VMModeFlag.HasNewlineTrans;
    if (hasDefaultTrans) mflags |= VMModeFlag.HasDefaultTrans;

    code.push(mflags);
    if (defaultKind !== 0) code.push(defaultKind);
    if (hasNewlineTrans) code.push(...encodeTrans(m.newlineTrans, modeIdx));
    if (hasDefaultTrans) code.push(...encodeTrans(m.defaultTrans, modeIdx));
    code.push(ids.length, ...ids);
  }

  return {
    spec: lang,
    tables: compressWordTables(lang.tables),
    poolId: pool.id,
    featureGroups,
    startMode: 0,
    embeds,
    code,
  };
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
  const enc = encodeLangIntoPool(lang, pool, featureGroups, extraEntryModes);
  return {
    ...enc,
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
  for (const [poolId, initialPool] of poolBuilders) {
    const shards: PoolBuilder[] = [initialPool];
    for (const lang of langsByPool.get(poolId)!) {
      const fg = featureGroupsMap.get(lang.name)!;
      const extra = derivedEntries.get(lang.name);
      let encoded: EncodedLang | undefined;
      for (const shard of shards) {
        const snap = shard.snapshot();
        try {
          encoded = encodeLangIntoPool(lang, shard, fg, extra);
          break;
        } catch (err) {
          shard.restore(snap);
          if (!(err instanceof PoolOverflowError)) throw err;
        }
      }
      if (!encoded) {
        const nextShard = createPoolBuilder(
          `${poolId}-${shards.length + 1}`,
          initialPool.featureGroups,
        );
        shards.push(nextShard);
        encoded = encodeLangIntoPool(lang, nextShard, fg, extra);
      }
      byName.set(lang.name, encoded);
    }
    for (const shard of shards) {
      pools.push(toEncodedPool(shard));
    }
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

  // Emit baseLangs before their derived children so generated JS consts resolve in order.
  const result: EncodedLang[] = [];
  const emitted = new Set<string>();
  const visit = (enc: EncodedLang): void => {
    if (emitted.has(enc.spec.name)) return;
    if (enc.baseLang && !emitted.has(enc.baseLang)) {
      const depEnc = unordered.find((e) => e.spec.name === enc.baseLang);
      if (depEnc) visit(depEnc);
    }
    emitted.add(enc.spec.name);
    result.push(enc);
  };
  for (const enc of unordered) visit(enc);

  return { pools, langs: result };
}
