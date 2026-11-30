import { CCBit, TOKEN_KIND_ID } from "../dsl/ir.ts";
import { type PatNode, PatOp } from "../dsl/pat.ts";

export interface PatCompileCtx {
  readonly strIdx: (s: string) => number;
  readonly maskIdx: (s: string) => number;
  readonly embedIdx: (name: string) => number;
  readonly buf: number[];
}

function patchU16(buf: number[], at: number, target: number): void {
  if (target > 0xffff) throw new Error(`pat bytecode offset ${target} > 65535`);
  buf[at] = target & 0xff;
  buf[at + 1] = (target >>> 8) & 0xff;
}

function emitNode(node: PatNode, ctx: PatCompileCtx): void {
  const { buf } = ctx;
  switch (node.p) {
    case "lit":
      buf.push(node.fold ? PatOp.LitFold : PatOp.Lit, ctx.strIdx(node.s));
      break;
    case "cls":
      buf.push(
        PatOp.Class,
        node.cc ?? 0,
        node.bytes ? ctx.maskIdx(node.bytes) : 0xff,
      );
      break;
    case "notCls":
      buf.push(PatOp.NotClass, ctx.maskIdx(node.bytes));
      break;
    case "span":
      buf.push(
        PatOp.Span,
        node.cc ?? 0,
        node.bytes ? ctx.maskIdx(node.bytes) : 0xff,
        node.min ?? 0,
        node.max ?? 0,
      );
      break;
    case "spanNot":
      buf.push(PatOp.SpanNot, ctx.maskIdx(node.bytes), node.min ?? 0);
      break;
    case "anyUtf8":
      buf.push(PatOp.AnyUtf8);
      break;
    case "assert":
      buf.push(PatOp.Assert, node.kind);
      break;
    case "seq":
      for (const it of node.items) emitNode(it, ctx);
      break;
    case "choice": {
      if (node.alts.length === 0) {
        buf.push(PatOp.Fail);
        break;
      }
      const endPatches: number[] = [];
      for (let i = 0; i < node.alts.length - 1; i++) {
        buf.push(PatOp.Choice, 0, 0);
        const failPatch = buf.length - 2;
        emitNode(node.alts[i]!, ctx);
        buf.push(PatOp.Commit, 0, 0);
        endPatches.push(buf.length - 2);
        patchU16(buf, failPatch, buf.length);
      }
      emitNode(node.alts[node.alts.length - 1]!, ctx);
      for (const p of endPatches) patchU16(buf, p, buf.length);
      break;
    }
    case "opt": {
      buf.push(PatOp.Choice, 0, 0);
      const failPatch = buf.length - 2;
      emitNode(node.item, ctx);
      buf.push(PatOp.Commit, 0, 0);
      const endPatch = buf.length - 2;
      patchU16(buf, failPatch, buf.length);
      patchU16(buf, endPatch, buf.length);
      break;
    }
    case "repeat": {
      const min = node.min ?? 0;
      for (let i = 0; i < min; i++) emitNode(node.item, ctx);
      const loopStart = buf.length;
      buf.push(PatOp.Choice, 0, 0);
      const failPatch = buf.length - 2;
      emitNode(node.item, ctx);
      buf.push(PatOp.Commit, loopStart & 0xff, (loopStart >>> 8) & 0xff);
      patchU16(buf, failPatch, buf.length);
      break;
    }
    case "look": {
      buf.push(PatOp.Jump, 0, 0);
      const skipPatch = buf.length - 2;
      const subStart = buf.length;
      emitNode(node.item, ctx);
      buf.push(PatOp.Ret);
      patchU16(buf, skipPatch, buf.length);
      buf.push(PatOp.Look, node.neg ? 1 : 0, subStart & 0xff, (subStart >>> 8) & 0xff);
      break;
    }
    case "mark":
      buf.push(PatOp.Mark, node.slot);
      break;
    case "emit": {
      let flags = 0;
      if (node.todo) flags |= 1;
      if (node.trimRight) flags |= 2;
      buf.push(PatOp.Emit, node.a, node.b, TOKEN_KIND_ID[node.kind], flags);
      break;
    }
    case "emitTable": {
      let flags = 0;
      if (node.trimRight) flags |= 1;
      if (node.requireHit) flags |= 2;
      buf.push(
        PatOp.EmitTable,
        node.a,
        node.b,
        node.lookupA,
        node.lookupB,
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
          node.a,
          node.b,
          0,
          ctx.embedIdx(node.direct),
          TOKEN_KIND_ID[node.fallback ?? "plain"],
        );
      } else if (node.lookup) {
        buf.push(PatOp.Embed, node.a, node.b, 1, ctx.strIdx(node.lookup), 0);
      } else if (node.firstWordSlots) {
        buf.push(
          PatOp.Embed,
          node.a,
          node.b,
          2,
          node.firstWordSlots[0],
          node.firstWordSlots[1],
        );
      }
      break;
    case "balanced": {
      let flags = 0;
      if (node.quotes) flags |= 1;
      if (node.skipCode) flags |= 2;
      if (node.stopBytes) flags |= 4;
      buf.push(
        PatOp.Balanced,
        node.open.charCodeAt(0) & 0xff,
        node.close.charCodeAt(0) & 0xff,
        flags,
      );
      if (node.stopBytes) buf.push(ctx.maskIdx(node.stopBytes));
      buf.push(node.innerEndSlot, node.outerEndSlot);
      break;
    }
    case "until": {
      let flags = 0;
      if (node.fold) flags |= 1;
      if (node.tagBoundary) flags |= 2;
      if (node.consumeClose) flags |= 4;
      if (node.fallbackStop) flags |= 8;
      buf.push(PatOp.Until, ctx.strIdx(node.close), flags);
      if (node.fallbackStop) buf.push(ctx.strIdx(node.fallbackStop));
      buf.push(node.endSlot);
      break;
    }
    case "capRun":
      buf.push(PatOp.CapRun, node.mode, ctx.maskIdx(node.bytes), node.min, node.max ?? 0);
      break;
    case "scanCapClose":
      buf.push(
        PatOp.ScanCapClose,
        node.mode,
        node.arg0,
        node.arg1,
        node.bodyEndSlot,
        node.closeEndSlot,
      );
      break;
    case "lineContLimit":
      buf.push(PatOp.LineContLimit, node.contByte.charCodeAt(0) & 0xff);
      break;
    case "setLimit":
      buf.push(PatOp.SetLimit, node.maxBytes & 0xff, (node.maxBytes >>> 8) & 0xff);
      break;
    case "tableBranch": {
      buf.push(PatOp.TableBranch, node.table, node.a, node.b, 0, 0, 0, 0);
      const kwdPatch = buf.length - 4;
      const otherPatch = buf.length - 2;
      patchU16(buf, kwdPatch, buf.length);
      emitNode(node.onKwd, ctx);
      buf.push(PatOp.Jump, 0, 0);
      const endPatch = buf.length - 2;
      patchU16(buf, otherPatch, buf.length);
      emitNode(node.onOther, ctx);
      patchU16(buf, endPatch, buf.length);
      break;
    }
    case "stdNum":
      buf.push(PatOp.StdNum);
      break;
    case "scanEscape":
      buf.push(PatOp.ScanEscape);
      break;
    case "notInLine":
      buf.push(
        PatOp.NotInLine,
        node.byte.charCodeAt(0) & 0xff,
        node.onlyIfCap ? 1 : 0,
      );
      break;
    case "skipToLimit":
      buf.push(PatOp.SkipToLimit);
      break;
  }
}

export function compilePat(node: PatNode, ctx: PatCompileCtx): number {
  const start = ctx.buf.length;
  emitNode(node, ctx);
  ctx.buf.push(PatOp.Ret);
  return start;
}

export const CC_IDENT_START = CCBit.IdentStart;
export const CC_IDENT_CONT = CCBit.IdentCont;
