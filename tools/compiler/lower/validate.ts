import { type RangeMask, rangeMaskHas } from "../../../syntax/mask.ts";
import {
  collectDerivedEntryModes,
  collectDerivedTableWords,
  collectPatBindings,
  forEachModePat,
  forEachModeTrans,
  forEachRulePat,
  type LangSpec,
  type ModeDef,
  type PatNode,
  resolveDerivedTables,
  type RuleDef,
  type TransSpec,
  walkPat,
} from "../ir.ts";
import { MAX_WORD_CHECKS, VMOp } from "../vm-format.ts";

export interface GrammarLintIssue {
  readonly lang: string;
  readonly mode?: string;
  readonly message: string;
}

interface PrefixMatcher {
  readonly text: string;
  readonly fold: boolean;
  readonly ruleIdx: number;
}

function addTransTarget(t: TransSpec, out: Set<string>): void {
  if ("mode" in t && t.mode) out.add(t.mode);
  if ("retMode" in t && t.retMode) out.add(t.retMode);
}

function validateTransTargets(
  lang: string,
  modeName: string,
  modes: ReadonlyMap<string, ModeDef>,
  t: TransSpec,
  issues: GrammarLintIssue[],
): void {
  if ("mode" in t && t.mode !== undefined && !modes.has(t.mode)) {
    issues.push({
      lang,
      mode: modeName,
      message: `unknown mode ${JSON.stringify(t.mode)}`,
    });
  }
  if ("retMode" in t && t.retMode !== undefined && !modes.has(t.retMode)) {
    issues.push({
      lang,
      mode: modeName,
      message: `unknown retMode ${JSON.stringify(t.retMode)}`,
    });
  }
}

/**
 * Validates structural IR invariants for a single `LangSpec`:
 * duplicate modes, transition and `selfMode` targets, table bounds,
 * `wordTrans` membership, word-check limits, and mode reachability.
 */
export function validateLangStructure(
  spec: LangSpec,
  extraEntryModes?: ReadonlySet<string>,
  extraTableWords?: ReadonlyMap<number, ReadonlySet<string>>,
): GrammarLintIssue[] {
  const issues: GrammarLintIssue[] = [];
  if (spec.modes.length === 0) return issues;

  const byName = new Map<string, ModeDef>();
  for (const mode of spec.modes) {
    if (byName.has(mode.name)) {
      issues.push({
        lang: spec.name,
        mode: mode.name,
        message: `duplicate mode name ${JSON.stringify(mode.name)}`,
      });
    } else {
      byName.set(mode.name, mode);
    }
  }

  for (const mode of spec.modes) {
    forEachModeTrans(mode, (t) =>
      validateTransTargets(spec.name, mode.name, byName, t, issues),
    );

    for (const rule of mode.rules) {
      if ("table" in rule && rule.table !== undefined) {
        if (rule.table < 0 || rule.table >= spec.tables.length) {
          issues.push({
            lang: spec.name,
            mode: mode.name,
            message: `invalid table idx ${rule.table}`,
          });
        }
      }

      if (rule.op === VMOp.Word) {
        if (rule.checks && rule.checks.length > MAX_WORD_CHECKS) {
          issues.push({
            lang: spec.name,
            mode: mode.name,
            message: `word checks ${rule.checks.length} > ${MAX_WORD_CHECKS}`,
          });
        }
        for (const chk of rule.checks ?? []) {
          if (
            chk.skipTable !== undefined &&
            (chk.skipTable < 0 || chk.skipTable >= spec.tables.length)
          ) {
            issues.push({
              lang: spec.name,
              mode: mode.name,
              message: `invalid skipTable idx ${chk.skipTable}`,
            });
          }
        }
        if (rule.wordTrans?.length) {
          if (
            rule.table === undefined ||
            rule.table < 0 ||
            rule.table >= spec.tables.length
          ) {
            issues.push({
              lang: spec.name,
              mode: mode.name,
              message: "wordTrans requires a valid word table",
            });
          } else {
            const tbl = spec.tables[rule.table]!;
            const tableWords = new Set<string>();
            for (const [, ws] of tbl.groups) {
              for (const w of ws.split(/\s+/)) {
                if (w) tableWords.add(tbl.foldCase ? w.toLowerCase() : w);
              }
            }
            for (const w of extraTableWords?.get(rule.table) ?? []) {
              tableWords.add(w);
            }
            for (const wt of rule.wordTrans) {
              const key = tbl.foldCase ? wt.word.toLowerCase() : wt.word;
              if (!tableWords.has(key)) {
                issues.push({
                  lang: spec.name,
                  mode: mode.name,
                  message: `wordTrans word ${JSON.stringify(wt.word)} is not in the rule's word table`,
                });
              }
            }
          }
        }
      }

      forEachRulePat(rule, (node) => {
        const { selfModes } = collectPatBindings(node);
        for (const target of selfModes) {
          if (!byName.has(target)) {
            issues.push({
              lang: spec.name,
              mode: mode.name,
              message: `unknown selfMode ${JSON.stringify(target)}`,
            });
          }
        }
        walkPat(node, (n) => {
          if (
            n.p === "emitTable" &&
            (n.table < 0 || n.table >= spec.tables.length)
          ) {
            issues.push({
              lang: spec.name,
              mode: mode.name,
              message: `invalid emitTable idx ${n.table}`,
            });
          }
        });
      });
    }
  }

  // Mode reachability BFS from entry mode + any derived-grammar entry modes.
  const reachable = new Set<string>();
  const queue = [spec.modes[0]!.name, ...(extraEntryModes ?? [])];
  while (queue.length > 0) {
    const name = queue.pop()!;
    if (reachable.has(name)) continue;
    reachable.add(name);
    const mode = byName.get(name);
    if (!mode) continue;

    const targets = new Set<string>();
    forEachModeTrans(mode, (t) => addTransTarget(t, targets));
    forEachModePat(mode, (node) => {
      for (const sm of collectPatBindings(node).selfModes) targets.add(sm);
    });
    for (const next of targets) {
      if (!reachable.has(next)) queue.push(next);
    }
  }

  for (const mode of spec.modes) {
    if (!reachable.has(mode.name)) {
      issues.push({
        lang: spec.name,
        mode: mode.name,
        message: `unreachable mode ${JSON.stringify(mode.name)}`,
      });
    }
  }

  return issues;
}

/** Throws if a single `LangSpec` violates any structural IR invariant. */
export function assertValidLangStructure(
  spec: LangSpec,
  extraEntryModes?: ReadonlySet<string>,
  extraTableWords?: ReadonlyMap<number, ReadonlySet<string>>,
): void {
  const issues = validateLangStructure(spec, extraEntryModes, extraTableWords);
  if (issues.length === 0) return;
  const first = issues[0]!;
  const loc = first.mode ? `${first.lang}.${first.mode}` : first.lang;
  throw new Error(`${loc}: ${first.message}`);
}

function patLiteralPrefix(node: PatNode): string | undefined {
  switch (node.p) {
    case "lit":
      return node.fold ? undefined : node.s;
    case "token":
    case "embedBody":
      return patLiteralPrefix(node.body);
    case "seq": {
      let acc = "";
      for (const it of node.items) {
        if (
          it.p === "mark" ||
          it.p === "setLimit" ||
          it.p === "look" ||
          it.p === "assert"
        ) {
          continue;
        }
        const sub = patLiteralPrefix(it);
        if (sub !== undefined) {
          acc += sub;
          if (it.p === "lit" && !it.fold) continue;
        }
        break;
      }
      return acc.length > 0 ? acc : undefined;
    }
    default:
      return undefined;
  }
}

function purePatLit(
  node: PatNode,
): { readonly s: string; readonly fold: boolean } | undefined {
  if (node.p === "lit") return { s: node.s, fold: !!node.fold };
  if (node.p === "token" || node.p === "embedBody") return purePatLit(node.body);
  return undefined;
}

function startsWithPrefix(
  target: string,
  pref: { readonly text: string; readonly fold: boolean },
): boolean {
  if (target.length < pref.text.length) return false;
  if (pref.fold) {
    return target.slice(0, pref.text.length).toLowerCase() === pref.text.toLowerCase();
  }
  return target.startsWith(pref.text);
}

function unconditionalPrefixes(rule: RuleDef, ruleIdx: number): PrefixMatcher[] {
  if (rule.atLineStart || rule.prevMask) return [];
  switch (rule.op) {
    case VMOp.Lit:
      if (rule.requireSpaceAfter || rule.nextMask) return [];
      return rule.lits
        .filter((text) => text.length > 0)
        .map((text) => ({ text, fold: !!rule.caseInsensitive, ruleIdx }));
    case VMOp.Comment:
      return rule.block
        ? rule.open
          ? [{ text: rule.open, fold: false, ruleIdx }]
          : []
        : (rule.lits ?? [])
            .filter((text) => text.length > 0)
            .map((text) => ({ text, fold: false, ruleIdx }));
    case VMOp.Quoted: {
      const q = String.fromCharCode(rule.quoteByte);
      const delim = rule.triple ? q + q + q : q;
      return [{ text: (rule.prefix ?? "") + delim, fold: !!rule.prefixFold, ruleIdx }];
    }
    default:
      return [];
  }
}

function ruleOpeners(rule: RuleDef): string[] {
  switch (rule.op) {
    case VMOp.Lit:
      return [...rule.lits];
    case VMOp.Comment:
      return rule.block ? (rule.open ? [rule.open] : []) : [...(rule.lits ?? [])];
    case VMOp.Quoted: {
      const q = String.fromCharCode(rule.quoteByte);
      const delim = rule.triple ? q + q + q : q;
      return [(rule.prefix ?? "") + delim];
    }
    case VMOp.Pat: {
      const pref = patLiteralPrefix(rule.node);
      return pref ? [pref] : [];
    }
    default:
      return [];
  }
}

function lintChoiceNodes(
  lang: string,
  mode: string,
  loc: string,
  root: PatNode,
  issues: GrammarLintIssue[],
): void {
  walkPat(root, (node) => {
    if (node.p !== "choice") return;
    const seen: Array<{ readonly text: string; readonly fold: boolean }> = [];
    for (const alt of node.alts) {
      const lead = patLiteralPrefix(alt);
      if (lead) {
        const hit = seen.find((prev) => startsWithPrefix(lead, prev));
        if (hit) {
          issues.push({
            lang,
            mode,
            message: `${loc}: choice branch ${JSON.stringify(hit.text)} shadows ${JSON.stringify(lead)}`,
          });
        }
      }
      const pl = purePatLit(alt);
      if (pl && pl.s.length > 0) seen.push({ text: pl.s, fold: pl.fold });
    }
  });
}

/** Runs structural validation and static shadowing checks across lowered `LangSpec`s. */
export function lintLangs(specs: readonly LangSpec[]): GrammarLintIssue[] {
  const issues: GrammarLintIssue[] = [];
  const extraEntries = collectDerivedEntryModes(specs);
  const extraTableWords = collectDerivedTableWords(specs);
  const byName = new Map(specs.map((s) => [s.name, s]));

  for (const spec of specs) {
    if (spec.baseLang && spec.tableOverrides?.length) {
      const base = byName.get(spec.baseLang);
      if (!base) {
        issues.push({ lang: spec.name, message: `unknown baseLang ${spec.baseLang}` });
      } else {
        try {
          resolveDerivedTables(spec, base);
        } catch (err) {
          issues.push({
            lang: spec.name,
            message: err instanceof Error ? err.message : String(err),
          });
        }
      }
    }
    if (spec.modes.length === 0) continue;

    issues.push(
      ...validateLangStructure(spec, extraEntries.get(spec.name), extraTableWords.get(spec.name)),
    );

    for (const mode of spec.modes) {
      const seenPrefixes: PrefixMatcher[] = [];
      let seenUncondDot = -1;
      const seenUncondIdents: Array<{
        readonly ruleIdx: number;
        readonly startMask: RangeMask;
      }> = [];

      for (let i = 0; i < mode.rules.length; i++) {
        const rule = mode.rules[i]!;

        if (rule.op === VMOp.Lit) {
          if (rule.lits.length === 0) {
            issues.push({
              lang: spec.name,
              mode: mode.name,
              message: `rule #${i}: empty lit list`,
            });
          }
          for (const s of rule.lits) {
            if (s.length === 0) {
              issues.push({
                lang: spec.name,
                mode: mode.name,
                message: `rule #${i}: empty literal string`,
              });
            }
          }
          for (let a = 0; a < rule.lits.length; a++) {
            for (let b = a + 1; b < rule.lits.length; b++) {
              const la = rule.lits[a]!;
              const lb = rule.lits[b]!;
              if (
                la.length > 0 &&
                startsWithPrefix(lb, { text: la, fold: !!rule.caseInsensitive })
              ) {
                issues.push({
                  lang: spec.name,
                  mode: mode.name,
                  message: `rule #${i}: literal ${JSON.stringify(la)} shadows ${JSON.stringify(lb)}`,
                });
              }
            }
          }
        } else if (rule.op === VMOp.Comment) {
          if (rule.block) {
            if (!rule.open || !rule.close) {
              issues.push({
                lang: spec.name,
                mode: mode.name,
                message: `rule #${i}: block comment missing open or close delimiter`,
              });
            }
          } else {
            const lits = rule.lits ?? [];
            if (lits.length === 0 || lits.some((s) => s.length === 0)) {
              issues.push({
                lang: spec.name,
                mode: mode.name,
                message: `rule #${i}: line comment has empty delimiter`,
              });
            }
            for (let a = 0; a < lits.length; a++) {
              for (let b = a + 1; b < lits.length; b++) {
                if (lits[a]!.length > 0 && lits[b]!.startsWith(lits[a]!)) {
                  issues.push({
                    lang: spec.name,
                    mode: mode.name,
                    message: `rule #${i}: line comment ${JSON.stringify(lits[a])} shadows ${JSON.stringify(lits[b])}`,
                  });
                }
              }
            }
          }
        } else if (rule.op === VMOp.Word) {
          if (
            rule.kindTrans?.trans.op === "stay" &&
            rule.trans &&
            rule.trans.op !== "stay"
          ) {
            issues.push({
              lang: spec.name,
              mode: mode.name,
              message: `rule #${i}: kindTrans uses stay() while rule.trans is ${rule.trans.op} (use g.to(currentMode) to override rule.trans)`,
            });
          }
        } else if (rule.op === VMOp.Number) {
          if (rule.dotLeading && seenUncondDot >= 0) {
            issues.push({
              lang: spec.name,
              mode: mode.name,
              message: `rule #${seenUncondDot} (".") shadows rule #${i} (dot-leading number)`,
            });
          }
        }

        forEachRulePat(rule, (node, suffix) => {
          lintChoiceNodes(spec.name, mode.name, `rule #${i}${suffix}`, node, issues);
        });

        if (rule.op === VMOp.Quoted && rule.prefix && rule.prefix.length > 0) {
          const b0 = rule.prefix.charCodeAt(0) & 0xff;
          const hit = seenUncondIdents.find((id) => rangeMaskHas(id.startMask, b0));
          if (hit) {
            issues.push({
              lang: spec.name,
              mode: mode.name,
              message: `rule #${hit.ruleIdx} (ident) shadows rule #${i} (prefixed string ${JSON.stringify(rule.prefix)})`,
            });
          }
        }

        // Inter-rule strict-prefix & whole-rule shadowing
        const openers = ruleOpeners(rule);
        let shadowedCount = 0;
        for (const op of openers) {
          const hit = seenPrefixes.find((prev) => startsWithPrefix(op, prev));
          if (hit) {
            shadowedCount++;
            if (op.length > hit.text.length) {
              issues.push({
                lang: spec.name,
                mode: mode.name,
                message: `rule #${hit.ruleIdx} (${JSON.stringify(hit.text)}) shadows rule #${i} (${JSON.stringify(op)})`,
              });
            }
          }
        }
        if (
          openers.length > 0 &&
          shadowedCount === openers.length &&
          !(rule.op === VMOp.Lit && rule.lits.length > 1)
        ) {
          issues.push({
            lang: spec.name,
            mode: mode.name,
            message: `rule #${i} (${JSON.stringify(openers)}) is completely shadowed by earlier rules`,
          });
        }

        for (const pref of unconditionalPrefixes(rule, i)) {
          seenPrefixes.push(pref);
        }
        if (!rule.atLineStart && !rule.prevMask) {
          if (
            rule.op === VMOp.Lit &&
            !rule.requireSpaceAfter &&
            !rule.nextMask &&
            rule.lits.includes(".")
          ) {
            if (seenUncondDot < 0) seenUncondDot = i;
          } else if (rule.op === VMOp.Word && !rule.requireTableHit) {
            seenUncondIdents.push({
              ruleIdx: i,
              startMask: rule.startMask,
            });
          }
        }
      }
    }
  }

  return issues;
}

/** Throws if any lowered `LangSpec` fails structural validation or static grammar linting. */
export function assertValidLangs(specs: readonly LangSpec[]): void {
  const issues = lintLangs(specs);
  if (issues.length === 0) return;
  const lines = issues.map((it) =>
    it.mode ? `  - ${it.lang}.${it.mode}: ${it.message}` : `  - ${it.lang}: ${it.message}`,
  );
  throw new Error(`grammar lint failed (${issues.length} issue(s)):\n${lines.join("\n")}`);
}
