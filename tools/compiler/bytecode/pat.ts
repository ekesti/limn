import { type PatNode, PatOp, type RangeMask, TOKEN_KIND_ID } from "../ir.ts";

export interface PatCompileCtx {
  readonly strIdx: (s: string) => number;
  readonly maskIdx: (mask: RangeMask) => number;
  readonly embedIdx: (name: string) => number;
  readonly subPatOff: (node: PatNode) => number;
  readonly buf: number[];
}

const MAX_MARK_SLOTS = 16;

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

  const walk = (node: PatNode): void => {
    switch (node.p) {
      case "seq":
        for (const it of node.items) walk(it);
        break;
      case "choice":
        for (const alt of node.alts) walk(alt);
        break;
      case "opt":
      case "repeat":
      case "look":
        walk(node.item);
        break;
      case "token":
      case "embedBody":
        walk(node.body);
        break;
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
      case "scanFenceClose":
      case "scanDelimClose":
      case "scanInlineClose":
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
    }
  };

  walk(root);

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

function patchU16(buf: number[], at: number, target: number): void {
  if (target > 0xffff) throw new Error(`pat bytecode offset ${target} > 65535`);
  buf[at] = target & 0xff;
  buf[at + 1] = (target >>> 8) & 0xff;
}

function emitNode(
  node: PatNode,
  ctx: PatCompileCtx,
  alloc: SlotAlloc,
  skipOffsets: ReadonlyMap<PatNode, number>,
): void {
  const { buf } = ctx;
  switch (node.p) {
    case "lit":
      buf.push(node.fold ? PatOp.LitFold : PatOp.Lit, ctx.strIdx(node.s));
      break;
    case "cls":
      buf.push(PatOp.Class, ctx.maskIdx(node.mask));
      break;
    case "span":
      buf.push(
        PatOp.Span,
        ctx.maskIdx(node.mask),
        node.min ?? 0,
        node.max ?? 0,
      );
      break;
    case "anyUtf8":
      buf.push(PatOp.AnyUtf8);
      break;
    case "assert":
      buf.push(PatOp.Assert, node.kind);
      break;
    case "seq":
      for (const it of node.items) emitNode(it, ctx, alloc, skipOffsets);
      break;
    case "choice": {
      if (node.alts.length === 0) {
        throw new Error("pat.choice() requires at least one alternative");
      }
      const endPatches: number[] = [];
      for (let i = 0; i < node.alts.length - 1; i++) {
        buf.push(PatOp.Choice, 0, 0);
        const failPatch = buf.length - 2;
        emitNode(node.alts[i]!, ctx, alloc, skipOffsets);
        buf.push(PatOp.Commit, 0, 0);
        endPatches.push(buf.length - 2);
        patchU16(buf, failPatch, buf.length);
      }
      emitNode(node.alts[node.alts.length - 1]!, ctx, alloc, skipOffsets);
      for (const p of endPatches) patchU16(buf, p, buf.length);
      break;
    }
    case "opt": {
      buf.push(PatOp.Choice, 0, 0);
      const failPatch = buf.length - 2;
      emitNode(node.item, ctx, alloc, skipOffsets);
      buf.push(PatOp.Commit, 0, 0);
      const endPatch = buf.length - 2;
      patchU16(buf, failPatch, buf.length);
      patchU16(buf, endPatch, buf.length);
      break;
    }
    case "repeat": {
      const min = node.min ?? 0;
      for (let i = 0; i < min; i++) emitNode(node.item, ctx, alloc, skipOffsets);
      const loopStart = buf.length;
      buf.push(PatOp.Choice, 0, 0);
      const failPatch = buf.length - 2;
      emitNode(node.item, ctx, alloc, skipOffsets);
      buf.push(PatOp.Commit, loopStart & 0xff, (loopStart >>> 8) & 0xff);
      patchU16(buf, failPatch, buf.length);
      break;
    }
    case "look": {
      buf.push(PatOp.Jump, 0, 0);
      const skipPatch = buf.length - 2;
      const subStart = buf.length;
      emitNode(node.item, ctx, alloc, skipOffsets);
      buf.push(PatOp.Ret);
      patchU16(buf, skipPatch, buf.length);
      buf.push(
        PatOp.Look,
        node.neg ? 1 : 0,
        subStart & 0xff,
        (subStart >>> 8) & 0xff,
      );
      break;
    }
    case "mark":
      buf.push(PatOp.Mark, getSlot(alloc, node.slot));
      break;
    case "emit": {
      let flags = 0;
      if (node.table !== undefined) flags |= 1;
      if (node.trimRight) flags |= 2;
      buf.push(
        PatOp.Emit,
        getSlot(alloc, node.a),
        getSlot(alloc, node.b),
        TOKEN_KIND_ID[node.kind],
        flags,
      );
      if (node.table !== undefined) buf.push(node.table);
      break;
    }
    case "token": {
      const s0 = allocTemp(alloc);
      const s1 = allocTemp(alloc);
      buf.push(PatOp.Mark, s0);
      emitNode(node.body, ctx, alloc, skipOffsets);
      buf.push(PatOp.Mark, s1);
      let flags = 0;
      if (node.table !== undefined) flags |= 1;
      if (node.trimRight) flags |= 2;
      buf.push(PatOp.Emit, s0, s1, TOKEN_KIND_ID[node.kind], flags);
      if (node.table !== undefined) buf.push(node.table);
      alloc.tempDepth -= 2;
      break;
    }
    case "emitTable": {
      let flags = 0;
      if (node.trimRight) flags |= 1;
      if (node.requireHit) flags |= 2;
      buf.push(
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
      if (node.direct) {
        buf.push(
          PatOp.Embed,
          getSlot(alloc, node.a),
          getSlot(alloc, node.b),
          0,
          ctx.embedIdx(node.direct),
          TOKEN_KIND_ID[node.fallback ?? "plain"],
        );
      } else if (node.lookup) {
        buf.push(
          PatOp.Embed,
          getSlot(alloc, node.a),
          getSlot(alloc, node.b),
          1,
          ctx.strIdx(node.lookup),
          0,
        );
      } else if (node.captureSlots) {
        buf.push(
          PatOp.Embed,
          getSlot(alloc, node.a),
          getSlot(alloc, node.b),
          2,
          getSlot(alloc, node.captureSlots[0]),
          getSlot(alloc, node.captureSlots[1]),
        );
      }
      break;
    case "embedBody": {
      const s0 = allocTemp(alloc);
      const s1 = allocTemp(alloc);
      buf.push(PatOp.Mark, s0);
      emitNode(node.body, ctx, alloc, skipOffsets);
      buf.push(PatOp.Mark, s1);
      if (node.direct) {
        buf.push(
          PatOp.Embed,
          s0,
          s1,
          0,
          ctx.embedIdx(node.direct),
          TOKEN_KIND_ID[node.fallback ?? "plain"],
        );
      } else if (node.lookup) {
        buf.push(PatOp.Embed, s0, s1, 1, ctx.strIdx(node.lookup), 0);
      } else {
        throw new Error("pat.embed() requires direct or lookup target");
      }
      alloc.tempDepth -= 2;
      break;
    }
    case "balanced": {
      let flags = 0;
      if (node.requireClose) flags |= 1;
      if (node.stopMask) flags |= 2;
      if (node.skip && node.skipGuardMask) flags |= 4;
      buf.push(
        PatOp.Balanced,
        node.open.charCodeAt(0) & 0xff,
        node.close.charCodeAt(0) & 0xff,
        flags,
      );
      if (node.stopMask) buf.push(ctx.maskIdx(node.stopMask));
      if (node.skip && node.skipGuardMask) {
        const skipOff = skipOffsets.get(node.skip)!;
        buf.push(
          ctx.maskIdx(node.skipGuardMask),
          skipOff & 0xff,
          (skipOff >>> 8) & 0xff,
        );
      }
      let temps = 0;
      const inner = resolveOutSlot(alloc, node.innerEndSlot, () => temps++);
      const outer = resolveOutSlot(alloc, node.outerEndSlot, () => temps++);
      buf.push(inner, outer);
      alloc.tempDepth -= temps;
      break;
    }
    case "until": {
      let flags = 0;
      if (node.fold) flags |= 1;
      if (node.afterMask) flags |= 2;
      if (node.consumeClose) flags |= 4;
      buf.push(PatOp.Until, ctx.strIdx(node.close), flags);
      if (node.afterMask) buf.push(ctx.maskIdx(node.afterMask));
      let temps = 0;
      buf.push(resolveOutSlot(alloc, node.endSlot, () => temps++));
      alloc.tempDepth -= temps;
      break;
    }
    case "scanFenceClose": {
      let temps = 0;
      const bodyEnd = resolveOutSlot(alloc, node.bodyEndSlot, () => temps++);
      const closeEnd = resolveOutSlot(alloc, node.closeEndSlot, () => temps++);
      buf.push(
        PatOp.ScanFenceClose,
        getSlot(alloc, node.capA),
        getSlot(alloc, node.capB),
        node.maxLead,
        bodyEnd,
        closeEnd,
      );
      alloc.tempDepth -= temps;
      break;
    }
    case "scanDelimClose": {
      let temps = 0;
      const bodyEnd = resolveOutSlot(alloc, node.bodyEndSlot, () => temps++);
      const closeEnd = resolveOutSlot(alloc, node.closeEndSlot, () => temps++);
      buf.push(
        PatOp.ScanDelimClose,
        getSlot(alloc, node.capA),
        getSlot(alloc, node.capB),
        ctx.strIdx(node.pre),
        node.postByte,
        bodyEnd,
        closeEnd,
      );
      alloc.tempDepth -= temps;
      break;
    }
    case "scanInlineClose": {
      let temps = 0;
      const bodyEnd = resolveOutSlot(alloc, node.bodyEndSlot, () => temps++);
      const closeEnd = resolveOutSlot(alloc, node.closeEndSlot, () => temps++);
      buf.push(
        PatOp.ScanInlineClose,
        getSlot(alloc, node.capA),
        getSlot(alloc, node.capB),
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
      buf.push(
        PatOp.ScanLineClose,
        getSlot(alloc, node.capA),
        getSlot(alloc, node.capB),
        node.stripByte,
        bodyEnd,
        closeEnd,
      );
      alloc.tempDepth -= temps;
      break;
    }
    case "scanIndentBlock": {
      const idA = node.indentA !== undefined ? getSlot(alloc, node.indentA) : 0xff;
      const idB = node.indentB !== undefined ? getSlot(alloc, node.indentB) : 0xff;
      buf.push(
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
      buf.push(
        PatOp.SetLimit,
        node.maxBytes & 0xff,
        (node.maxBytes >>> 8) & 0xff,
      );
      break;
    case "stdNum":
      buf.push(PatOp.StdNum);
      break;
    case "scanEscape":
      buf.push(PatOp.ScanEscape);
      break;
  }
}

function precompileSkipPats(
  root: PatNode,
  ctx: PatCompileCtx,
  out: Map<PatNode, number>,
): void {
  const walk = (node: PatNode): void => {
    switch (node.p) {
      case "seq":
        for (const it of node.items) walk(it);
        break;
      case "choice":
        for (const alt of node.alts) walk(alt);
        break;
      case "opt":
      case "repeat":
      case "look":
        walk(node.item);
        break;
      case "token":
      case "embedBody":
        walk(node.body);
        break;
      case "balanced":
        if (node.skip && !out.has(node.skip)) {
          out.set(node.skip, ctx.subPatOff(node.skip));
        }
        break;
    }
  };
  walk(root);
}

export function compilePat(node: PatNode, ctx: PatCompileCtx): number {
  const skipOffsets = new Map<PatNode, number>();
  precompileSkipPats(node, ctx, skipOffsets);
  const start = ctx.buf.length;
  const alloc = buildSlotAlloc(node);
  emitNode(node, ctx, alloc, skipOffsets);
  ctx.buf.push(PatOp.Ret);
  return start;
}
