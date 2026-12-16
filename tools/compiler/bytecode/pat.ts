import {
  type PatNode,
  type RangeMask,
  TOKEN_KIND_ID,
  walkPat,
} from "../ir.ts";
import { MAX_MARK_SLOTS, PatEmbedFlag, PatOp } from "../vm-format.ts";

export interface PatCompileCtx {
  readonly strIdx: (s: string) => number;
  readonly maskIdx: (mask: RangeMask) => number;
  readonly embedIdx: (name: string) => number;
  readonly modeIdx: (name: string) => number;
  readonly subPatOff: (node: PatNode) => number;
  readonly inlinePat2?: ReadonlySet<string>;
  readonly buf: number[];
}

interface SlotAlloc {
  readonly named: ReadonlyMap<string, number>;
  readonly tempBase: number;
  tempDepth: number;
}

function buildSlotAlloc(root: PatNode): SlotAlloc {
  const named = new Map<string, number>();
  const reads = new Set<string>();

  const write = (name: string): void => {
    if (!name) throw new Error("pat mark slot name must be non-empty");
    if (!named.has(name)) {
      const idx = named.size;
      if (idx >= MAX_MARK_SLOTS) {
        throw new Error(
          `pat uses >${MAX_MARK_SLOTS} named mark slots (at ${JSON.stringify(name)})`,
        );
      }
      named.set(name, idx);
    }
  };

  walkPat(
    root,
    (node) => {
      switch (node.p) {
        case "mark":
          write(node.slot);
          break;
        case "balanced":
          if (node.innerEndSlot !== undefined) write(node.innerEndSlot);
          if (node.outerEndSlot !== undefined) write(node.outerEndSlot);
          break;
        case "until":
          if (node.endSlot !== undefined) write(node.endSlot);
          break;
        case "scanDelimClose":
        case "scanLineClose":
          reads.add(node.capA);
          reads.add(node.capB);
          if (node.bodyEndSlot !== undefined) write(node.bodyEndSlot);
          if (node.closeEndSlot !== undefined) write(node.closeEndSlot);
          break;
        case "scanIndentBlock":
          reads.add(node.blockStartSlot);
          if (node.indentA !== undefined) reads.add(node.indentA);
          if (node.indentB !== undefined) reads.add(node.indentB);
          write(node.bodyStartSlot);
          write(node.bodyEndSlot);
          break;
        case "emit":
          reads.add(node.a);
          reads.add(node.b);
          break;
        case "emitTable":
          reads.add(node.a);
          reads.add(node.b);
          reads.add(node.lookupA);
          reads.add(node.lookupB);
          break;
        case "embed":
          reads.add(node.a);
          reads.add(node.b);
          if (node.captureSlots) {
            reads.add(node.captureSlots[0]);
            reads.add(node.captureSlots[1]);
          }
          break;
        default:
          break;
      }
    },
    { descendBalancedSkip: false },
  );

  for (const name of reads) {
    if (!named.has(name)) {
      throw new Error(
        `pat mark slot ${JSON.stringify(name)} is read but never written`,
      );
    }
  }

  return { named, tempBase: named.size, tempDepth: 0 };
}

function getSlot(alloc: SlotAlloc, name: string): number {
  const idx = alloc.named.get(name);
  if (idx === undefined) {
    throw new Error(`pat mark slot ${JSON.stringify(name)} is not allocated`);
  }
  return idx;
}

function allocTemp(alloc: SlotAlloc): number {
  const idx = alloc.tempBase + alloc.tempDepth;
  if (idx >= MAX_MARK_SLOTS) {
    throw new Error(
      `pat exceeded ${MAX_MARK_SLOTS} mark slots (including scoped temp slots)`,
    );
  }
  alloc.tempDepth++;
  return idx;
}

function resolveOutSlot(
  alloc: SlotAlloc,
  name: string | undefined,
  incTemp: () => void,
): number {
  if (name !== undefined) return getSlot(alloc, name);
  incTemp();
  return allocTemp(alloc);
}

function isOptTrailingNewline(node: PatNode): boolean {
  return node.p === "opt" && node.item.p === "lit" && !node.item.fold && node.item.s === "\n";
}

function flattenSeqItems(items: readonly PatNode[]): PatNode[] {
  const out: PatNode[] = [];
  for (const it of items) {
    if (it.p === "seq") out.push(...flattenSeqItems(it.items));
    else out.push(it);
  }
  return out;
}

/**
 * Marks `embed` nodes eligible for `PatEmbedFlag.Tracked` (and their closing `TokenKind`).
 * Soundness rule: an embed is tracked ONLY when immediately preceded by `until(!consumeClose)`
 * or `scanLineClose` AND sitting in unconditional tail position (no fallible op or extra emit
 * after it, except the closing line `emit` + optional trailing `\n` for `scanLineClose`).
 */
function collectTrackedEmbeds(root: PatNode): Map<PatNode, number> {
  const tracked = new Map<PatNode, number>();

  const walk = (node: PatNode, tail: readonly PatNode[]): void => {
    if (node.p === "seq") {
      const items = flattenSeqItems(node.items);
      for (let i = 0; i < items.length; i++) {
        const cur = items[i]!;
        const rest = [...items.slice(i + 1), ...tail];
        if (cur.p === "embed" && i > 0) {
          const prev = items[i - 1]!;
          if (
            prev.p === "until" &&
            !prev.consumeClose &&
            prev.endSlot === cur.b &&
            rest.length === 0
          ) {
            tracked.set(cur, 0);
          } else if (
            prev.p === "scanLineClose" &&
            prev.bodyEndSlot === cur.b &&
            rest.length >= 1 &&
            rest.length <= 2
          ) {
            const closeEmit = rest[0]!;
            const tailOk = rest.length === 1 || isOptTrailingNewline(rest[1]!);
            if (
              tailOk &&
              closeEmit.p === "emit" &&
              !closeEmit.trimRight &&
              closeEmit.a === prev.bodyEndSlot &&
              closeEmit.b === prev.closeEndSlot
            ) {
              tracked.set(cur, TOKEN_KIND_ID[closeEmit.kind]);
            }
          }
        }
        walk(cur, rest);
      }
    } else if (node.p === "choice") {
      for (const alt of node.alts) walk(alt, tail);
    }
  };

  walk(root, []);
  return tracked;
}

function pushRelOp(buf: number[], op8: PatOp, op16: PatOp, delta: number): void {
  if (delta >= -128 && delta <= 127) {
    buf.push(op8, delta & 0xff);
  } else if (delta >= -32768 && delta <= 32767) {
    buf.push(op16, delta & 0xff, (delta >> 8) & 0xff);
  } else {
    throw new Error(`pat relative jump offset ${delta} out of i16 range`);
  }
}

function emitEmbedOp(
  buf: number[],
  slotA: number,
  slotB: number,
  node: {
    readonly direct?: string;
    readonly lookup?: string;
    readonly selfMode?: string;
    readonly fallback?: keyof typeof TOKEN_KIND_ID;
    readonly captureSlots?: readonly [string, string];
  },
  trackedCloseKind: number | undefined,
  ctx: PatCompileCtx,
  alloc: SlotAlloc,
): void {
  const trackBits =
    trackedCloseKind !== undefined
      ? PatEmbedFlag.Tracked | ((trackedCloseKind & 0x1f) << PatEmbedFlag.CloseKindShift)
      : 0;
  if (node.direct) {
    buf.push(
      PatOp.Embed,
      slotA,
      slotB,
      0 | trackBits,
      ctx.embedIdx(node.direct),
      TOKEN_KIND_ID[node.fallback ?? "plain"],
    );
  } else if (node.lookup) {
    buf.push(PatOp.Embed, slotA, slotB, 1 | trackBits, ctx.strIdx(node.lookup), 0);
  } else if (node.captureSlots) {
    buf.push(
      PatOp.Embed,
      slotA,
      slotB,
      2 | trackBits,
      getSlot(alloc, node.captureSlots[0]),
      getSlot(alloc, node.captureSlots[1]),
    );
  } else if (node.selfMode) {
    buf.push(
      PatOp.Embed,
      slotA,
      slotB,
      3 | trackBits,
      ctx.modeIdx(node.selfMode),
      TOKEN_KIND_ID[node.fallback ?? "plain"],
    );
  } else {
    throw new Error("pat.embed() requires direct, lookup, captureSlots, or selfMode target");
  }
}

interface EmitEnv {
  readonly ctx: PatCompileCtx;
  readonly alloc: SlotAlloc;
  readonly skipOffsets: ReadonlyMap<PatNode, number>;
  readonly trackedEmbeds: ReadonlyMap<PatNode, number>;
}

function emitNode(node: PatNode, out: number[], env: EmitEnv): void {
  const { ctx, alloc, skipOffsets, trackedEmbeds } = env;
  switch (node.p) {
    case "lit":
      if (!node.fold && node.s.length === 1 && node.s.charCodeAt(0) < 0x80) {
        out.push(PatOp.Byte, node.s.charCodeAt(0));
      } else if (
        !node.fold &&
        node.s.length === 2 &&
        node.s.charCodeAt(0) < 0x80 &&
        node.s.charCodeAt(1) < 0x80 &&
        ctx.inlinePat2?.has(node.s)
      ) {
        out.push(PatOp.Byte, node.s.charCodeAt(0), PatOp.Byte, node.s.charCodeAt(1));
      } else {
        out.push(node.fold ? PatOp.LitFold : PatOp.Lit, ctx.strIdx(node.s));
      }
      break;
    case "cls":
      out.push(PatOp.Class, ctx.maskIdx(node.mask));
      break;
    case "span": {
      const min = node.min ?? 0;
      const max = node.max ?? 0;
      const mIdx = ctx.maskIdx(node.mask);
      if (max === 0 && min === 0) out.push(PatOp.Span0, mIdx);
      else if (max === 0 && min === 1) out.push(PatOp.Span1, mIdx);
      else out.push(PatOp.SpanRange, mIdx, min, max);
      break;
    }
    case "anyUtf8":
      out.push(PatOp.AnyUtf8);
      break;
    case "assert":
      out.push(PatOp.Assert, node.kind);
      break;
    case "seq":
      for (const it of node.items) emitNode(it, out, env);
      break;
    case "choice": {
      if (node.alts.length === 0) {
        throw new Error("pat.choice() requires at least one alternative");
      }
      const subs = node.alts.map((alt) => {
        const sub: number[] = [];
        emitNode(alt, sub, env);
        return sub;
      });
      // Build backwards so every Commit/Choice knows its exact minimal relative offset.
      const segments: number[][] = [subs[subs.length - 1]!];
      let tailLen = segments[0]!.length;
      for (let i = subs.length - 2; i >= 0; i--) {
        const sub = subs[i]!;
        const commitSize = tailLen <= 127 ? 2 : 3;
        const choiceDelta = sub.length + commitSize;
        const choiceSize = choiceDelta <= 127 ? 2 : 3;
        const seg: number[] = [];
        pushRelOp(seg, PatOp.Choice8, PatOp.Choice16, choiceDelta);
        seg.push(...sub);
        pushRelOp(seg, PatOp.Commit8, PatOp.Commit16, tailLen);
        segments.push(seg);
        tailLen += choiceSize + sub.length + commitSize;
      }
      for (let i = segments.length - 1; i >= 0; i--) {
        out.push(...segments[i]!);
      }
      break;
    }
    case "opt": {
      const sub: number[] = [];
      emitNode(node.item, sub, env);
      // Commit8(0) is always 2 bytes and jumps straight to the next op.
      pushRelOp(out, PatOp.Choice8, PatOp.Choice16, sub.length + 2);
      out.push(...sub, PatOp.Commit8, 0);
      break;
    }
    case "repeat": {
      const min = node.min ?? 0;
      for (let i = 0; i < min; i++) emitNode(node.item, out, env);
      const sub: number[] = [];
      emitNode(node.item, sub, env);
      let choiceSize = 2;
      let commitSize = 2;
      for (let iter = 0; iter < 2; iter++) {
        const fwd = sub.length + commitSize;
        const back = -(choiceSize + sub.length + commitSize);
        choiceSize = fwd <= 127 ? 2 : 3;
        commitSize = back >= -128 ? 2 : 3;
      }
      pushRelOp(out, PatOp.Choice8, PatOp.Choice16, sub.length + commitSize);
      out.push(...sub);
      pushRelOp(out, PatOp.Commit8, PatOp.Commit16, -(choiceSize + sub.length + commitSize));
      break;
    }
    case "look": {
      const sub: number[] = [];
      emitNode(node.item, sub, env);
      sub.push(PatOp.Ret);
      if (sub.length > 0xffff) {
        throw new Error(`pat inline lookahead length ${sub.length} > 65535`);
      }
      const is16 = sub.length > 0xff;
      const hdr = (node.neg ? 1 : 0) | (is16 ? 2 : 0);
      out.push(PatOp.Look, hdr);
      if (is16) out.push(sub.length & 0xff, (sub.length >>> 8) & 0xff);
      else out.push(sub.length);
      out.push(...sub);
      break;
    }
    case "mark":
      out.push(PatOp.Mark, getSlot(alloc, node.slot));
      break;
    case "emit": {
      const kindFlags = TOKEN_KIND_ID[node.kind] | (node.trimRight ? 0x80 : 0);
      out.push(
        PatOp.EmitSpan,
        getSlot(alloc, node.a),
        getSlot(alloc, node.b),
        kindFlags,
      );
      break;
    }
    case "token": {
      const s0 = allocTemp(alloc);
      out.push(PatOp.Mark, s0);
      emitNode(node.body, out, env);
      const kindFlags = TOKEN_KIND_ID[node.kind] | (node.trimRight ? 0x80 : 0);
      out.push(PatOp.EmitCur, s0, kindFlags);
      alloc.tempDepth -= 1;
      break;
    }
    case "emitTable": {
      let flags = 0;
      if (node.trimRight) flags |= 1;
      if (node.requireHit) flags |= 2;
      out.push(
        PatOp.EmitTable,
        getSlot(alloc, node.a),
        getSlot(alloc, node.b),
        getSlot(alloc, node.lookupA),
        getSlot(alloc, node.lookupB),
        node.table,
        TOKEN_KIND_ID[node.fallback],
        flags,
      );
      break;
    }
    case "embed":
      emitEmbedOp(
        out,
        getSlot(alloc, node.a),
        getSlot(alloc, node.b),
        node,
        trackedEmbeds.get(node),
        ctx,
        alloc,
      );
      break;
    case "embedBody": {
      const s0 = allocTemp(alloc);
      const s1 = allocTemp(alloc);
      out.push(PatOp.Mark, s0);
      emitNode(node.body, out, env);
      out.push(PatOp.Mark, s1);
      emitEmbedOp(out, s0, s1, node, undefined, ctx, alloc);
      alloc.tempDepth -= 2;
      break;
    }
    case "balanced": {
      let flags = 0;
      if (node.requireClose) flags |= 1;
      if (node.stopMask) flags |= 2;
      if (node.skip && node.skipGuardMask) flags |= 4;
      out.push(
        PatOp.Balanced,
        node.open.charCodeAt(0) & 0xff,
        node.close.charCodeAt(0) & 0xff,
        flags,
      );
      if (node.stopMask) out.push(ctx.maskIdx(node.stopMask));
      if (node.skip && node.skipGuardMask) {
        const skipOff = skipOffsets.get(node.skip)!;
        out.push(
          ctx.maskIdx(node.skipGuardMask),
          skipOff & 0xff,
          (skipOff >>> 8) & 0xff,
        );
      }
      let temps = 0;
      const inner = resolveOutSlot(alloc, node.innerEndSlot, () => temps++);
      const outer = resolveOutSlot(alloc, node.outerEndSlot, () => temps++);
      out.push(inner, outer);
      alloc.tempDepth -= temps;
      break;
    }
    case "until": {
      let flags = 0;
      if (node.fold) flags |= 1;
      if (node.afterMask) flags |= 2;
      if (node.consumeClose) flags |= 4;
      out.push(PatOp.Until, ctx.strIdx(node.close), flags);
      if (node.afterMask) out.push(ctx.maskIdx(node.afterMask));
      let temps = 0;
      out.push(resolveOutSlot(alloc, node.endSlot, () => temps++));
      alloc.tempDepth -= temps;
      break;
    }
    case "scanDelimClose": {
      let temps = 0;
      const bodyEnd = resolveOutSlot(alloc, node.bodyEndSlot, () => temps++);
      const closeEnd = resolveOutSlot(alloc, node.closeEndSlot, () => temps++);
      const flags = node.singleLine ? 1 : 0;
      out.push(
        PatOp.ScanDelimClose,
        getSlot(alloc, node.capA),
        getSlot(alloc, node.capB),
        node.singleLine ? 0xff : ctx.strIdx(node.pre),
        node.postByte,
        flags,
        bodyEnd,
        closeEnd,
      );
      alloc.tempDepth -= temps;
      break;
    }
    case "scanLineClose": {
      let temps = 0;
      const bodyEnd = resolveOutSlot(alloc, node.bodyEndSlot, () => temps++);
      const closeEnd = resolveOutSlot(alloc, node.closeEndSlot, () => temps++);
      out.push(
        PatOp.ScanLineClose,
        getSlot(alloc, node.capA),
        getSlot(alloc, node.capB),
        node.flags,
        node.maxLead,
        bodyEnd,
        closeEnd,
      );
      alloc.tempDepth -= temps;
      break;
    }
    case "scanIndentBlock": {
      const idA = node.indentA !== undefined ? getSlot(alloc, node.indentA) : 0xff;
      const idB = node.indentB !== undefined ? getSlot(alloc, node.indentB) : 0xff;
      out.push(
        PatOp.ScanIndentBlock,
        getSlot(alloc, node.blockStartSlot),
        idA,
        idB,
        node.prefixByte,
        getSlot(alloc, node.bodyStartSlot),
        getSlot(alloc, node.bodyEndSlot),
      );
      break;
    }
    case "setLimit":
      out.push(
        PatOp.SetLimit,
        node.maxBytes & 0xff,
        (node.maxBytes >>> 8) & 0xff,
      );
      break;
    case "stdNum":
      out.push(PatOp.StdNum);
      break;
    case "scanEscape":
      out.push(PatOp.ScanEscape, node.flags ?? 0);
      break;
  }
}

function precompileSkipPats(
  root: PatNode,
  ctx: PatCompileCtx,
  out: Map<PatNode, number>,
): void {
  walkPat(
    root,
    (node) => {
      if (node.p === "balanced" && node.skip && !out.has(node.skip)) {
        out.set(node.skip, ctx.subPatOff(node.skip));
      }
    },
    { descendBalancedSkip: false },
  );
}

export function compilePat(node: PatNode, ctx: PatCompileCtx): number {
  const skipOffsets = new Map<PatNode, number>();
  precompileSkipPats(node, ctx, skipOffsets);
  const start = ctx.buf.length;
  const alloc = buildSlotAlloc(node);
  const trackedEmbeds = collectTrackedEmbeds(node);
  emitNode(node, ctx.buf, { ctx, alloc, skipOffsets, trackedEmbeds });
  ctx.buf.push(PatOp.Ret);
  return start;
}
