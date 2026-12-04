import {
  type LangSpec,
  type PatNode,
  type RangeMask,
  rangeMaskHas,
  type RuleDef,
  type TransSpec,
  VMOp,
} from "../ir.ts";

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

function collectSelfModes(node: PatNode, out: Set<string>): void {
  switch (node.p) {
    case "embed":
      if (node.selfMode) out.add(node.selfMode);
      break;
    case "seq":
      for (const it of node.items) collectSelfModes(it, out);
      break;
    case "choice":
      for (const alt of node.alts) collectSelfModes(alt, out);
      break;
    case "opt":
    case "repeat":
    case "look":
      collectSelfModes(node.item, out);
      break;
    case "token":
      collectSelfModes(node.body, out);
      break;
  }
}

function addTransTarget(t: TransSpec | undefined, out: Set<string>): void {
  if (!t) return;
  if ("mode" in t && t.mode) out.add(t.mode);
  if ("retMode" in t && t.retMode) out.add(t.retMode);
}

function patLiteralPrefix(node: PatNode): string | undefined {
  switch (node.p) {
    case "lit":
      return node.fold ? undefined : node.s;
    case "token":
      return patLiteralPrefix(node.body);
    case "seq": {
      let acc = "";
      for (const it of node.items) {
        if (it.p === "mark" || it.p === "setLimit" || it.p === "look" || it.p === "assert") {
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

function purePatLit(node: PatNode): { readonly s: string; readonly fold: boolean } | undefined {
  if (node.p === "lit") return { s: node.s, fold: !!node.fold };
  if (node.p === "token") return purePatLit(node.body);
  return undefined;
}

function startsWithPrefix(target: string, pref: { readonly text: string; readonly fold: boolean }): boolean {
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
        : (rule.lits ?? []).filter((text) => text.length > 0).map((text) => ({ text, fold: false, ruleIdx }));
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

function lintChoiceNode(
  lang: string,
  mode: string,
  loc: string,
  node: PatNode,
  issues: GrammarLintIssue[],
): void {
  switch (node.p) {
    case "choice": {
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
        lintChoiceNode(lang, mode, loc, alt, issues);
      }
      break;
    }
    case "seq":
      for (const it of node.items) lintChoiceNode(lang, mode, loc, it, issues);
      break;
    case "opt":
    case "repeat":
    case "look":
      lintChoiceNode(lang, mode, loc, node.item, issues);
      break;
    case "token":
      lintChoiceNode(lang, mode, loc, node.body, issues);
      break;
  }
}

/** Runs static grammar correctness checks across lowered `LangSpec`s. */
export function lintLangs(specs: readonly LangSpec[]): GrammarLintIssue[] {
  const issues: GrammarLintIssue[] = [];

  const extraEntries = new Map<string, Set<string>>();
  for (const spec of specs) {
    if (spec.baseLang && spec.entryMode) {
      let set = extraEntries.get(spec.baseLang);
      if (!set) {
        set = new Set();
        extraEntries.set(spec.baseLang, set);
      }
      set.add(spec.entryMode);
    }
  }

  for (const spec of specs) {
    if (spec.modes.length === 0) continue;

    // 1. Duplicate mode names + reachability
    const byName = new Map<string, (typeof spec.modes)[number]>();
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

    const reachable = new Set<string>();
    const queue = [spec.modes[0]!.name, ...(extraEntries.get(spec.name) ?? [])];
    while (queue.length > 0) {
      const name = queue.pop()!;
      if (reachable.has(name)) continue;
      reachable.add(name);
      const mode = byName.get(name);
      if (!mode) continue;

      const targets = new Set<string>();
      addTransTarget(mode.newlineTrans, targets);
      addTransTarget(mode.defaultTrans, targets);
      for (const rule of mode.rules) {
        addTransTarget(rule.trans, targets);
        if (rule.op === VMOp.Word) {
          addTransTarget(rule.kindTrans?.trans, targets);
          for (const wt of rule.wordTrans ?? []) addTransTarget(wt.trans, targets);
          for (const chk of rule.checks ?? []) collectSelfModes(chk.node, targets);
        } else if (rule.op === VMOp.Pat) {
          collectSelfModes(rule.node, targets);
        } else if (rule.op === VMOp.Number && rule.suffix) {
          collectSelfModes(rule.suffix.node, targets);
        }
      }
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

    // 2. Per-mode rule validation & shadowing
    for (const mode of spec.modes) {
      const seenPrefixes: PrefixMatcher[] = [];
      let seenUncondDot = -1;
      const seenUncondIdents: Array<{ readonly ruleIdx: number; readonly startMask: RangeMask }> = [];

      for (let i = 0; i < mode.rules.length; i++) {
        const rule = mode.rules[i]!;

        // Empty literal / comment delimiter checks + intra-rule shadowing
        if (rule.op === VMOp.Lit) {
          if (rule.lits.length === 0) {
            issues.push({ lang: spec.name, mode: mode.name, message: `rule #${i}: empty lit list` });
          }
          for (const s of rule.lits) {
            if (s.length === 0) {
              issues.push({ lang: spec.name, mode: mode.name, message: `rule #${i}: empty literal string` });
            }
          }
          if (!rule.requireSpaceAfter && !rule.nextMask) {
            for (let a = 0; a < rule.lits.length; a++) {
              const pa = { text: rule.lits[a]!, fold: !!rule.caseInsensitive };
              if (pa.text.length === 0) continue;
              for (let b = a + 1; b < rule.lits.length; b++) {
                const sb = rule.lits[b]!;
                if (startsWithPrefix(sb, pa)) {
                  issues.push({
                    lang: spec.name,
                    mode: mode.name,
                    message: `rule #${i}: literal ${JSON.stringify(pa.text)} shadows ${JSON.stringify(sb)}`,
                  });
                }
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
        } else if (rule.op === VMOp.Pat) {
          lintChoiceNode(spec.name, mode.name, `rule #${i}`, rule.node, issues);
        } else if (rule.op === VMOp.Word) {
          if (rule.kindTrans?.trans.op === "stay" && rule.trans && rule.trans.op !== "stay") {
            issues.push({
              lang: spec.name,
              mode: mode.name,
              message: `rule #${i}: kindTrans uses stay() while rule.trans is ${rule.trans.op} (use g.to(currentMode) to override rule.trans)`,
            });
          }
          for (let c = 0; c < (rule.checks?.length ?? 0); c++) {
            lintChoiceNode(spec.name, mode.name, `rule #${i}.check[${c}]`, rule.checks![c]!.node, issues);
          }
        } else if (rule.op === VMOp.Number) {
          if (rule.suffix) {
            lintChoiceNode(spec.name, mode.name, `rule #${i}.suffix`, rule.suffix.node, issues);
          }
          if (rule.dotLeading && seenUncondDot >= 0) {
            issues.push({
              lang: spec.name,
              mode: mode.name,
              message: `rule #${seenUncondDot} (".") shadows rule #${i} (dot-leading number)`,
            });
          }
        }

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
          if (rule.op === VMOp.Lit && !rule.requireSpaceAfter && !rule.nextMask && rule.lits.includes(".")) {
            if (seenUncondDot < 0) seenUncondDot = i;
          } else if (rule.op === VMOp.Word && !rule.requireTableHit) {
            seenUncondIdents.push({ ruleIdx: i, startMask: rule.startMask });
          }
        }
      }
    }
  }

  return issues;
}

/** Throws if any lowered `LangSpec` fails static grammar linting. */
export function assertValidLangs(specs: readonly LangSpec[]): void {
  const issues = lintLangs(specs);
  if (issues.length === 0) return;
  const lines = issues.map((it) =>
    it.mode ? `  - ${it.lang}.${it.mode}: ${it.message}` : `  - ${it.lang}: ${it.message}`,
  );
  throw new Error(`grammar lint failed (${issues.length} issue(s)):\n${lines.join("\n")}`);
}
