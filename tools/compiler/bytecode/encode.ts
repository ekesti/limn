import {
  type LangSpec,
  MAX_DIRECT_RULES,
  MAX_EMIT_TRANS_SLOTS,
  type RuleDef,
  TOKEN_KIND_ID,
  VMAct,
  VMCommentFlag,
  VMHdrFlag,
  VMLitFlag,
  VMModeFlag,
  VMNumFlag,
  VMOp,
  VMQuotedFlag,
  VMTransOp,
  VMWordFlag,
} from "../dsl/ir.ts";
import type { PatNode } from "../dsl/pat.ts";
import {
  canEmitSingle,
  checkTrans,
  collectIdentGuard,
  collectLitGuard,
  type CompiledModeIR,
  encodeTrans,
  isFastIdentRule,
  type LitGuardSlot,
  maskStrFromSet,
  registerRuleCands,
  rleEncode256,
  type SingleLitSlot,
} from "./dispatch.ts";
import { compilePat, type PatCompileCtx } from "./pat.ts";

export interface EncodedLang {
  readonly spec: LangSpec;
  readonly baseLang?: string;
  readonly startMode: number;
  readonly strings: readonly string[];
  readonly masks: readonly string[];
  readonly embeds: readonly string[];
  readonly patCode: readonly number[];
  readonly code: readonly number[];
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

export function encodeLang(lang: LangSpec): EncodedLang {
  const modeIdx = new Map<string, number>();
  lang.modes.forEach((m, i) => {
    if (modeIdx.has(m.name)) {
      throw new Error(`${lang.name}: duplicate mode ${m.name}`);
    }
    modeIdx.set(m.name, i);
  });

  for (const m of lang.modes) {
    checkTrans(lang.name, modeIdx, m.newlineTrans);
    checkTrans(lang.name, modeIdx, m.defaultTrans);
    for (const r of m.rules) {
      checkTrans(lang.name, modeIdx, r.trans);
      if (r.op === VMOp.Word) {
        checkTrans(lang.name, modeIdx, r.kwdTrans);
        if (r.wordTrans) {
          for (const wt of r.wordTrans) {
            if (wt.word === "*") {
              throw new Error(`${lang.name}: use kwdTrans instead of wordTrans "*"`);
            }
            checkTrans(lang.name, modeIdx, wt.trans);
          }
        }
      }
      if ("table" in r && r.table !== undefined) {
        if (r.table < 0 || r.table >= lang.tables.length) {
          throw new Error(`${lang.name}: invalid table idx ${r.table}`);
        }
      }
    }
  }

  const expandRule = (r: RuleDef): RuleDef[] => {
    if (r.op !== VMOp.Lit || r.lits.length <= 1) return [r];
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
    for (const rIdx of rIds) registerRuleCands(cands, rawPool[rIdx]!, rIdx);

    let fastIdentIdx = -1;
    for (let b = 0; b < 256; b++) {
      const cs = cands[b]!;
      if (cs.length === 1 && isFastIdentRule(rawPool[cs[0]!]!)) {
        fastIdentIdx = cs[0]!;
        break;
      }
    }

    const skipSpaces = !!m.skipSpaces;
    const defaultKind = TOKEN_KIND_ID[m.defaultKind ?? "plain"];
    const newlineTrans = encodeTrans(m.newlineTrans, modeIdx);
    const defaultTrans = encodeTrans(m.defaultTrans, modeIdx);
    let numTrans = [VMTransOp.Stay];
    const mergeWSNL =
      skipSpaces && cands[10]!.length === 0 && newlineTrans[0] === VMTransOp.Stay;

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
          throw new Error(`${lang.name}.${m.name}: chain count > ${256 - VMAct.ChainBase}`);
        }
        chains.push([...cs]);
        chainMap.set(key, idx);
      }
      return idx;
    };

    const guardBytes = new Set<number>();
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
          action[b] = VMAct.IdentFast;
          referencedRules.add(rIdx);
        } else if (
          r.op === VMOp.Number &&
          !r.dotLeading &&
          !r.atLineStart &&
          !r.prevNot &&
          !r.boundaryBytes
        ) {
          numTrans = encodeTrans(r.trans, modeIdx);
          action[b] = VMAct.NumberFast;
        } else if (
          r.op === VMOp.Quoted &&
          !r.atLineStart &&
          !r.prevNot &&
          !r.boundaryBytes &&
          !r.triple &&
          !r.prefix &&
          !r.doubledQuote &&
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
          !r.prevNot &&
          !r.boundaryBytes &&
          (!r.trans || r.trans.op === "stay") &&
          !r.caseInsensitive &&
          !r.requireSpaceAfter &&
          !r.nextBytes &&
          r.emit &&
          r.emit !== "plain" &&
          canEmitSingle(r.lits, b)
        ) {
          action[b] = VMAct.EmitSingleBase + TOKEN_KIND_ID[r.emit];
        } else if (
          r.op === VMOp.Lit &&
          !r.atLineStart &&
          !r.prevNot &&
          !r.boundaryBytes &&
          !r.caseInsensitive &&
          !r.requireSpaceAfter &&
          !r.nextBytes &&
          r.lits.length === 1 &&
          r.lits[0]!.length === 1 &&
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
              maskStr: lg.maskStr,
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

    let identGuardMask: string | undefined;
    if (guardEntries.length > 0) {
      identGuardMask = maskStrFromSet(guardBytes);
    }

    compiledModes.push({
      defaultKind,
      newlineTrans,
      defaultTrans,
      numTrans,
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

  // Prune unreferenced rules (e.g., single-byte lits promoted to EmitSingle/EmitTrans)
  // and remap rule indices compactly.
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

  // Finalize action direct tags & remapped rule indices per mode.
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
            throw new Error(`${lang.name}.${mName}: chain count > ${256 - VMAct.ChainBase}`);
          }
          cm.chains.push([newIdx]);
          chainMap.set(key, cIdx);
        }
        cm.action[b] = VMAct.ChainBase + cIdx;
      }
    }
  }

  const strings: string[] = [];
  const strMap = new Map<string, number>();
  const strIdx = (s: string): number => {
    let idx = strMap.get(s);
    if (idx === undefined) {
      idx = strings.length;
      if (idx > 254) throw new Error(`${lang.name}: string pool > 254`);
      strings.push(s);
      strMap.set(s, idx);
    }
    return idx;
  };

  const masks: string[] = [];
  const maskMap = new Map<string, number>();
  const maskIdx = (s: string): number => {
    let idx = maskMap.get(s);
    if (idx === undefined) {
      idx = masks.length;
      if (idx > 254) throw new Error(`${lang.name}: mask pool > 254`);
      masks.push(s);
      maskMap.set(s, idx);
    }
    return idx;
  };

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

  const patCode: number[] = [];
  const patMap = new Map<string, number>();
  const patCtx: PatCompileCtx = { strIdx, maskIdx, embedIdx, buf: patCode };
  const patOff = (node: PatNode): number => {
    const key = JSON.stringify(node);
    let off = patMap.get(key);
    if (off === undefined) {
      off = compilePat(node, patCtx);
      patMap.set(key, off);
    }
    return off;
  };

  const code: number[] = [rulePool.length, lang.modes.length];

  for (const r of rulePool) {
    code.push(r.op);
    let hdr = 0;
    if (r.atLineStart) hdr |= VMHdrFlag.AtLineStart;
    if (r.prevNot) hdr |= VMHdrFlag.PrevNot;
    if (r.boundaryBytes) hdr |= VMHdrFlag.Boundary;
    if (r.trans && r.trans.op !== "stay") hdr |= VMHdrFlag.Trans;
    code.push(hdr);

    if (r.prevNot) code.push(r.prevNot);
    if (r.boundaryBytes) code.push(maskIdx(r.boundaryBytes));
    if (r.trans && r.trans.op !== "stay") {
      code.push(...encodeTrans(r.trans, modeIdx));
    }

    switch (r.op) {
      case VMOp.Lit: {
        let sub = 0;
        if (r.caseInsensitive) sub |= VMLitFlag.CaseInsensitive;
        if (r.requireSpaceAfter) sub |= VMLitFlag.RequireSpaceAfter;
        if (r.nextBytes) sub |= VMLitFlag.HasNextMask;
        code.push(TOKEN_KIND_ID[r.emit ?? "plain"], sub, r.lits.length);
        for (const s of r.lits) code.push(strIdx(s));
        if (r.nextBytes) code.push(maskIdx(r.nextBytes));
        break;
      }
      case VMOp.Word: {
        let sub = 0;
        if (r.requireTableHit) sub |= VMWordFlag.RequireTableHit;
        if (r.callParenSpaces) sub |= VMWordFlag.CallParen;
        if (r.bangMacro) sub |= VMWordFlag.BangMacro;
        if (r.extraContBytes) sub |= VMWordFlag.HasExtraCont;
        if (r.fallbackKind && r.fallbackKind !== "plain") {
          sub |= VMWordFlag.HasFallback;
        }
        if (r.wordTrans?.length) sub |= VMWordFlag.HasWordTrans;
        if (r.kwdTrans && r.kwdTrans.op !== "stay") sub |= VMWordFlag.HasKwdTrans;
        if (r.prePat) sub |= VMWordFlag.HasPrePat;
        if (r.afterPat) sub |= VMWordFlag.HasAfterPat;
        if (r.kwdCallPat) sub |= VMWordFlag.HasKwdCallPat;

        code.push(
          sub & 0xff,
          (sub >>> 8) & 0xff,
          r.contCC,
          r.table ?? 0xff,
        );
        if (r.extraContBytes) code.push(maskIdx(r.extraContBytes));
        if (sub & VMWordFlag.HasFallback) {
          code.push(TOKEN_KIND_ID[r.fallbackKind!]);
        }
        if (r.wordTrans?.length) {
          code.push(r.wordTrans.length);
          for (const wt of r.wordTrans) {
            code.push(strIdx(wt.word), ...encodeTrans(wt.trans, modeIdx));
          }
        }
        if (sub & VMWordFlag.HasKwdTrans) {
          code.push(...encodeTrans(r.kwdTrans, modeIdx));
        }
        if (r.prePat) {
          const off = patOff(r.prePat.node);
          code.push(maskIdx(r.prePat.guardBytes), off & 0xff, (off >>> 8) & 0xff);
        }
        if (r.afterPat) {
          const off = patOff(r.afterPat.node);
          code.push(
            TOKEN_KIND_ID[r.afterPat.kind ?? "func"],
            maskIdx(r.afterPat.guardBytes),
            off & 0xff,
            (off >>> 8) & 0xff,
          );
        }
        if (r.kwdCallPat) {
          const off = patOff(r.kwdCallPat.node);
          code.push(
            r.kwdCallPat.skipTable,
            maskIdx(r.kwdCallPat.guardBytes),
            off & 0xff,
            (off >>> 8) & 0xff,
          );
        }
        break;
      }
      case VMOp.Number: {
        code.push(r.dotLeading ? VMNumFlag.DotLeading : 0);
        break;
      }
      case VMOp.Quoted: {
        let sub = 0;
        if (r.multiline) sub |= VMQuotedFlag.Multiline;
        if (r.raw) sub |= VMQuotedFlag.Raw;
        if (r.escapes) sub |= VMQuotedFlag.Escapes;
        if (r.triple) sub |= VMQuotedFlag.Triple;
        if (r.prefix) sub |= VMQuotedFlag.HasPrefix;
        if (r.colonKey) sub |= VMQuotedFlag.ColonKey;
        if (r.doubledQuote) sub |= VMQuotedFlag.DoubledQuote;
        if (r.prefixFold) sub |= VMQuotedFlag.PrefixFold;
        code.push(r.quoteByte, TOKEN_KIND_ID[r.emit ?? "plain"], sub);
        if (r.prefix) code.push(strIdx(r.prefix));
        break;
      }
      case VMOp.Comment: {
        let sub = 0;
        if (r.block) sub |= VMCommentFlag.Block;
        if (r.nested) sub |= VMCommentFlag.Nested;
        if (r.emitTodo) sub |= VMCommentFlag.EmitTodo;
        code.push(sub);
        if (r.block) {
          code.push(strIdx(r.open!), strIdx(r.close!));
        } else {
          code.push(r.lits!.length);
          for (const s of r.lits!) code.push(strIdx(s));
        }
        break;
      }
      case VMOp.Pat: {
        const off = patOff(r.node);
        code.push(off & 0xff, (off >>> 8) & 0xff);
        break;
      }
    }
  }

  for (const cm of compiledModes) {
    let mflags = 0;
    if (cm.litGuards.length > 0) mflags |= VMModeFlag.HasLitGuard;
    if (cm.defaultKind !== 0) mflags |= VMModeFlag.HasDefaultKind;
    if (cm.newlineTrans[0] !== VMTransOp.Stay) mflags |= VMModeFlag.HasNewlineTrans;
    if (cm.defaultTrans[0] !== VMTransOp.Stay) mflags |= VMModeFlag.HasDefaultTrans;
    if (cm.fastIdentIdx >= 0) mflags |= VMModeFlag.HasFastIdent;
    if (cm.identGuardMask !== undefined) mflags |= VMModeFlag.HasIdentGuard;
    if (cm.fastQuoted.length > 0) mflags |= VMModeFlag.HasFastQuoted;
    if (cm.numTrans[0] !== VMTransOp.Stay) mflags |= VMModeFlag.HasNumTrans;

    code.push(mflags);
    if (mflags & VMModeFlag.HasDefaultKind) code.push(cm.defaultKind);
    if (mflags & VMModeFlag.HasNewlineTrans) code.push(...cm.newlineTrans);
    if (mflags & VMModeFlag.HasDefaultTrans) code.push(...cm.defaultTrans);
    if (mflags & VMModeFlag.HasFastIdent) code.push(oldToNew.get(cm.fastIdentIdx)!);
    if (mflags & VMModeFlag.HasIdentGuard) {
      code.push(maskIdx(cm.identGuardMask!), cm.guardEntries.length);
      for (const [b, cIdx] of cm.guardEntries) code.push(b, cIdx);
    }
    if (mflags & VMModeFlag.HasLitGuard) {
      code.push(cm.litGuards.length);
      for (const lg of cm.litGuards) {
        code.push(lg.byte, maskIdx(lg.maskStr), lg.chainIdx, lg.emit, ...lg.trans);
      }
    }
    if (mflags & VMModeFlag.HasFastQuoted) {
      code.push(cm.fastQuoted.length, ...cm.fastQuoted);
    }
    if (mflags & VMModeFlag.HasNumTrans) code.push(...cm.numTrans);

    code.push(cm.singleLits.length);
    for (const sl of cm.singleLits) code.push(sl.emit, ...sl.trans);

    code.push(cm.chains.length);
    for (const ch of cm.chains) code.push(ch.length, ...ch);

    code.push(...rleEncode256(cm.action));
  }

  return { spec: lang, startMode: 0, strings, masks, embeds, patCode, code };
}

export function encodeAllLangs(langs: readonly LangSpec[]): EncodedLang[] {
  const byName = new Map<string, EncodedLang>();
  const out: EncodedLang[] = [];
  for (const lang of langs) {
    if (!lang.baseLang) {
      const enc = encodeLang(lang);
      byName.set(lang.name, enc);
      out.push(enc);
    }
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
      throw new Error(`${lang.name}: unknown entryMode ${lang.entryMode} in ${lang.baseLang}`);
    }
    result.push({
      spec: lang,
      baseLang: lang.baseLang,
      startMode,
      strings: [],
      masks: [],
      embeds: base.embeds,
      patCode: [],
      code: [],
    });
  }
  return result;
}
