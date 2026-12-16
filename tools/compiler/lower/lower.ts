import { cs } from "../../../syntax/dsl/charset.ts";
import type { EscapeFeature, EscapeSpec } from "../../../syntax/dsl/escape.ts";
import { unionRangeMask } from "../../../syntax/mask.ts";
import {
  type ModeTarget,
  type SyntaxLang,
  type SyntaxModeDef,
  type SyntaxRule,
  type Trans,
} from "../../../syntax/dsl/rules.ts";
import { type BodyAction, type Pattern } from "../../../syntax/dsl/pattern.ts";
import type { WordTable } from "../../../syntax/dsl/words.ts";
import type {
  LangSpec,
  ModeDef,
  PatNode,
  RuleCommon,
  RuleDef,
  TransSpec,
  WordCheckDef,
  WordTableDef,
} from "../ir.ts";
import { PatLineCloseFlag, VMEscFlag, VMOp, VMQuotedEsc, VMWordCheckWhen } from "../vm-format.ts";
import { inferFirstMask } from "./first.ts";

const ESC_FEATURE_BIT: Readonly<Record<EscapeFeature, number>> = {
  hex2: VMEscFlag.Hex2,
  u4: VMEscFlag.U4,
  u8: VMEscFlag.U8,
  uBrace: VMEscFlag.UBrace,
  oct3: VMEscFlag.Oct3,
};

function lowerEscapeFeatures(features: readonly EscapeFeature[]): number {
  let flags = 0;
  for (const f of features) flags |= ESC_FEATURE_BIT[f];
  return flags;
}

interface LowerCtx {
  readonly langName: string;
  readonly modeNames: ReadonlySet<string>;
  readonly tables: WordTableDef[];
  readonly tableIndex: Map<WordTable, number>;
  readonly tableKeyIndex: Map<string, number>;
}

function internTable(ctx: LowerCtx, tbl: WordTable): number {
  const byRef = ctx.tableIndex.get(tbl);
  if (byRef !== undefined) return byRef;
  const key = JSON.stringify([tbl.foldCase, tbl.groups]);
  const byVal = ctx.tableKeyIndex.get(key);
  if (byVal !== undefined) {
    ctx.tableIndex.set(tbl, byVal);
    return byVal;
  }
  const idx = ctx.tables.length;
  ctx.tables.push({ foldCase: tbl.foldCase, groups: tbl.groups });
  ctx.tableIndex.set(tbl, idx);
  ctx.tableKeyIndex.set(key, idx);
  return idx;
}

function resolveMode(ctx: LowerCtx, target: ModeTarget): string {
  const name = typeof target === "string" ? target : target.name;
  if (!ctx.modeNames.has(name)) {
    throw new Error(`${ctx.langName}: unknown mode ${JSON.stringify(name)}`);
  }
  return name;
}

function lowerTrans(ctx: LowerCtx, t?: Trans): TransSpec | undefined {
  if (!t) return undefined;
  switch (t.op) {
    case "stay":
      return { op: "stay" };
    case "set":
      return { op: "set", mode: resolveMode(ctx, t.mode) };
    case "push":
      return {
        op: "push",
        mode: resolveMode(ctx, t.mode),
        retMode: t.retMode !== undefined ? resolveMode(ctx, t.retMode) : undefined,
      };
    case "pop":
      return {
        op: "pop",
        mode: t.mode !== undefined ? resolveMode(ctx, t.mode) : undefined,
      };
    case "reset":
      return { op: "reset", mode: resolveMode(ctx, t.mode) };
    case "popReconsume":
      return { op: "popReconsume" };
    case "setReconsume":
      return { op: "setReconsume", mode: resolveMode(ctx, t.mode) };
  }
}

interface PatLowerState {
  nextSlot: number;
  readonly tags: Map<string, { readonly start: string; readonly end: string; bound: boolean }>;
}

function allocSlot(st: PatLowerState, prefix: string): string {
  st.nextSlot++;
  return `${prefix}_${st.nextSlot}`;
}

function lowerBodyAction(
  ctx: LowerCtx,
  a: string,
  b: string,
  action: BodyAction,
): PatNode {
  if ("emit" in action) {
    return {
      p: "emit",
      a,
      b,
      kind: action.emit,
      trimRight: action.trimRight,
    };
  }
  if ("embedMode" in action) {
    return {
      p: "embed",
      a,
      b,
      selfMode: resolveMode(ctx, action.embedMode),
      fallback: action.fallback,
    };
  }
  if ("embed" in action) {
    return {
      p: "embed",
      a,
      b,
      direct: action.embed,
      fallback: action.fallback,
    };
  }
  return {
    p: "embed",
    a,
    b,
    lookup: action.embedLookup,
  };
}

function lowerPatternNode(
  ctx: LowerCtx,
  st: PatLowerState,
  pat: Pattern,
): PatNode {
  const ast = pat.ast;
  switch (ast.k) {
    case "empty":
      return { p: "seq", items: [] };
    case "lit":
      return { p: "lit", s: ast.s, fold: ast.fold };
    case "char":
      return { p: "cls", mask: ast.set.mask };
    case "span":
      return { p: "span", mask: ast.set.mask, min: ast.min, max: ast.max };
    case "anyUtf8":
      return { p: "anyUtf8" };
    case "assert":
      return { p: "assert", kind: ast.kind };
    case "stdNum":
      return { p: "stdNum" };
    case "escape":
      return { p: "scanEscape", flags: lowerEscapeFeatures(ast.features) };
    case "seq":
      return {
        p: "seq",
        items: ast.items.map((it) => lowerPatternNode(ctx, st, it)),
      };
    case "choice":
      return {
        p: "choice",
        alts: ast.alts.map((alt) => lowerPatternNode(ctx, st, alt)),
      };
    case "opt":
      return { p: "opt", item: lowerPatternNode(ctx, st, ast.item) };
    case "repeat":
      return {
        p: "repeat",
        item: lowerPatternNode(ctx, st, ast.item),
        min: ast.min,
      };
    case "look":
      return {
        p: "look",
        item: lowerPatternNode(ctx, st, ast.item),
        neg: ast.neg,
      };
    case "limit":
      return {
        p: "seq",
        items: [
          { p: "setLimit", maxBytes: ast.maxBytes },
          lowerPatternNode(ctx, st, ast.inner),
        ],
      };
    case "emit":
      return {
        p: "token",
        body: lowerPatternNode(ctx, st, ast.inner),
        kind: ast.kind,
        trimRight: ast.trimRight,
      };
    case "classify": {
      const a = allocSlot(st, "clsA");
      const b = allocSlot(st, "clsB");
      const tableIdx = internTable(ctx, ast.table);
      return {
        p: "seq",
        items: [
          { p: "mark", slot: a },
          lowerPatternNode(ctx, st, ast.inner),
          { p: "mark", slot: b },
          {
            p: "emitTable",
            a,
            b,
            lookupA: a,
            lookupB: b,
            table: tableIdx,
            fallback: ast.fallback,
            trimRight: ast.trimRight,
            requireHit: ast.requireHit,
          },
        ],
      };
    }
    case "classifySpan": {
      const a = allocSlot(st, "spA");
      const b = allocSlot(st, "spB");
      const keyA = allocSlot(st, "keyA");
      const keyB = allocSlot(st, "keyB");
      const entry = { start: keyA, end: keyB, bound: false };
      st.tags.set(ast.tag, entry);
      const inner = lowerPatternNode(ctx, st, ast.inner);
      st.tags.delete(ast.tag);
      if (!entry.bound) {
        throw new Error(`${ctx.langName}: classifySpan callback never called key(...)`);
      }
      const tableIdx = internTable(ctx, ast.table);
      return {
        p: "seq",
        items: [
          { p: "mark", slot: a },
          inner,
          { p: "mark", slot: b },
          {
            p: "emitTable",
            a,
            b,
            lookupA: keyA,
            lookupB: keyB,
            table: tableIdx,
            fallback: ast.fallback,
            trimRight: ast.trimRight,
            requireHit: ast.requireHit,
          },
        ],
      };
    }
    case "captureTag": {
      const entry = st.tags.get(ast.tag);
      if (!entry) {
        throw new Error(`${ctx.langName}: capture helper used outside its owning combinator`);
      }
      entry.bound = true;
      return {
        p: "seq",
        items: [
          { p: "mark", slot: entry.start },
          lowerPatternNode(ctx, st, ast.inner),
          { p: "mark", slot: entry.end },
        ],
      };
    }
    case "embed":
      return {
        p: "embedBody",
        body: lowerPatternNode(ctx, st, ast.inner),
        direct: ast.direct,
        selfMode: ast.selfMode !== undefined ? resolveMode(ctx, ast.selfMode) : undefined,
        fallback: ast.fallback,
        lookup: ast.lookup,
      };
    case "balanced": {
      const skip = ast.skip ? lowerPatternNode(ctx, st, ast.skip) : undefined;
      const skipGuardMask = skip ? inferFirstMask(skip) : undefined;
      if (!ast.body && !ast.closeKind) {
        return {
          p: "balanced",
          open: ast.open,
          close: ast.close,
          requireClose: ast.requireClose,
          stopMask: ast.stop?.mask,
          skipGuardMask,
          skip,
        };
      }
      const bodyStart = allocSlot(st, "balStart");
      const innerEnd = allocSlot(st, "balIn");
      const outerEnd = allocSlot(st, "balOut");
      const items: PatNode[] = [
        { p: "mark", slot: bodyStart },
        {
          p: "balanced",
          open: ast.open,
          close: ast.close,
          requireClose: ast.requireClose,
          stopMask: ast.stop?.mask,
          skipGuardMask,
          skip,
          innerEndSlot: innerEnd,
          outerEndSlot: outerEnd,
        },
      ];
      if (ast.body) items.push(lowerBodyAction(ctx, bodyStart, innerEnd, ast.body));
      if (ast.closeKind) {
        items.push({ p: "emit", a: innerEnd, b: outerEnd, kind: ast.closeKind });
      }
      return { p: "seq", items };
    }
    case "until": {
      if (!ast.body) {
        return {
          p: "until",
          close: ast.close,
          fold: ast.fold,
          afterMask: ast.afterIn?.mask,
          consumeClose: ast.consumeClose,
        };
      }
      const start = allocSlot(st, "untilStart");
      const end = allocSlot(st, "untilEnd");
      return {
        p: "seq",
        items: [
          { p: "mark", slot: start },
          {
            p: "until",
            close: ast.close,
            fold: ast.fold,
            afterMask: ast.afterIn?.mask,
            consumeClose: ast.consumeClose,
            endSlot: end,
          },
          lowerBodyAction(ctx, start, end, ast.body),
        ],
      };
    }
    case "delimited": {
      if (ast.closePre.length === 0) {
        throw new Error(`${ctx.langName}: p.delimited closePre must be non-empty`);
      }
      if (ast.closePost && ast.closePost.length > 1) {
        throw new Error(
          `${ctx.langName}: p.delimited closePost must be at most 1 byte (got ${JSON.stringify(ast.closePost)})`,
        );
      }
      const capA = allocSlot(st, "delimA");
      const capB = allocSlot(st, "delimB");
      const items: PatNode[] = [];
      if (ast.open) items.push(lowerPatternNode(ctx, st, ast.open));
      items.push(
        { p: "mark", slot: capA },
        lowerPatternNode(ctx, st, ast.capture),
        { p: "mark", slot: capB },
      );
      if (ast.openAfter) items.push(lowerPatternNode(ctx, st, ast.openAfter));
      items.push({
        p: "scanDelimClose",
        capA,
        capB,
        pre: ast.closePre,
        postByte: ast.closePost ? ast.closePost.charCodeAt(0) & 0xff : 0,
      });
      return { p: "seq", items };
    }
    case "fenced": {
      const fenceStart = allocSlot(st, "fenceStart");
      const capStart = ast.indent ? allocSlot(st, "capStart") : fenceStart;
      const fenceEnd = allocSlot(st, "fenceEnd");
      const langStart = allocSlot(st, "langStart");
      const langEnd = allocSlot(st, "langEnd");
      const bodyStart = allocSlot(st, "bodyStart");
      const bodyEnd = allocSlot(st, "bodyEnd");
      const closeEnd = allocSlot(st, "closeEnd");

      const langEntry = { start: langStart, end: langEnd, bound: false };
      st.tags.set(ast.langTag, langEntry);
      const loweredPreFence = ast.preFence ? lowerPatternNode(ctx, st, ast.preFence) : undefined;
      const loweredInfo = ast.info ? lowerPatternNode(ctx, st, ast.info) : undefined;
      st.tags.delete(ast.langTag);
      if (!langEntry.bound) {
        throw new Error(`${ctx.langName}: p.fenced preFence/info callback never called lang(...)`);
      }

      const items: PatNode[] = [];
      if (loweredPreFence) items.push(loweredPreFence);
      items.push({ p: "mark", slot: fenceStart });
      if (ast.indent) {
        items.push(lowerPatternNode(ctx, st, ast.indent));
        items.push({ p: "mark", slot: capStart });
      }
      items.push(
        lowerPatternNode(ctx, st, ast.fence),
        { p: "mark", slot: fenceEnd },
      );
      if (ast.afterFence) items.push(lowerPatternNode(ctx, st, ast.afterFence));
      if (loweredInfo && ast.infoKind) {
        const infoEnd = allocSlot(st, "infoEnd");
        items.push(
          loweredInfo,
          { p: "mark", slot: infoEnd },
          { p: "emit", a: fenceStart, b: fenceEnd, kind: ast.fenceKind },
          { p: "emit", a: fenceEnd, b: infoEnd, kind: ast.infoKind },
        );
      } else {
        items.push({ p: "emit", a: fenceStart, b: fenceEnd, kind: ast.fenceKind });
        if (loweredInfo) items.push(loweredInfo);
      }
      items.push(
        lowerPatternNode(ctx, st, ast.newline),
        { p: "mark", slot: bodyStart },
        {
          p: "scanLineClose",
          capA: capStart,
          capB: fenceEnd,
          flags: ast.exactClose ? 0 : PatLineCloseFlag.FenceRepeat,
          maxLead: ast.exactClose ? 0 : ast.maxLead,
          bodyEndSlot: bodyEnd,
          closeEndSlot: closeEnd,
        },
        {
          p: "embed",
          a: bodyStart,
          b: bodyEnd,
          captureSlots: [langStart, langEnd],
        },
        { p: "emit", a: bodyEnd, b: closeEnd, kind: ast.fenceKind },
      );
      if (ast.trailingNewline) {
        items.push({ p: "opt", item: { p: "lit", s: "\n" } });
      }
      return { p: "seq", items };
    }
    case "inlineDelim": {
      const capStart = allocSlot(st, "inlStart");
      const capEnd = allocSlot(st, "inlCapEnd");
      const bodyEnd = allocSlot(st, "inlEnd");
      const closeEnd = allocSlot(st, "inlClose");
      return {
        p: "seq",
        items: [
          { p: "mark", slot: capStart },
          lowerPatternNode(ctx, st, ast.delim),
          { p: "mark", slot: capEnd },
          {
            p: "scanDelimClose",
            capA: capStart,
            capB: capEnd,
            pre: "",
            postByte: 0,
            singleLine: true,
            bodyEndSlot: bodyEnd,
            closeEndSlot: closeEnd,
          },
          { p: "emit", a: capStart, b: bodyEnd, kind: ast.emit },
        ],
      };
    }
    case "heredoc": {
      const delimStart = allocSlot(st, "hdStart");
      const delimEnd = allocSlot(st, "hdEnd");
      const bodyStart = allocSlot(st, "hdBodyStart");
      const bodyEnd = allocSlot(st, "hdBodyEnd");
      const closeEnd = allocSlot(st, "hdCloseEnd");

      const entry = { start: delimStart, end: delimEnd, bound: false };
      st.tags.set(ast.delimTag, entry);
      const loweredDelim = lowerPatternNode(ctx, st, ast.delim);
      st.tags.delete(ast.delimTag);
      if (!entry.bound) {
        throw new Error(`${ctx.langName}: p.heredoc delim callback never called capture(...)`);
      }

      const items: PatNode[] = [
        { p: "token", body: { p: "lit", s: ast.open }, kind: ast.openKind },
        lowerPatternNode(ctx, st, ast.space),
        { p: "token", body: loweredDelim, kind: ast.delimKind },
      ];
      if (ast.restOfLine) items.push(lowerPatternNode(ctx, st, ast.restOfLine));
      const closeFlags =
        (ast.strip === "space" ? 1 : ast.strip === "tab" ? 2 : ast.strip === "ws" ? 3 : 0) |
        (ast.allowTrail ? 4 : 0);
      items.push(
        { p: "opt", item: { p: "lit", s: "\r" } },
        { p: "lit", s: "\n" },
        { p: "mark", slot: bodyStart },
        {
          p: "scanLineClose",
          capA: delimStart,
          capB: delimEnd,
          flags: closeFlags,
          maxLead: 0,
          bodyEndSlot: bodyEnd,
          closeEndSlot: closeEnd,
        },
        ast.bodyMode !== undefined
          ? {
              p: "embed",
              a: bodyStart,
              b: bodyEnd,
              selfMode: resolveMode(ctx, ast.bodyMode),
              fallback: ast.bodyKind,
            }
          : ast.bodyEmbed
            ? { p: "embed", a: bodyStart, b: bodyEnd, direct: ast.bodyEmbed, fallback: ast.bodyKind }
            : { p: "emit", a: bodyStart, b: bodyEnd, kind: ast.bodyKind },
        { p: "emit", a: bodyEnd, b: closeEnd, kind: ast.closeKind },
      );
      return { p: "seq", items };
    }
    case "indentBlock": {
      const blockStart = allocSlot(st, "blkHdr");
      const idStart = allocSlot(st, "idStart");
      const idEnd = allocSlot(st, "idEnd");
      const bodyStart = allocSlot(st, "blkStart");
      const bodyEnd = allocSlot(st, "blkEnd");

      const entry = { start: idStart, end: idEnd, bound: false };
      st.tags.set(ast.indentTag, entry);
      const loweredHeader = lowerPatternNode(ctx, st, ast.header);
      st.tags.delete(ast.indentTag);

      const items: PatNode[] = [{ p: "mark", slot: blockStart }];
      if (entry.bound) {
        items.push({ p: "mark", slot: idStart }, { p: "mark", slot: idEnd });
      }
      items.push(
        loweredHeader,
        {
          p: "scanIndentBlock",
          blockStartSlot: blockStart,
          indentA: entry.bound ? idStart : undefined,
          indentB: entry.bound ? idEnd : undefined,
          prefixByte: ast.prefixByte.length > 0 ? ast.prefixByte.charCodeAt(0) & 0xff : 0,
          bodyStartSlot: bodyStart,
          bodyEndSlot: bodyEnd,
        },
        { p: "emit", a: bodyStart, b: bodyEnd, kind: ast.emit },
      );
      return { p: "seq", items };
    }
  }
}

/** Lowers a Frontend `Pattern` into a Backend `PatNode`. */
export function lowerPattern(ctx: LowerCtx, pat: Pattern): PatNode {
  return lowerPatternNode(ctx, { nextSlot: 0, tags: new Map() }, pat);
}

function lowerEscapeSpec(spec: EscapeSpec): { readonly escape: VMQuotedEsc; readonly escFlags?: number } {
  switch (spec.k) {
    case "none":
      return { escape: VMQuotedEsc.None };
    case "doubled":
      return { escape: VMQuotedEsc.Doubled };
    case "skip":
      return { escape: VMQuotedEsc.BackslashSkip };
    case "backslash":
      return { escape: VMQuotedEsc.Backslash, escFlags: lowerEscapeFeatures(spec.features) };
  }
}

const WORD_CHECK_WHEN_MAP = {
  beforeTable: VMWordCheckWhen.BeforeTable,
  onTableHit: VMWordCheckWhen.OnTableHit,
  onFallback: VMWordCheckWhen.OnFallback,
} as const;

function lowerCommon(ctx: LowerCtx, rule: SyntaxRule): RuleCommon {
  if (rule.prevIn && rule.prevNot) {
    throw new Error(`${ctx.langName}: rule cannot specify both prevIn and prevNot`);
  }
  return {
    atLineStart: rule.atLineStart,
    prevMask: rule.prevIn ? rule.prevIn.mask : rule.prevNot?.mask,
    prevInvert: rule.prevNot ? true : undefined,
    trans: lowerTrans(ctx, rule.trans),
  };
}

function lowerRule(ctx: LowerCtx, modeName: string, rule: SyntaxRule): RuleDef {
  const common = lowerCommon(ctx, rule);
  switch (rule.r) {
    case "lit":
      return {
        ...common,
        op: VMOp.Lit,
        lits: rule.lits,
        emit: rule.emit,
        caseInsensitive: rule.foldCase,
        requireSpaceAfter: rule.requireSpaceAfter,
        nextMask: rule.nextIn?.mask,
      };

    case "ident": {
      const table =
        rule.table !== undefined ? internTable(ctx, rule.table) : undefined;
      const checks: WordCheckDef[] | undefined = rule.checks?.map((c) => {
        const node = lowerPattern(ctx, c.match);
        const guardMask = inferFirstMask(node);
        if (guardMask.length === 0) {
          throw new Error(
            `${ctx.langName}.${modeName}: word check pattern has empty FIRST set`,
          );
        }
        return {
          when: WORD_CHECK_WHEN_MAP[c.when],
          kind: c.emit,
          skipTable:
            c.skipTable !== undefined ? internTable(ctx, c.skipTable) : undefined,
          guardMask,
          node,
          consume: c.consume,
          noSpace: c.noSpace,
          trans: lowerTrans(ctx, c.trans),
        };
      });
      const loweredKindTrans = rule.kindTrans
        ? lowerTrans(ctx, rule.kindTrans.trans)
        : undefined;
      return {
        ...common,
        op: VMOp.Word,
        startMask: rule.start.mask,
        contMask: rule.cont.mask,
        table,
        requireTableHit: rule.requireTableHit,
        callParenSpaces: rule.callParen,
        camelType: rule.camelType,
        fallbackKind: rule.fallback,
        kindTrans: loweredKindTrans
          ? { kind: rule.kindTrans!.kind, trans: loweredKindTrans }
          : undefined,
        wordTrans: rule.wordTrans?.map((wt) => ({
          word: wt.word,
          trans: lowerTrans(ctx, wt.trans),
        })),
        checks,
      };
    }

    case "number": {
      let suffix: { readonly guardMask: ReturnType<typeof inferFirstMask>; readonly node: PatNode } | undefined;
      if (rule.suffix !== undefined) {
        const node = lowerPattern(ctx, rule.suffix);
        const guardMask = inferFirstMask(node);
        if (guardMask.length === 0) {
          throw new Error(`${ctx.langName}: number suffix has empty FIRST mask`);
        }
        suffix = { guardMask, node };
      }
      return {
        ...common,
        op: VMOp.Number,
        dotLeading: rule.dotLeading,
        suffix,
      };
    }

    case "string": {
      const { escape, escFlags } = lowerEscapeSpec(rule.escape);
      return {
        ...common,
        op: VMOp.Quoted,
        quoteByte: rule.quote.charCodeAt(0) & 0xff,
        emit: rule.emit,
        escape,
        escFlags,
        prefix: rule.prefix,
        prefixFold: rule.prefixFold,
        multiline: rule.multiline,
        triple: rule.triple,
      };
    }

    case "comment":
      return {
        ...common,
        op: VMOp.Comment,
        block: rule.block,
        lits: rule.lits,
        open: rule.open,
        close: rule.close,
        nested: rule.nested,
      };

    case "pat": {
      const node = lowerPattern(ctx, rule.pattern);
      let firstMask = inferFirstMask(node);
      if (firstMask.length === 0) {
        throw new Error(
          `${ctx.langName}.${modeName}: pattern rule has empty inferred FIRST byte set`,
        );
      }
      if (firstMask.length > 0 && firstMask.charCodeAt(firstMask.length - 1) >= 0x80) {
        firstMask = unionRangeMask(firstMask, cs.nonAscii.mask);
      }
      return {
        ...common,
        op: VMOp.Pat,
        firstMask,
        node,
      };
    }
  }
}

function lowerMode(ctx: LowerCtx, mode: SyntaxModeDef): ModeDef {
  return {
    name: mode.name,
    defaultKind: mode.defaultKind,
    skipSpaces: mode.skipSpaces,
    newlineTrans: lowerTrans(ctx, mode.newlineTrans),
    defaultTrans: lowerTrans(ctx, mode.defaultTrans),
    rules: mode.rules.map((r) => lowerRule(ctx, mode.name, r)),
  };
}

/** Lowers a declarative `SyntaxLang` into a VM IR `LangSpec`. */
export function lowerLang(lang: SyntaxLang): LangSpec {
  const modeNames = new Set(lang.modes.map((m) => m.name));
  const ctx: LowerCtx = {
    langName: lang.name,
    modeNames,
    tables: [],
    tableIndex: new Map(),
    tableKeyIndex: new Map(),
  };

  const modes = lang.modes.map((m) => lowerMode(ctx, m));

  return {
    name: lang.name,
    aliases: lang.aliases,
    group: lang.group,
    extensions: lang.extensions,
    filenames: lang.filenames,
    internal: lang.internal,
    baseLang: lang.baseLang,
    entryMode: lang.entryMode,
    tableOverrides: lang.tableOverrides?.map((ov) => ({
      replace: { foldCase: ov.replace.foldCase, groups: ov.replace.groups },
      with: { foldCase: ov.with.foldCase, groups: ov.with.groups },
    })),
    tables: ctx.tables,
    modes,
  };
}
