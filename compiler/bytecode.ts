import {
  CCBit,
  type LangSpec,
  MAX_DIRECT_RULES,
  MAX_EMIT_TRANS_SLOTS,
  type RuleDef,
  TOKEN_KIND_ID,
  type TransSpec,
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
} from "./ir.ts";
import { compilePat, type PatCompileCtx, type PatNode } from "./pat.ts";
import { VM_LANGS } from "../grammars/index.ts";

export interface EncodedLang {
  readonly spec: LangSpec;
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

const BYTE_CC = new Uint8Array(256);
for (let b = 0; b < 256; b++) {
  let c = 0;
  if ((b >= 97 && b <= 122) || (b >= 65 && b <= 90)) c |= CCBit.Alpha;
  else if (b >= 48 && b <= 57) c |= CCBit.Digit;
  else if (b === 95) c |= CCBit.Under;
  else if (b >= 0x80) c |= CCBit.NonASCII;
  else if (b === 45) c |= CCBit.Hyphen;
  else if (b === 46) c |= CCBit.Dot;
  else if (b === 58) c |= CCBit.Colon;
  if (b !== 32 && b !== 9 && b !== 13 && b !== 10) c |= CCBit.NonSpace;
  BYTE_CC[b] = c;
}

function byteSetOf(s: string | undefined): Set<number> {
  const out = new Set<number>();
  if (!s) return out;
  for (let i = 0; i < s.length; i++) out.add(s.charCodeAt(i) & 0xff);
  return out;
}

function checkTrans(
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
    case "resetIfEmpty":
      return [VMTransOp.ResetIfEmpty, modeIdx.get(t.mode)!];
    case "popReconsume":
      return [VMTransOp.PopReconsume];
    case "setReconsume":
      return [VMTransOp.SetReconsume, modeIdx.get(t.mode)!];
  }
}

function addCand(cands: number[][], b: number, rIdx: number): void {
  const cs = cands[b]!;
  if (cs.length > 0 && cs[cs.length - 1] === rIdx) return;
  cs.push(rIdx);
}

function addLitCand(cands: number[][], first: number, rIdx: number, fold: boolean): void {
  addCand(cands, first, rIdx);
  if (fold) {
    if (first >= 65 && first <= 90) addCand(cands, first + 32, rIdx);
    else if (first >= 97 && first <= 122) addCand(cands, first - 32, rIdx);
  }
}

function registerRuleCands(cands: number[][], r: RuleDef, rIdx: number): void {
  switch (r.op) {
    case VMOp.Lit:
      for (const s of r.lits) {
        if (s.length > 0) addLitCand(cands, s.charCodeAt(0) & 0xff, rIdx, !!r.caseInsensitive);
      }
      break;
    case VMOp.Word: {
      const extra = byteSetOf(r.extraStartBytes);
      for (let b = 0; b < 256; b++) {
        if ((BYTE_CC[b]! & r.startCC) !== 0 || extra.has(b)) addCand(cands, b, rIdx);
      }
      break;
    }
    case VMOp.Number:
      if (r.dotLeading) {
        addCand(cands, 46, rIdx);
      } else {
        for (let b = 48; b <= 57; b++) addCand(cands, b, rIdx);
      }
      break;
    case VMOp.Quoted:
      if (r.prefix && r.prefix.length > 0) {
        addCand(cands, r.prefix.charCodeAt(0) & 0xff, rIdx);
      } else {
        addCand(cands, r.quoteByte, rIdx);
      }
      break;
    case VMOp.Comment:
      if (r.block) {
        if (r.open && r.open.length > 0) addCand(cands, r.open.charCodeAt(0) & 0xff, rIdx);
      } else {
        for (const s of r.lits ?? []) {
          if (s.length > 0) addCand(cands, s.charCodeAt(0) & 0xff, rIdx);
        }
      }
      break;
    case VMOp.Pat: {
      if (r.allNonNl) {
        for (let b = 0; b < 256; b++) {
          if (b !== 10) addCand(cands, b, rIdx);
        }
      } else if (r.notFirstBytes) {
        const excluded = byteSetOf(r.notFirstBytes);
        for (let b = 0; b < 256; b++) {
          if (!excluded.has(b)) addCand(cands, b, rIdx);
        }
      } else {
        const firstCC = r.firstCC ?? 0;
        const firstBytes = byteSetOf(r.firstBytes);
        for (let b = 0; b < 256; b++) {
          if ((BYTE_CC[b]! & firstCC) !== 0 || firstBytes.has(b)) addCand(cands, b, rIdx);
        }
      }
      break;
    }
  }
}

function isFastIdentRule(r: RuleDef): boolean {
  return (
    r.op === VMOp.Word &&
    !r.atLineStart &&
    !r.prevNot &&
    !r.boundaryBytes &&
    !r.requireTableHit
  );
}

function canEmitSingle(lits: readonly string[], b: number): boolean {
  for (const s of lits) {
    if (s.length > 1 && (s.charCodeAt(0) & 0xff) === b) return false;
  }
  return true;
}

function patSecondBytes(node: PatNode, b: number): Set<number> | null {
  if (node.p === "seq") {
    const items = node.items.filter((it) => it.p !== "mark");
    if (items.length === 0) return null;
    const first = items[0]!;
    if (first.p === "lit" && !first.fold && first.s.length > 0) {
      if ((first.s.charCodeAt(0) & 0xff) !== b) return new Set();
      if (first.s.length >= 2) return new Set([first.s.charCodeAt(1) & 0xff]);
      const second = items[1];
      if (!second) return null;
      if (second.p === "lit" && !second.fold && second.s.length > 0) {
        return new Set([second.s.charCodeAt(0) & 0xff]);
      }
      if (second.p === "capRun" && second.mode === 0 && second.min >= 1) {
        return byteSetOf(second.bytes);
      }
      if (second.p === "cls" && !second.cc && second.bytes) {
        return byteSetOf(second.bytes);
      }
      return null;
    }
    if (first.p === "choice") {
      // e.g. seq(choice("br","cr","r"), capRun("#", 1), ...)
      const out = new Set<number>();
      for (const alt of first.alts) {
        const sub = patSecondBytes({ p: "seq", items: [alt, ...items.slice(1)] }, b);
        if (sub === null) return null;
        for (const x of sub) out.add(x);
      }
      return out;
    }
    return null;
  }
  if (node.p === "choice") {
    const out = new Set<number>();
    for (const alt of node.alts) {
      const sub = patSecondBytes(alt, b);
      if (sub === null) return null;
      for (const x of sub) out.add(x);
    }
    return out;
  }
  return null;
}

function ruleSecondBytes(r: RuleDef, b: number): Set<number> | null {
  if (r.atLineStart || r.prevNot || r.boundaryBytes) return null;
  const out = new Set<number>();
  if (r.op === VMOp.Lit) {
    if (r.caseInsensitive || r.requireSpaceAfter) return null;
    for (const s of r.lits) {
      if (s.length === 0 || (s.charCodeAt(0) & 0xff) !== b) continue;
      if (s.length >= 2) {
        out.add(s.charCodeAt(1) & 0xff);
      } else if (r.nextBytes) {
        for (const nb of byteSetOf(r.nextBytes)) out.add(nb);
      } else {
        return null;
      }
    }
    return out.size > 0 ? out : null;
  }
  if (r.op === VMOp.Number) {
    if (r.dotLeading && b === 46) {
      for (let d = 48; d <= 57; d++) out.add(d);
      return out;
    }
    return null;
  }
  if (r.op === VMOp.Quoted) {
    if (!r.prefix || r.prefix.length === 0 || (r.prefix.charCodeAt(0) & 0xff) !== b) {
      return null;
    }
    out.add(r.prefix.length >= 2 ? r.prefix.charCodeAt(1) & 0xff : r.quoteByte);
    return out;
  }
  if (r.op === VMOp.Comment) {
    if (r.block) {
      if (!r.open || r.open.length < 2 || (r.open.charCodeAt(0) & 0xff) !== b) return null;
      out.add(r.open.charCodeAt(1) & 0xff);
      return out;
    }
    for (const s of r.lits ?? []) {
      if (s.length === 0 || (s.charCodeAt(0) & 0xff) !== b) continue;
      if (s.length < 2) return null;
      out.add(s.charCodeAt(1) & 0xff);
    }
    return out.size > 0 ? out : null;
  }
  if (r.op === VMOp.Pat) {
    const sub = patSecondBytes(r.node, b);
    return sub && sub.size > 0 ? sub : null;
  }
  return null;
}

function maskStrFromSet(bytes: ReadonlySet<number>): string {
  return [...bytes]
    .sort((a, b) => a - b)
    .map((x) => String.fromCharCode(x))
    .join("");
}

function collectIdentGuard(
  b: number,
  cs: readonly number[],
  rules: readonly RuleDef[],
  fastIdentIdx: number,
  guardBytes: Set<number>,
): boolean {
  if (fastIdentIdx < 0 || cs.length < 2 || cs[cs.length - 1] !== fastIdentIdx) {
    return false;
  }
  const local = new Set<number>();
  for (let i = 0; i < cs.length - 1; i++) {
    const sub = ruleSecondBytes(rules[cs[i]!]!, b);
    if (sub === null) return false;
    for (const x of sub) local.add(x);
  }
  for (const x of local) guardBytes.add(x);
  return true;
}

interface LitGuardSlot {
  readonly byte: number;
  readonly maskStr: string;
  readonly chainIdx: number;
  readonly emit: number;
  readonly trans: number[];
}

function collectLitGuard(
  b: number,
  cs: readonly number[],
  rules: readonly RuleDef[],
): { maskStr: string; emit: number; transSpec: TransSpec | undefined } | null {
  if (cs.length < 2) return null;
  const last = rules[cs[cs.length - 1]!]!;
  if (
    last.op !== VMOp.Lit ||
    last.atLineStart ||
    last.prevNot ||
    last.boundaryBytes ||
    last.caseInsensitive ||
    last.requireSpaceAfter ||
    last.nextBytes ||
    last.lits.length !== 1 ||
    last.lits[0]!.length !== 1 ||
    (last.lits[0]!.charCodeAt(0) & 0xff) !== b
  ) {
    return null;
  }
  const local = new Set<number>();
  for (let i = 0; i < cs.length - 1; i++) {
    const sub = ruleSecondBytes(rules[cs[i]!]!, b);
    if (sub === null) return null;
    for (const x of sub) local.add(x);
  }
  return {
    maskStr: maskStrFromSet(local),
    emit: TOKEN_KIND_ID[last.emit ?? "plain"],
    transSpec: last.trans,
  };
}

interface SingleLitSlot {
  readonly emit: number;
  readonly trans: number[];
}

interface CompiledModeIR {
  readonly defaultKind: number;
  readonly newlineTrans: number[];
  readonly defaultTrans: number[];
  readonly numTrans: number[];
  readonly fastIdentIdx: number;
  readonly identGuardMask: string | undefined;
  readonly guardEntries: Array<readonly [byte: number, chainIdx: number]>;
  readonly litGuards: LitGuardSlot[];
  readonly fastQuoted: number[];
  readonly singleLits: SingleLitSlot[];
  readonly chains: number[][];
  readonly action: Uint8Array;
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

function encodeLang(lang: LangSpec): EncodedLang {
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
      if (r.op === VMOp.Word && r.wordTrans) {
        for (const wt of r.wordTrans) checkTrans(lang.name, modeIdx, wt.trans);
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
          !r.requireNonIdentAfter &&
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
          // Tentatively mark direct; remap after pruning unused rules.
          referencedRules.add(rIdx);
          action[b] = VMAct.DirectBase; // placeholder, filled in remap pass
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

    // Store raw direct rule indices in a side pass after rule pruning.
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
    const rIds = modeRuleIds[mi]!;
    const cands: number[][] = Array.from({ length: 256 }, () => []);
    for (const rIdx of rIds) registerRuleCands(cands, rawPool[rIdx]!, rIdx);

    const chainMap = new Map<string, number>();
    cm.chains.forEach((ch, idx) => {
      for (let k = 0; k < ch.length; k++) ch[k] = oldToNew.get(ch[k]!)!;
      chainMap.set(ch.join(","), idx);
    });
    for (let k = 0; k < cm.fastQuoted.length; k++) {
      cm.fastQuoted[k] = oldToNew.get(cm.fastQuoted[k]!)!;
    }
    for (let b = 0; b < 256; b++) {
      if (cm.action[b] !== VMAct.DirectBase) continue;
      const newIdx = oldToNew.get(cands[b]![0]!)!;
      if (newIdx < MAX_DIRECT_RULES) {
        cm.action[b] = VMAct.DirectBase + newIdx;
      } else {
        const key = String(newIdx);
        let cIdx = chainMap.get(key);
        if (cIdx === undefined) {
          cIdx = cm.chains.length;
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
        if (r.extraStartBytes) sub |= VMWordFlag.HasExtraStart;
        if (r.extraContBytes) sub |= VMWordFlag.HasExtraCont;
        if (r.fallbackKind && r.fallbackKind !== "plain") {
          sub |= VMWordFlag.HasFallback;
        }
        if (r.wordTrans?.length) sub |= VMWordFlag.HasWordTrans;
        if (r.prePat) sub |= VMWordFlag.HasPrePat;
        if (r.afterPat) sub |= VMWordFlag.HasAfterPat;
        if (r.kwdCallPat) sub |= VMWordFlag.HasKwdCallPat;

        code.push(
          sub & 0xff,
          (sub >>> 8) & 0xff,
          r.startCC,
          r.contCC,
          r.table ?? 0xff,
        );
        if (r.extraStartBytes) code.push(maskIdx(r.extraStartBytes));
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
        let sub = 0;
        if (r.dotLeading) sub |= VMNumFlag.DotLeading;
        if (r.requireNonIdentAfter) sub |= VMNumFlag.RequireNonIdentAfter;
        code.push(sub);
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

  return { spec: lang, strings, masks, embeds, patCode, code };
}

export const ENCODED_LANGS: readonly EncodedLang[] = VM_LANGS.map(encodeLang);
