import {
  type LangSpec,
  MAX_DIRECT_RULES,
  MAX_EMIT_TRANS_SLOTS,
  MAX_WORD_CHECKS,
  type NumSuffixDef,
  type PatNode,
  type RangeMask,
  rangeMaskFromMask,
  type RuleDef,
  TOKEN_KIND_ID,
  VMAct,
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
} from "../ir.ts";
import {
  canEmitSingle,
  checkTrans,
  collectIdentGuard,
  collectLitGuard,
  type CompiledModeIR,
  encodeTrans,
  isFastIdentRule,
  type LitGuardSlot,
  registerRuleCands,
  rleEncode256,
  type SingleLitSlot,
} from "./dispatch.ts";
import { compilePat, type PatCompileCtx } from "./pat.ts";

export interface EncodedPool {
  readonly id: string;
  readonly rustCfg?: string;
  readonly strings: readonly string[];
  readonly masks: readonly RangeMask[];
  readonly patCode: readonly number[];
  readonly ruleCode: readonly number[];
}

export interface EncodedLang {
  readonly spec: LangSpec;
  readonly poolId: string;
  readonly baseLang?: string;
  readonly startMode: number;
  readonly embeds: readonly string[];
  readonly code: readonly number[];
}

export interface EncodedBundle {
  readonly pools: readonly EncodedPool[];
  readonly langs: readonly EncodedLang[];
}

interface PoolBuilder {
  readonly id: string;
  readonly rustCfg?: string;
  readonly strings: string[];
  readonly strMap: Map<string, number>;
  readonly masks: RangeMask[];
  readonly maskMap: Map<string, number>;
  readonly patCode: number[];
  readonly patMap: Map<string, number>;
  readonly ruleCode: number[];
  strIdx(s: string): number;
  maskIdx(m: RangeMask): number;
  patOff(
    node: PatNode,
    embedIdx: (name: string) => number,
    resolveModeIdx: (name: string) => number,
  ): number;
}

function collectPatBindings(
  node: PatNode,
  direct: string[],
  selfModes: string[],
): void {
  switch (node.p) {
    case "seq":
      for (const item of node.items) collectPatBindings(item, direct, selfModes);
      break;
    case "choice":
      for (const alt of node.alts) collectPatBindings(alt, direct, selfModes);
      break;
    case "opt":
    case "repeat":
    case "look":
      collectPatBindings(node.item, direct, selfModes);
      break;
    case "token":
    case "embedBody":
      collectPatBindings(node.body, direct, selfModes);
      if (node.p === "embedBody") {
        if (node.direct) direct.push(node.direct);
        if (node.selfMode) selfModes.push(node.selfMode);
      }
      break;
    case "embed":
      if (node.direct) direct.push(node.direct);
      if (node.selfMode) selfModes.push(node.selfMode);
      break;
    case "balanced":
      if (node.skip) collectPatBindings(node.skip, direct, selfModes);
      break;
    default:
      break;
  }
}

function createPoolBuilder(id: string, rustCfg?: string): PoolBuilder {
  const strings: string[] = [];
  const strMap = new Map<string, number>();
  const masks: RangeMask[] = [];
  const maskMap = new Map<string, number>();
  const patCode: number[] = [];
  const patMap = new Map<string, number>();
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
    const directNames: string[] = [];
    const selfModeNames: string[] = [];
    collectPatBindings(node, directNames, selfModeNames);
    const directSig = directNames.map((n) => `e:${n}=${embedIdx(n)}`).join(",");
    const selfSig = selfModeNames.map((n) => `m:${n}=${resolveModeIdx(n)}`).join(",");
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
    rustCfg,
    strings,
    strMap,
    masks,
    maskMap,
    patCode,
    patMap,
    ruleCode,
    strIdx,
    maskIdx,
    patOff,
  };
}

interface EncodedRuleEntry {
  readonly op: number;
  readonly hdrBase: number;
  readonly prevMaskByte: number | undefined;
  readonly transBytes: readonly number[] | undefined;
  readonly bodyBytes: readonly number[];
  readonly matcherBytes: readonly number[];
  readonly matcherKey: string;
}

interface PreparedLang {
  readonly spec: LangSpec;
  readonly poolId: string;
  readonly embeds: readonly string[];
  readonly modeIdx: ReadonlyMap<string, number>;
  readonly rules: readonly EncodedRuleEntry[];
  readonly compiledModes: readonly CompiledModeIR[];
  readonly oldToNew: ReadonlyMap<number, number>;
}

export function escapeByteStr(s: string): string {
  let out = '"';
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    if (c === 10) out += "\\n";
    else if (c === 13) out += "\\r";
    else if (c === 9) out += "\\t";
    else if (c === 34) out += '\\"';
    else if (c === 92) out += "\\\\";
    else if (c >= 32 && c <= 126) out += s[i]!;
    else out += `\\x${c.toString(16).padStart(2, "0")}`;
  }
  return out + '"';
}

function prepareLang(
  lang: LangSpec,
  pool: PoolBuilder,
  extraEntryModes?: ReadonlySet<string>,
): PreparedLang {
  const modeIdx = new Map<string, number>();
  lang.modes.forEach((m, i) => {
    if (modeIdx.has(m.name)) {
      throw new Error(`${lang.name}: duplicate mode ${m.name}`);
    }
    modeIdx.set(m.name, i);
  });

  const checkPatSelfModes = (modeName: string, node: PatNode): void => {
    const selfModes: string[] = [];
    collectPatBindings(node, [], selfModes);
    for (const target of selfModes) {
      if (!modeIdx.has(target)) {
        throw new Error(`${lang.name}.${modeName}: unknown selfMode ${JSON.stringify(target)}`);
      }
    }
  };

  for (const m of lang.modes) {
    checkTrans(lang.name, modeIdx, m.newlineTrans);
    checkTrans(lang.name, modeIdx, m.defaultTrans);
    for (const r of m.rules) {
      checkTrans(lang.name, modeIdx, r.trans);
      if (r.op === VMOp.Pat) {
        checkPatSelfModes(m.name, r.node);
      } else if (r.op === VMOp.Number && r.suffix) {
        checkPatSelfModes(m.name, r.suffix.node);
      } else if (r.op === VMOp.Word) {
        for (const chk of r.checks ?? []) checkPatSelfModes(m.name, chk.node);
        checkTrans(lang.name, modeIdx, r.kindTrans?.trans);
        if (r.wordTrans?.length) {
          if (r.table === undefined || r.table < 0 || r.table >= lang.tables.length) {
            throw new Error(
              `${lang.name}.${m.name}: wordTrans requires a valid word table`,
            );
          }
          const tbl = lang.tables[r.table]!;
          const tableWords = new Set<string>();
          for (const [, ws] of tbl.groups) {
            for (const w of ws.split(/\s+/)) {
              if (w) tableWords.add(tbl.foldCase ? w.toLowerCase() : w);
            }
          }
          for (const wt of r.wordTrans) {
            const key = tbl.foldCase ? wt.word.toLowerCase() : wt.word;
            if (!tableWords.has(key)) {
              throw new Error(
                `${lang.name}.${m.name}: wordTrans word ${JSON.stringify(wt.word)} is not in the rule's word table`,
              );
            }
            checkTrans(lang.name, modeIdx, wt.trans);
          }
        }
        if (r.checks && r.checks.length > MAX_WORD_CHECKS) {
          throw new Error(
            `${lang.name}.${m.name}: word checks ${r.checks.length} > ${MAX_WORD_CHECKS}`,
          );
        }
      }
      if ("table" in r && r.table !== undefined) {
        if (r.table < 0 || r.table >= lang.tables.length) {
          throw new Error(`${lang.name}: invalid table idx ${r.table}`);
        }
      }
    }
  }

  if (lang.modes.length > 0) {
    const reachable = new Set<string>([
      lang.modes[0]!.name,
      ...(extraEntryModes ?? []),
    ]);
    const queue = [...reachable];
    const visitMode = (name: string | undefined) => {
      if (name && !reachable.has(name)) {
        reachable.add(name);
        queue.push(name);
      }
    };
    const visit = (t: { readonly mode?: string; readonly retMode?: string } | undefined) => {
      if (!t) return;
      visitMode(t.mode);
      visitMode(t.retMode);
    };
    const visitPat = (node: PatNode) => {
      const selfModes: string[] = [];
      collectPatBindings(node, [], selfModes);
      for (const target of selfModes) visitMode(target);
    };
    while (queue.length > 0) {
      const m = lang.modes[modeIdx.get(queue.shift()!)!]!;
      visit(m.newlineTrans as { readonly mode?: string; readonly retMode?: string } | undefined);
      visit(m.defaultTrans as { readonly mode?: string; readonly retMode?: string } | undefined);
      for (const r of m.rules) {
        visit(r.trans as { readonly mode?: string; readonly retMode?: string } | undefined);
        if (r.op === VMOp.Pat) {
          visitPat(r.node);
        } else if (r.op === VMOp.Number && r.suffix) {
          visitPat(r.suffix.node);
        } else if (r.op === VMOp.Word) {
          visit(r.kindTrans?.trans as { readonly mode?: string; readonly retMode?: string } | undefined);
          for (const wt of r.wordTrans ?? []) {
            visit(wt.trans as { readonly mode?: string; readonly retMode?: string } | undefined);
          }
          for (const chk of r.checks ?? []) visitPat(chk.node);
        }
      }
    }
    const dead = lang.modes.filter((m) => !reachable.has(m.name)).map((m) => m.name);
    if (dead.length > 0) {
      throw new Error(`${lang.name}: unreachable mode(s): ${dead.join(", ")}`);
    }
  }

  const expandRule = (r: RuleDef): RuleDef[] => {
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
  };

  // Initial rule pool deduplication.
  const rawPool: RuleDef[] = [];
  const rawIdsByKey = new Map<string, number>();
  const modeRuleIds: number[][] = [];
  for (const m of lang.modes) {
    const ids: number[] = [];
    for (const rawRule of m.rules) {
      for (const r of expandRule(rawRule)) {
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

  // Pre-compile every mode's 256-entry dispatch table and fast paths.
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

    const guardBytes = new Uint8Array(256);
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

    let identGuardMask: RangeMask | undefined;
    if (guardEntries.length > 0) {
      identGuardMask = rangeMaskFromMask(guardBytes);
    }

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

  const resolveModeIdx = (name: string): number => {
    const idx = modeIdx.get(name);
    if (idx === undefined) {
      throw new Error(`${lang.name}: unknown selfMode ${JSON.stringify(name)}`);
    }
    return idx;
  };
  const strIdx = pool.strIdx;
  const maskIdx = pool.maskIdx;
  const patOff = (node: PatNode): number => pool.patOff(node, embedIdx, resolveModeIdx);

  const rules: EncodedRuleEntry[] = [];
  for (const r of rulePool) {
    let hdrBase = 0;
    if (r.atLineStart) hdrBase |= VMHdrFlag.AtLineStart;
    if (r.prevMask !== undefined) {
      hdrBase |= VMHdrFlag.PrevMask;
      if (r.prevInvert) hdrBase |= VMHdrFlag.PrevInvert;
    }
    const prevMaskByte = r.prevMask !== undefined ? maskIdx(r.prevMask) : undefined;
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
        for (const s of r.lits) bodyBytes.push(strIdx(s));
        if (r.nextMask !== undefined) bodyBytes.push(maskIdx(r.nextMask));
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

        bodyBytes.push(sub, maskIdx(r.contMask), r.table ?? 0xff);
        if (sub & VMWordFlag.HasFallback) {
          bodyBytes.push(TOKEN_KIND_ID[r.fallbackKind!]);
        }
        if (r.wordTrans?.length) {
          bodyBytes.push(r.wordTrans.length);
          for (const wt of r.wordTrans) {
            bodyBytes.push(strIdx(wt.word), ...encodeTrans(wt.trans, modeIdx));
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
            maskIdx(chk.guardMask),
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
          bodyBytes.push(maskIdx(r.suffix.guardMask), off & 0xff, (off >>> 8) & 0xff);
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
        if (r.prefix) bodyBytes.push(strIdx(r.prefix));
        if (hasEscFlags) bodyBytes.push(r.escFlags!);
        break;
      }
      case VMOp.Comment: {
        let sub = 0;
        if (r.block) sub |= VMCommentFlag.Block;
        if (r.nested) sub |= VMCommentFlag.Nested;
        bodyBytes.push(sub);
        if (r.block) {
          bodyBytes.push(strIdx(r.open!), strIdx(r.close!));
        } else {
          bodyBytes.push(r.lits!.length);
          for (const s of r.lits!) bodyBytes.push(strIdx(s));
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
    rules.push({
      op: r.op,
      hdrBase,
      prevMaskByte,
      transBytes,
      bodyBytes,
      matcherBytes,
      matcherKey: matcherBytes.join(","),
    });
  }

  return {
    spec: lang,
    poolId: pool.id,
    embeds,
    modeIdx,
    rules,
    compiledModes,
    oldToNew,
  };
}

function finalizePool(
  pool: PoolBuilder,
  prepared: readonly PreparedLang[],
): EncodedLang[] {
  const counts = new Map<string, { count: number; bytes: readonly number[] }>();
  for (const pl of prepared) {
    for (const r of pl.rules) {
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
        (name) => {
          const idx = pl.modeIdx.get(name);
          if (idx === undefined) throw new Error(`${pl.spec.name}: missing selfMode ${name}`);
          return idx;
        },
      );

    const guardEntriesKeys: string[] = [];
    const litGuardsKeys: string[] = [];
    const singleLitsKeys: string[] = [];
    const chainsKeys: string[] = [];

    for (let mi = 0; mi < pl.compiledModes.length; mi++) {
      const cm = pl.compiledModes[mi]!;
      const geKey = cm.guardEntries.map(([b, c]) => `${b}:${c}`).join(",");
      const lgKey = cm.litGuards
        .map((lg) => `${lg.byte}:${pool.maskIdx(lg.mask)}:${lg.chainIdx}:${lg.emit}:${lg.trans.join(".")}`)
        .join(";");
      const slKey = cm.singleLits.map((sl) => `${sl.emit}:${sl.trans.join(".")}`).join(";");
      const chKey = cm.chains.map((ch) => ch.join(".")).join(";");

      let mflags = 0;
      if (cm.litGuards.length > 0) mflags |= VMModeFlag.HasLitGuard;
      if (cm.defaultKind !== 0) mflags |= VMModeFlag.HasDefaultKind;
      if (cm.newlineTrans[0] !== VMTransOp.Stay) {
        mflags |= VMModeFlag.HasNewlineTrans;
      }
      if (cm.defaultTrans[0] !== VMTransOp.Stay) {
        mflags |= VMModeFlag.HasDefaultTrans;
      }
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

      // Check whether full guardChain (identGuard + litGuards) matches an earlier mode.
      let guardInherit = -1;
      if (mflags & (VMModeFlag.HasIdentGuard | VMModeFlag.HasLitGuard)) {
        for (let bi = 0; bi < mi && bi < 128; bi++) {
          if (guardEntriesKeys[bi] === geKey && litGuardsKeys[bi] === lgKey) {
            guardInherit = bi;
            break;
          }
        }
      }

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
          code.push(pool.maskIdx(cm.numSuffix!.guardMask), off & 0xff, (off >>> 8) & 0xff);
        }
      }

      let slInherit = -1;
      if (cm.singleLits.length > 0) {
        for (let bi = 0; bi < mi && bi < 128; bi++) {
          if (singleLitsKeys[bi] === slKey) {
            slInherit = bi;
            break;
          }
        }
      }
      if (slInherit >= 0) {
        code.push(0x80 | slInherit);
      } else {
        code.push(cm.singleLits.length);
        for (const sl of cm.singleLits) code.push(sl.emit, ...sl.trans);
      }

      let chInherit = -1;
      if (cm.chains.length > 0) {
        for (let bi = 0; bi < mi && bi < 128; bi++) {
          if (chainsKeys[bi] === chKey) {
            chInherit = bi;
            break;
          }
        }
      }
      if (chInherit >= 0) {
        code.push(0x80 | chInherit);
      } else {
        code.push(cm.chains.length);
        for (const ch of cm.chains) code.push(ch.length, ...ch);
      }

      guardEntriesKeys.push(geKey);
      litGuardsKeys.push(lgKey);
      singleLitsKeys.push(slKey);
      chainsKeys.push(chKey);

      const rle = rleEncode256(cm.action);
      let bestDelta: number[] | null = null;
      let bestLen = rle.length;
      for (let bi = 0; bi < mi; bi++) {
        const baseAct = pl.compiledModes[bi]!.action;
        let diffCount = 0;
        for (let b = 0; b < 256; b++) {
          if (cm.action[b] !== baseAct[b]) diffCount++;
        }
        if (diffCount <= 255 && 3 + diffCount * 2 < bestLen) {
          bestLen = 3 + diffCount * 2;
          const delta: number[] = [0, bi, diffCount];
          for (let b = 0; b < 256; b++) {
            if (cm.action[b] !== baseAct[b]) delta.push(b, cm.action[b]!);
          }
          bestDelta = delta;
        }
      }
      code.push(...(bestDelta ?? rle));
    }

    encoded.push({
      spec: pl.spec,
      poolId: pl.poolId,
      startMode: 0,
      embeds: pl.embeds,
      code,
    });
  }
  return encoded;
}

export function encodeLang(
  lang: LangSpec,
  extraEntryModes?: ReadonlySet<string>,
): EncodedLang & { readonly pool: EncodedPool } {
  const pool = createPoolBuilder(lang.rustCfg ? lang.name : lang.group, lang.rustCfg);
  const prepared = prepareLang(lang, pool, extraEntryModes);
  const [enc] = finalizePool(pool, [prepared]);
  return {
    ...enc!,
    pool: {
      id: pool.id,
      rustCfg: pool.rustCfg,
      strings: pool.strings,
      masks: pool.masks,
      patCode: pool.patCode,
      ruleCode: pool.ruleCode,
    },
  };
}

export function encodeAllLangs(langs: readonly LangSpec[]): EncodedBundle {
  const derivedEntries = new Map<string, Set<string>>();
  for (const lang of langs) {
    if (lang.baseLang && lang.entryMode) {
      let set = derivedEntries.get(lang.baseLang);
      if (!set) {
        set = new Set<string>();
        derivedEntries.set(lang.baseLang, set);
      }
      set.add(lang.entryMode);
    }
  }

  const poolBuilders = new Map<string, PoolBuilder>();
  const preparedByPool = new Map<string, PreparedLang[]>();
  for (const lang of langs) {
    if (lang.baseLang) continue;
    const poolId = lang.rustCfg ? lang.name : lang.group;
    let pool = poolBuilders.get(poolId);
    if (!pool) {
      pool = createPoolBuilder(poolId, lang.rustCfg);
      poolBuilders.set(poolId, pool);
      preparedByPool.set(poolId, []);
    }
    preparedByPool.get(poolId)!.push(prepareLang(lang, pool, derivedEntries.get(lang.name)));
  }

  const byName = new Map<string, EncodedLang>();
  const pools: EncodedPool[] = [];
  for (const [poolId, pool] of poolBuilders) {
    const encodedList = finalizePool(pool, preparedByPool.get(poolId)!);
    for (const enc of encodedList) byName.set(enc.spec.name, enc);
    pools.push({
      id: pool.id,
      rustCfg: pool.rustCfg,
      strings: pool.strings,
      masks: pool.masks,
      patCode: pool.patCode,
      ruleCode: pool.ruleCode,
    });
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
      baseLang: lang.baseLang,
      startMode,
      embeds: base.embeds,
      code: [],
    });
  }
  return { pools, langs: result };
}
