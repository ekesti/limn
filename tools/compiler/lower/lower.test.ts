import { describe, expect, test } from "bun:test";
import { defineLang } from "../../../syntax/dsl/builder.ts";
import { cs } from "../../../syntax/dsl/charset.ts";
import { esc } from "../../../syntax/dsl/escape.ts";
import { strSpec } from "../../../syntax/dsl/families/code.ts";
import { heredoc } from "../../../syntax/dsl/heredoc.ts";
import { barewordRule, sigil } from "../../../syntax/dsl/helpers.ts";
import { interp } from "../../../syntax/dsl/interp.ts";
import { p, STRICT_NUM } from "../../../syntax/dsl/pattern.ts";
import { blockComment, ident, identRule, lineComment, lit, number, rule, string, trans } from "../../../syntax/dsl/rules.ts";
import { skip } from "../../../syntax/dsl/skip.ts";
import { words } from "../../../syntax/dsl/words.ts";
import { forEachRangeMaskByte, rangeMaskHas } from "../../../syntax/mask.ts";
import { tokenize } from "../../../js/src/engine.ts";
import { defineVMGrammar, oncePool } from "../../../js/src/vm/compile.ts";
import { encodeAllLangs, encodeLang } from "../bytecode/encode.ts";
import { escapeByteStr, escapeRustStr, escapeUtf8ByteStr } from "../emit/common.ts";
import { generateGo } from "../emit/go.ts";
import { generateRust } from "../emit/rust.ts";
import { generateTS } from "../emit/ts.ts";
import { generateZig } from "../emit/zig.ts";
import {
  PatEmbedFlag,
  PatLineCloseFlag,
  PatOp,
  VMEscFlag,
  VMLitFlag,
  VMOp,
  VMQuotedEsc,
  VMTransOp,
  VMWordCheckFlag,
  VMWordCheckWhen,
} from "../vm-format.ts";
import { inferFirstMask, lintLangs, lowerLang } from "./index.ts";

function maskStr(mask: string): string {
  let out = "";
  forEachRangeMaskByte(mask, (b) => {
    out += String.fromCharCode(b);
  });
  return out;
}

describe("CharSet algebra", () => {
  test("union, exclude, invert, and range produce canonical masks", () => {
    const digits = cs.range("0", "9");
    expect(maskStr(digits.mask)).toBe("0123456789");

    const signed = digits.union("+-").exclude("0");
    expect(maskStr(signed.mask)).toBe("+-123456789");

    const notNl = cs.not("\n\r");
    let count = 0;
    forEachRangeMaskByte(notNl.mask, () => count++);
    expect(count).toBe(254);
    expect(rangeMaskHas(notNl.mask, 10)).toBe(false);
    expect(rangeMaskHas(notNl.mask, 13)).toBe(false);
    expect(rangeMaskHas(notNl.mask, 65)).toBe(true);
    expect(rangeMaskHas(notNl.mask, 0xff)).toBe(true);
    expect(notNl.invert().mask).toBe(cs.of("\n\r").mask);
  });
});

describe("FIRST-byte static analysis", () => {
  test("infers exact FIRST bytes for literals, folds, options, spans, and anchors", () => {
    const lang = defineLang(
      { name: "first-test", group: "data" },
      (g) => {
        g.mode("root").rules(
          rule(p.seq(p.opt("!"), "[", p.span(cs.not("]\n")), "]").emit("func")),
          rule(
            p.seq(
              p.span(cs.of(" "), { max: 3 }),
              p.choice(p.span(cs.of("`"), { min: 3 }), p.span(cs.of("~"), { min: 3 })),
            ),
          ),
          rule(p.seq(p.atStart(), p.lit("---"))),
          rule(p.litFold("select")),
          rule(p.escape().emit("esc")),
          rule(STRICT_NUM.emit("num")),
        );
      },
    );

    const ir = lowerLang(lang);
    const rules = ir.modes[0]!.rules;
    const firstOf = (idx: number) => {
      const r = rules[idx]!;
      if (r.op !== VMOp.Pat) throw new Error("expected pat rule");
      return maskStr(r.firstMask);
    };

    expect(firstOf(0)).toBe("![");
    expect(firstOf(1)).toBe(" `~");
    expect(firstOf(2)).toBe("-");
    expect(firstOf(3)).toBe("Ss");
    expect(firstOf(4)).toBe("\\");
    expect(firstOf(5)).toBe("+-0123456789");
  });

  test("narrowing via look() and single-byte notLook() is sound", () => {
    const lang = defineLang(
      { name: "look-test", group: "data" },
      (g) => {
        g.mode("root").rules(
          // Single-byte notLook narrows following cs.any accurately (YAML-style key).
          rule(
            p.seq(
              p.notLook(p.char(cs.of(" \t\n\r\"'[{"))),
              p.repeat(
                p.seq(
                  p.notLook(p.choice(p.char(cs.of("\n\r")), p.seq(p.char(cs.ws), "#"))),
                  p.char(cs.any),
                ),
                1,
              ),
            ),
          ),
          // Multi-byte notLook must NOT exclude '/' from cs.any.
          rule(p.seq(p.notLook("//"), p.char(cs.of("/+-")))),
          // Positive look intersects with following set.
          rule(p.seq(p.look(p.char(cs.digit)), p.char(cs.alnum))),
        );
      },
    );

    const ir = lowerLang(lang);
    const r0 = ir.modes[0]!.rules[0]!;
    const r1 = ir.modes[0]!.rules[1]!;
    const r2 = ir.modes[0]!.rules[2]!;
    if (r0.op !== VMOp.Pat || r1.op !== VMOp.Pat || r2.op !== VMOp.Pat) {
      throw new Error("expected pat rules");
    }

    expect(rangeMaskHas(r0.firstMask, " ".charCodeAt(0))).toBe(false);
    expect(rangeMaskHas(r0.firstMask, '"'.charCodeAt(0))).toBe(false);
    expect(rangeMaskHas(r0.firstMask, "[".charCodeAt(0))).toBe(false);
    expect(rangeMaskHas(r0.firstMask, "a".charCodeAt(0))).toBe(true);

    expect(maskStr(r1.firstMask)).toBe("+-/");
    expect(maskStr(r2.firstMask)).toBe("0123456789");
  });

  test("auto-infers WordCheck guardMask", () => {
    const kwds = words({ kwd: "async function" });
    const skip = words({ kwd: "if for" });
    const lang = defineLang(
      { name: "wc-test", group: "js" },
      (g) => {
        g.mode("root").rules(
          ident({
            table: kwds,
            checks: [
              {
                when: "beforeTable",
                match: p.choice(p.seq(":", p.notLook(":")), "?:"),
                emit: "plain",
              },
              {
                when: "onTableHit",
                match: p.choice("(", p.seq("?.", p.span(cs.ws), "(")),
                emit: "func",
                skipTable: skip,
              },
              {
                when: "onFallback",
                match: p.limit(64, p.seq("=", p.span(cs.ws), "=>")),
                emit: "func",
              },
            ],
          }),
        );
      },
    );

    const ir = lowerLang(lang);
    expect(ir.tables.length).toBe(2);
    const r = ir.modes[0]!.rules[0]!;
    if (r.op !== VMOp.Word || !r.checks) throw new Error("expected word rule with checks");
    expect(r.checks[0]!.when).toBe(VMWordCheckWhen.BeforeTable);
    expect(maskStr(r.checks[0]!.guardMask)).toBe(":?");
    expect(r.checks[1]!.when).toBe(VMWordCheckWhen.OnTableHit);
    expect(r.checks[1]!.skipTable).toBe(1);
    expect(maskStr(r.checks[1]!.guardMask)).toBe("(?");
    expect(r.checks[2]!.when).toBe(VMWordCheckWhen.OnFallback);
    expect(maskStr(r.checks[2]!.guardMask)).toBe("=");
  });
});

describe("lowerLang + encodeLang integration", () => {
  test("lowers all structural patterns and encodes to valid VM IR bytecode", () => {
    const kwds = words({ kwd: "if else", const: "true false" });
    const lang = defineLang(
      { name: "full-ir-test", group: "scripting", extensions: ["irt"] },
      (g) => {
        const root = g.mode("root");
        const afterDot = g.expect("afterDot", ident({ fallback: "prop", trans: g.pop() }));

        root.skipSpaces().rules(
          // Delimited (Lua-style)
          rule(
            p
              .delimited({
                open: "--[",
                capture: p.span(cs.of("=")),
                openAfter: "[",
                closePre: "]",
                closePost: "]",
              })
              .emit("cmnt"),
          ),
          // Fenced (Markdown-style)
          rule(
            p.fenced({
              indent: p.span(cs.of(" "), { max: 3 }),
              fence: p.span(cs.of("`"), { min: 3 }),
              info: (lang) =>
                p.seq(p.span(cs.ws), lang(p.span(cs.not(" \t,\n{"))), p.span(cs.not("\n"))),
              infoKind: "type",
              maxLead: 3,
              fenceKind: "kwd",
              trailingNewline: true,
            }),
            { atLineStart: true },
          ),
          // InlineDelim
          rule(p.inlineDelim({ delim: p.span(cs.of("`"), { min: 1 }), emit: "str" })),
          // Heredoc
          rule(
            p.heredoc({
              open: "<<-",
              openKind: "oper",
              strip: "tab",
              delim: (cap) =>
                p.seq(
                  p.opt(p.char(cs.of("'\""))),
                  cap(p.span(cs.identCont, { min: 1, max: 32 })),
                  p.opt(p.char(cs.of("'\""))),
                ),
              delimKind: "kwd",
              bodyKind: "str",
            }),
          ),
          // IndentBlock
          rule(
            p.indentBlock({
              header: (indentDigit) =>
                p.seq(
                  p.seq("|", p.opt(indentDigit(p.char(cs.range("1", "9"))))).emit("oper"),
                  "\n",
                ),
              prefixByte: "-",
              emit: "str",
            }),
            { prevIn: cs.of(" \t\n:") },
          ),
          // Balanced with body embed + closeKind
          rule(
            p.seq(
              p.lit("{").emit("punct"),
              p.balanced("{", "}", {
                skip: skip().quote('"').quote("'").quote("`", { multiline: true, raw: true }),
                body: { embedLookup: "js" },
                closeKind: "punct",
              }),
            ),
          ),
          // Until with body embed
          rule(
            p.seq(
              p.lit("{{").emit("punct"),
              p.until("}}", { body: { embedLookup: "js" } }),
              p.opt(p.lit("}}").emit("punct")),
            ),
          ),
          // Sigil with table lookup (classifySpan) + table deduplication
          sigil("#", { start: cs.identStart, cont: cs.identCont, table: kwds, emit: "func" }),
          // String with all escape modes
          string('"', { escape: esc.backslash() }),
          string("'", { escape: esc.doubled }),
          lit(".", "punct", { trans: g.push(afterDot) }),
          ident({ table: kwds, callParen: true }),
          barewordRule(cs.of(" \t\n;"), { table: kwds, strictNum: true }),
        );
      },
    );

    const ir = lowerLang(lang);
    // `kwds` referenced 3 times deduplicates to 1 table.
    expect(ir.tables.length).toBe(1);
    const strRule = ir.modes[0]!.rules.find((r) => r.op === VMOp.Quoted);
    if (!strRule || strRule.op !== VMOp.Quoted) throw new Error("missing quoted rule");
    expect(strRule.escape).toBe(VMQuotedEsc.Backslash);

    const encoded = encodeLang(ir);
    expect(encoded.code.length).toBeGreaterThan(0);
    expect(encoded.pool.patCode.length).toBeGreaterThan(0);
  });

  test("rejects unknown mode references and conflicting prevIn/prevNot", () => {
    expect(() =>
      lowerLang(
        defineLang({ name: "bad-mode", group: "data" }, (g) => {
          g.mode("root").rules(lit("x", "kwd", { trans: g.to("nonexistent") }));
        }),
      ),
    ).toThrow(/unknown mode/);

    expect(() =>
      lowerLang(
        defineLang({ name: "bad-prev", group: "data" }, (g) => {
          g.mode("root").rules(
            lit("x", "kwd", { prevIn: cs.ws, prevNot: cs.identCont }),
          );
        }),
      ),
    ).toThrow(/prevIn and prevNot/);

    expect(() =>
      encodeLang(
        lowerLang(
          defineLang({ name: "bad-wordtrans", group: "data" }, (g) => {
            const next = g.mode("next");
            g.mode("root").rules(
              ident({
                table: words({ kwd: "if" }),
                wordTrans: [{ word: "missing", trans: g.to(next) }],
              }),
            );
          }),
        ),
      ),
    ).toThrow(/not in the rule's word table/);

    expect(() =>
      encodeLang(
        lowerLang(
          defineLang({ name: "dead-mode", group: "data" }, (g) => {
            g.mode("root").rules(lit("x", "kwd"));
            g.mode("orphan").rules(lit("y", "kwd"));
          }),
        ),
      ),
    ).toThrow(/unreachable mode/);

    expect(inferFirstMask({ p: "lit", s: "" })).toBe("");
  });

  test("lowers and encodes selfMode embeds without external embeds or dead-mode errors", () => {
    const lang = defineLang({ name: "self-mode-test", group: "data" }, (g) => {
      const root = g.mode("root");
      const heredocBody = g.mode("heredocBody");
      const subExpr = g.mode("subExpr");

      root.rules(
        rule(
          p.heredoc({
            open: "<<",
            openKind: "oper",
            delim: (cap) => cap(p.span(cs.identStart, { min: 1 })),
            delimKind: "kwd",
            restOfLine: p.span(cs.not("\n")).embedMode(root),
            bodyKind: "str",
            bodyMode: heredocBody,
          }),
        ),
        rule(
          p.seq(
            p.lit("${").emit("punct"),
            p.balanced("{", "}", { body: { embedMode: subExpr }, closeKind: "punct" }),
          ),
        ),
      );
      heredocBody.defaultKind("str").rules(lit("$", "var"));
      subExpr.rules(lit("x", "kwd"));
    });

    const ir = lowerLang(lang);
    const encoded = encodeLang(ir);
    expect(encoded.embeds).toEqual([]);
    expect(encoded.code.length).toBeGreaterThan(0);
  });
});

describe("static grammar lints", () => {
  test("detects comment, quote, literal, choice, dot-number, and ident-prefix shadowing", () => {
    const bad = lowerLang(
      defineLang({ name: "lint-bad", group: "data" }, (g) => {
        g.mode("root").rules(
          lineComment("#"),
          blockComment("#=", "=#"),
          string('"', { escape: esc.backslash() }),
          string('"', { triple: true, escape: esc.backslash() }),
          lit(["=", "=="], "oper"),
          rule(p.choice(":", ":=").emit("oper")),
          lit(".", "punct"),
          number({ dotLeading: true }),
          ident(),
          string('"', { prefix: "f", escape: esc.backslash() }),
        );
        g.mode("orphan").rules(lit("x", "kwd"));
      }),
    );

    const msgs = lintLangs([bad]).map((it) => it.message);
    expect(msgs.some((m) => m.includes('"#="'))).toBe(true);
    expect(msgs.some((m) => m.includes(JSON.stringify('"""')))).toBe(true);
    expect(msgs.some((m) => m.includes('"=="'))).toBe(true);
    expect(msgs.some((m) => m.includes('":="'))).toBe(true);
    expect(msgs.some((m) => m.includes("dot-leading number"))).toBe(true);
    expect(msgs.some((m) => m.includes('prefixed string "f"'))).toBe(true);
    expect(msgs.some((m) => m.includes('unreachable mode "orphan"'))).toBe(true);
  });

  test("allows longer-before-shorter ordering and shared fallback tables", () => {
    const ok = lowerLang(
      defineLang({ name: "lint-ok", group: "data" }, (g) => {
        g.mode("root").rules(
          blockComment("#=", "=#"),
          lineComment("#"),
          string('"', { triple: true, escape: esc.backslash() }),
          string('"', { prefix: "f", escape: esc.backslash() }),
          string('"', { escape: esc.backslash() }),
          number({ dotLeading: true }),
          lit(["==", "="], "oper"),
          lit([".", "#", ";"], "punct"),
          ident(),
        );
      }),
    );

    expect(lintLangs([ok])).toEqual([]);
  });
});

describe("orthogonal escape flags", () => {
  test("lowers plain backslash and feature subsets onto Quoted and ScanEscape", () => {
    const ir = lowerLang(
      defineLang({ name: "esc-test", group: "data" }, (g) => {
        g.mode("root").rules(
          string('"', { escape: esc.backslash() }),
          string("'", { escape: esc.backslash("hex2", "uBrace") }),
          rule(p.escape(esc.backslash("u4")).emit("esc")),
        );
      }),
    );
    const [r0, r1, r2] = ir.modes[0]!.rules;
    if (!r0 || r0.op !== VMOp.Quoted || !r1 || r1.op !== VMOp.Quoted || !r2 || r2.op !== VMOp.Pat) {
      throw new Error("unexpected rule ops");
    }
    expect(r0.escape).toBe(VMQuotedEsc.Backslash);
    expect(r0.escFlags).toBe(0);
    expect(r1.escape).toBe(VMQuotedEsc.Backslash);
    expect(r1.escFlags).toBe(VMEscFlag.Hex2 | VMEscFlag.UBrace);
    expect(r2.node).toEqual({
      p: "token",
      kind: "esc",
      trimRight: undefined,
      body: { p: "scanEscape", flags: VMEscFlag.U4 },
    });
    expect(encodeLang(ir).code.length).toBeGreaterThan(0);
  });
});

describe("immutable DSL builders", () => {
  test("skip() derives without mutating base and rejects empty skip", () => {
    expect(() => skip().toPattern()).toThrow();
    const quotes = skip().quote('"', { multiline: true }).quote("'", { raw: true });
    const withHash = quotes.lineComment("#");
    const qAst = quotes.toPattern().ast;
    const hAst = withHash.toPattern().ast;
    if (qAst.k !== "choice" || hAst.k !== "choice") throw new Error("expected choice");
    expect(qAst.alts.length).toBe(2);
    expect(hAst.alts.length).toBe(3);
  });

  test("WordTable.add() extends immutably, preserves foldCase, and checks duplicates", () => {
    const base = words({ foldCase: true, kwd: "if else", const: "true" });
    const ext = base.add({ kwd: "while", type: "int" });
    expect(base.groups).toEqual([
      ["kwd", "if else"],
      ["const", "true"],
    ]);
    expect(ext.foldCase).toBe(true);
    expect(ext.groups).toEqual([
      ["kwd", "if else while"],
      ["type", "int"],
      ["const", "true"],
    ]);
    expect(() => base.add({ type: "IF" })).toThrow(/duplicate word/);
  });

  test("strSpec() expands triples before singles and derives immutably", () => {
    expect(() => strSpec().variants()).toThrow();
    const base = strSpec('"', "'").withTriple().escape(esc.backslash("u4"));
    const prefixed = base.prefix("f", { fold: true }).interp(interp.format());
    const baseSpecs = base.variants();
    const prefSpecs = prefixed.variants();
    expect(baseSpecs.map((s) => `${s.triple ? "3" : "1"}${s.quote}`)).toEqual(['3"', "3'", '1"', "1'"]);
    expect(baseSpecs[0]?.prefix).toBeUndefined();
    expect(baseSpecs[0]?.interp).toBeUndefined();
    expect(prefSpecs[0]?.prefix).toEqual({ text: ["f"], fold: true });
    expect(prefSpecs[0]?.interp?.open).toBe("{");
  });

  test("identRule() derives word transitions and checks immutably", () => {
    const tbl = words({ kwd: "if else" });
    const base = identRule({ table: tbl }).onFallback(":", "prop");
    const derived = base.onWords(["if", "else"], trans.stay()).fallback("func");
    const baseRule = base.toRule();
    const derivedRule = derived.toRule();
    if (baseRule.r !== "ident" || derivedRule.r !== "ident") throw new Error("expected ident");
    expect(baseRule.wordTrans).toBeUndefined();
    expect(baseRule.fallback).toBeUndefined();
    expect(derivedRule.wordTrans?.map((w) => w.word)).toEqual(["if", "else"]);
    expect(derivedRule.fallback).toBe("func");
    expect(derivedRule.checks?.length).toBe(1);
  });

  test("heredoc() derives variants immutably and validates required fields", () => {
    expect(() => heredoc().toPattern()).toThrow();
    const base = heredoc().noSpace().delim((cap) => cap("EOF"));
    const sAst = base.open("<<-", { strip: "ws" }).toPattern().ast;
    const pAst = base.open("<<").toPattern().ast;
    if (sAst.k !== "heredoc" || pAst.k !== "heredoc") throw new Error("expected heredoc");
    expect(sAst.open).toBe("<<-");
    expect(sAst.strip).toBe("ws");
    expect(pAst.open).toBe("<<");
    expect(pAst.strip).toBeUndefined();
  });
});

describe("compiler structural validation and codegen invariants", () => {
  test("lintLangs traverses embedBody and balanced.skip for reachability and choice shadowing", () => {
    const ok = lowerLang(
      defineLang({ name: "embed-body-reach", group: "data" }, (g) => {
        const root = g.mode("root");
        const inner = g.mode("inner");
        root.rules(
          rule(p.seq("@", p.span(cs.not("\n"), { min: 1 }).embedMode(inner))),
        );
        inner.rules(lit("x", "kwd"));
      }),
    );
    expect(lintLangs([ok])).toEqual([]);

    const bad = lowerLang(
      defineLang({ name: "embed-body-shadow", group: "data" }, (g) => {
        const root = g.mode("root");
        const inner = g.mode("inner");
        root.rules(
          rule(
            p.seq(
              "@",
              p.choice(":", ":=").embedMode(inner),
            ),
          ),
        );
        inner.rules(lit("x", "kwd"));
      }),
    );
    const msgs = lintLangs([bad]).map((it) => it.message);
    expect(msgs.some((m) => m.includes('":="'))).toBe(true);
  });

  test("encodeAllLangs derives transitive cross-group featureGroups automatically", () => {
    const shared = lowerLang(
      defineLang({ name: "shared-sub", group: "shell" }, (g) => {
        g.mode("root").rules(lit("a", "kwd"));
      }),
    );
    const hostJs = lowerLang(
      defineLang({ name: "host-js", group: "js" }, (g) => {
        g.mode("root").rules(
          rule(p.seq("/", p.span(cs.not("/\n"), { min: 1 }).embed("shared-sub"), "/")),
        );
      }),
    );
    const bundle = encodeAllLangs([hostJs, shared]);
    const encShared = bundle.langs.find((l) => l.spec.name === "shared-sub")!;
    const poolShared = bundle.pools.find((p) => p.id === "shared-sub")!;
    expect(encShared.featureGroups).toEqual(["js", "shell"]);
    expect(poolShared.featureGroups).toEqual(["js", "shell"]);

    const rustFiles = generateRust({
      bundle,
      publicLangs: [hostJs, shared],
      themes: [],
      detect: { maxBytes: 64, langs: [], bias: [], shebangs: [], prefixes: [], feats: [], entries: [] },
    });
    const grammarsRs = rustFiles.find(([path]) => path === "rust/src/generated/grammars.rs")![1];
    expect(grammarsRs).toContain('#[cfg(any(feature = "lang-js", feature = "lang-shell"))]');
  });

  test("emitters normalize hyphenated public language names and map CLI extensions to canonical names", () => {
    const lang = lowerLang(
      defineLang(
        { name: "my-lang", group: "data", extensions: ["mlg"] },
        (g) => {
          g.mode("root").rules(lit("x", "kwd"));
        },
      ),
    );
    const input = {
      bundle: encodeAllLangs([lang]),
      publicLangs: [lang],
      themes: [],
      detect: { maxBytes: 64, langs: [], bias: [], shebangs: [], prefixes: [], feats: [], entries: [] },
    };

    const tsLang = generateTS(input).find(([path]) => path === "js/src/generated/lang.ts")![1];
    expect(tsLang).toContain("myLang,");
    expect(tsLang).toContain("myLang(),");
    expect(tsLang).not.toContain("my-lang");

    const rustLang = generateRust(input).find(([path]) => path === "rust/src/generated/lang.rs")![1];
    expect(rustLang).toContain("pub use super::grammars::{my_lang};");
    expect(rustLang).toContain("grammars.push(my_lang().clone());");

    const zigLang = generateZig(input).find(([path]) => path === "zig/src/generated/lang.zig")![1];
    expect(zigLang).toContain("pub const my_lang = grammars.my_lang;");
    expect(zigLang).toContain("my_lang().*,");

    const goExt = generateGo(input).find(([path]) => path === "cmd/limn/ext_gen.go")![1];
    expect(goExt).toContain('case "mlg":\n\t\treturn "my-lang"');
  });

  test("string literal escapers handle raw masks and non-ASCII UTF-8 safely per target", () => {
    expect(escapeByteStr("\x00\x7f\xff")).toBe('"\\x00\\x7f\\xff"');
    expect(escapeUtf8ByteStr("a→b")).toBe('"a\\xe2\\x86\\x92b"');
    expect(escapeRustStr("a→b")).toBe('"a\\u{2192}b"');
    expect(escapeRustStr('a\n\t"\\')).toBe('"a\\n\\t\\"\\\\"');
  });
});

describe("V2 bytecode and PatCode invariants", () => {
  test("encodes inline ASCII single-byte literals, PatOp.Byte, EmitCur, inline Look, and merged ScanLineClose", () => {
    const ir = lowerLang(
      defineLang({ name: "v2-ops-test", group: "data" }, (g) => {
        g.mode("root").rules(
          lit(["{", "}"], "punct"),
          rule(p.seq(p.lit("@").emit("kwd"), p.look("x"), p.span(cs.alpha, { min: 1 }))),
          rule(
            p.fenced({
              fence: p.span(cs.of("`"), { min: 3 }),
              info: (lang) => lang(p.span(cs.alpha)),
              maxLead: 3,
              fenceKind: "kwd",
              trailingNewline: true,
            }),
            { atLineStart: true },
          ),
        );
      }),
    );
    const enc = encodeLang(ir);
    // Rule 0 is Lit with InlineBytes flag (1 << 3) and raw ASCII bytes '{', '}' (not in string pool).
    expect(enc.code[0]).toBe(3); // 3 rules
    expect(enc.code[2]).toBe(VMOp.Lit);
    expect(enc.code[5]! & VMLitFlag.InlineBytes).not.toBe(0);
    expect(enc.code[7]).toBe("{".charCodeAt(0));
    expect(enc.code[8]).toBe("}".charCodeAt(0));
    expect(enc.pool.strings).not.toContain("{");
    expect(enc.pool.strings).not.toContain("@");

    // PatCode contains Byte, EmitCur, Look, Span1, ScanLineClose (with FenceRepeat), and tracked Embed.
    const pat = enc.pool.patCode;
    expect(pat).toContain(PatOp.Byte);
    expect(pat).toContain(PatOp.EmitCur);
    expect(pat).toContain(PatOp.Look);
    expect(pat).toContain(PatOp.Span1);
    expect(pat).toContain(PatOp.ScanLineClose);
    const slcIdx = pat.indexOf(PatOp.ScanLineClose);
    expect(pat[slcIdx + 3]! & PatLineCloseFlag.FenceRepeat).not.toBe(0);
    expect(pat[slcIdx + 4]).toBe(3); // maxLead = 3
  });

  test("sets PatEmbedFlag.Tracked ONLY for unconditional tail embeds (keeps SVG CDATA & Astro frontmatter untracked)", () => {
    const findEmbedFlags = (code: readonly number[]): number[] => {
      const out: number[] = [];
      let i = 0;
      while (i < code.length) {
        const op = code[i++]!;
        switch (op) {
          case PatOp.Ret:
          case PatOp.AnyUtf8:
          case PatOp.StdNum:
            break;
          case PatOp.Byte:
          case PatOp.Lit:
          case PatOp.LitFold:
          case PatOp.Class:
          case PatOp.Span0:
          case PatOp.Span1:
          case PatOp.Assert:
          case PatOp.Choice8:
          case PatOp.Commit8:
          case PatOp.Mark:
          case PatOp.ScanEscape:
            i += 1;
            break;
          case PatOp.Choice16:
          case PatOp.Commit16:
          case PatOp.EmitCur:
          case PatOp.SetLimit:
            i += 2;
            break;
          case PatOp.Look: {
            const hdr = code[i++]!;
            i += hdr & 2 ? 2 : 1;
            break;
          }
          case PatOp.SpanRange:
          case PatOp.EmitSpan:
            i += 3;
            break;
          case PatOp.Embed:
            out.push(code[i + 2]!);
            i += 5;
            break;
          case PatOp.ScanLineClose:
          case PatOp.ScanIndentBlock:
            i += 6;
            break;
          case PatOp.EmitTable:
          case PatOp.ScanDelimClose:
            i += 7;
            break;
          case PatOp.Until:
            i += 3 + (code[i + 1]! & 2 ? 1 : 0);
            break;
          case PatOp.Balanced:
            i += 5 + (code[i + 2]! & 2 ? 1 : 0) + (code[i + 2]! & 4 ? 3 : 0);
            break;
        }
      }
      return out;
    };

    // 1. Tail until-embed (HTML script) -> tracked, closeKind = 0
    const tailUntil = encodeLang(
      lowerLang(
        defineLang({ name: "tail-until", group: "web" }, (g) => {
          g.mode("root").rules(
            rule(p.seq(p.lit(">").emit("punct"), p.until("</script", { fold: true, body: { embedLookup: "js" } }))),
          );
        }),
      ),
    );
    const tailFlags = findEmbedFlags(tailUntil.pool.patCode);
    expect(tailFlags.length).toBe(1);
    expect(tailFlags[0]! & PatEmbedFlag.Tracked).not.toBe(0);
    expect(tailFlags[0]! >>> PatEmbedFlag.CloseKindShift).toBe(0);

    // 2. Astro-style frontmatter (trailing opt closing ---) -> UNTRACKED
    const astroFm = encodeLang(
      lowerLang(
        defineLang({ name: "astro-fm", group: "web" }, (g) => {
          g.mode("root").rules(
            rule(
              p.seq(
                p.atStart(),
                p.lit("---").emit("section"),
                p.newline(),
                p.until("\n---", { body: { embedLookup: "ts" } }),
                p.opt(p.seq("\n", p.lit("---").emit("section"))),
              ),
            ),
          );
        }),
      ),
    );
    const astroFlags = findEmbedFlags(astroFm.pool.patCode);
    expect(astroFlags.length).toBe(1);
    expect(astroFlags[0]! & PatEmbedFlag.Tracked).toBe(0);

    // 3. SVG-style CDATA choice: branch 1 (CDATA with trailing until) UNTRACKED, branch 2 (tail until) TRACKED
    const svgCdata = encodeLang(
      lowerLang(
        defineLang({ name: "svg-cdata", group: "web" }, (g) => {
          g.mode("root").rules(
            rule(
              p.seq(
                p.lit(">").emit("punct"),
                p.choice(
                  p.seq(
                    p.lit("<![CDATA[").emit("kwd"),
                    p.until("]]>", { body: { embedLookup: "js" } }),
                    p.opt(p.lit("]]>").emit("kwd")),
                    p.until("</script", { fold: true }),
                  ),
                  p.until("</script", { fold: true, body: { embedLookup: "js" } }),
                ),
              ),
            ),
          );
        }),
      ),
    );
    const svgFlags = findEmbedFlags(svgCdata.pool.patCode);
    expect(svgFlags.length).toBe(2);
    expect(svgFlags[0]! & PatEmbedFlag.Tracked).toBe(0);
    expect(svgFlags[1]! & PatEmbedFlag.Tracked).not.toBe(0);

    // 4. Heredoc with bodyMode -> TRACKED with closeKind = kwd (1)
    const hd = encodeLang(
      lowerLang(
        defineLang({ name: "hd-track", group: "shell" }, (g) => {
          const root = g.mode("root");
          const body = g.mode("body");
          root.rules(
            rule(
              p.heredoc({
                open: "<<",
                openKind: "oper",
                delim: (cap) => cap(p.span(cs.alpha, { min: 1 })),
                delimKind: "kwd",
                bodyKind: "str",
                bodyMode: body,
              }),
            ),
          );
          body.defaultKind("str").rules(lit("$", "var"));
        }),
      ),
    );
    const hdFlags = findEmbedFlags(hd.pool.patCode);
    expect(hdFlags.length).toBe(1);
    expect(hdFlags[0]! & PatEmbedFlag.Tracked).not.toBe(0);
    expect(hdFlags[0]! >>> PatEmbedFlag.CloseKindShift).toBe(1); // kwd = 1
  });

  test("rejects languages exceeding 255 unique rules", () => {
    const ir = lowerLang(
      defineLang({ name: "too-many-rules", group: "data" }, (g) => {
        const rules = Array.from({ length: 256 }, (_, i) => lit(`tok_${i}`, "kwd"));
        g.mode("root").rules(...rules);
      }),
    );
    expect(() => encodeLang(ir)).toThrow(/exceeds 255/);
  });

  test("lowers, encodes, and executes WordCheck trans with zero overhead when omitted", () => {
    const kwds = words({ kwd: "if call soft" });

    // 1. Omitted trans and stay() emit identical check bytes (no WC_HAS_TRANS bit).
    const plain = encodeLang(
      lowerLang(
        defineLang({ name: "wc-no-trans", group: "data" }, (g) => {
          g.mode("root").rules(identRule({ table: kwds }).beforeTable('"', "str", { consume: true }));
        }),
      ),
    );
    const stay = encodeLang(
      lowerLang(
        defineLang({ name: "wc-stay-trans", group: "data" }, (g) => {
          g.mode("root").rules(
            identRule({ table: kwds }).beforeTable('"', "str", { consume: true, trans: trans.stay() }),
          );
        }),
      ),
    );
    expect(stay.code).toEqual(plain.code);

    // 2. Full check-trans grammar: beforeTable, onTableHit (hit + demote), onFallback, and reachability.
    const ir = lowerLang(
      defineLang({ name: "wc-trans-test", group: "data" }, (g) => {
        const root = g.mode("root");
        const strBody = g.mode("strBody");
        const tagMode = g.mode("tagMode");
        const genMode = g.mode("genMode");
        const demoteMode = g.mode("demoteMode");

        root.skipSpaces().rules(
          identRule({ table: kwds })
            .beforeTable('"', "str", { consume: true, trans: g.push(strBody) })
            .onTableHit("!", "func", { noSpace: true, trans: g.push(tagMode) })
            .onFallback("<", "type", { noSpace: true, trans: g.push(genMode) }),
          lit("@", "punct", { trans: g.push(demoteMode) }),
        );
        strBody.defaultKind("str").rules(lit('"', "str", { trans: g.pop() }));
        tagMode.skipSpaces().defaultKind("cmnt").rules(
          lit("!", "oper"),
          identRule({ fallback: "prop", trans: g.pop() }),
        );
        genMode.skipSpaces().rules(
          lit(">", "oper", { trans: g.pop() }),
          lit("<", "oper"),
          identRule({ fallback: "type" }),
        );
        demoteMode.skipSpaces().rules(
          identRule({ table: kwds, fallback: "var" })
            .onTableHit("=", "plain", { noSpace: true, trans: g.push(tagMode) })
            .onFallback("?", "num", { noSpace: true }),
          lit("=", "oper", { trans: g.pop() }),
        );
      }),
    );

    // Modes reachable solely via word-check transitions pass structural linting.
    expect(lintLangs([ir])).toEqual([]);
    const enc = encodeLang(ir);

    // Rule 0 (root ident) encodes WC_HAS_TRANS + Push for each of its 3 checks.
    const rule0Off = 2;
    expect(enc.code[rule0Off]).toBe(VMOp.Word);
    const chk0Hdr = enc.code[rule0Off + 6]!;
    expect(chk0Hdr & VMWordCheckFlag.HasTrans).not.toBe(0);
    expect(chk0Hdr & VMWordCheckFlag.Consume).not.toBe(0);
    expect(enc.code[rule0Off + 12]).toBe(VMTransOp.Push);
    expect(enc.code[rule0Off + 13]).toBe(1); // strBody

    // Execute through the JS VM runtime end-to-end.
    const pool = oncePool(
      enc.pool.strings,
      enc.pool.masks,
      Buffer.from(enc.pool.patCode).toString("base64"),
    );
    const rawTables = enc.tables.map((t) =>
      t.groups.map(([k, ws]) => `${{ plain: 0, kwd: 1, type: 2, const: 3, num: 4, str: 5, esc: 6, cmnt: 7, func: 8, var: 9, prop: 10, oper: 11, punct: 12, section: 13, ins: 14, del: 15, err: 16 }[k]} ${ws}`).join("\n"),
    );
    const grammar = defineVMGrammar(
      "wc-trans-test",
      pool,
      Buffer.from(enc.code).toString("base64"),
      rawTables,
    )();
    const src = 'sql"hi" call!x foo<bar> @soft= if';
    const got = tokenize(src, grammar, undefined).map((t) => [t.kind, src.slice(t.start, t.end)]);
    expect(got).toEqual([
      [5, 'sql"hi"'],
      [0, " "],
      [8, "call"],
      [11, "!"],
      [10, "x"],
      [0, " "],
      [2, "foo"],
      [11, "<"],
      [2, "bar"],
      [11, ">"],
      [0, " "],
      [12, "@"],
      [9, "soft"],
      [11, "="],
      [0, " "],
      [1, "if"],
    ]);
  });

  test("splits priority-safe mixed opLit rules and inlines exclusive 2-byte ASCII pat.lit", () => {
    const safe = encodeLang(
      lowerLang(
        defineLang({ name: "lit-split-safe", group: "data" }, (g) => {
          g.mode("root").rules(lit(["::", ":", ";"], "punct"));
        }),
      ),
    );
    expect(safe.code[0]).toBe(2); // split into multi + inline single
    expect(safe.pool.strings).toEqual(["::"]);

    const unsafe = encodeLang(
      lowerLang(
        defineLang({ name: "lit-split-unsafe", group: "data" }, (g) => {
          g.mode("root").rules(
            lit(["=", "=="], "oper", { nextIn: cs.ws }),
            lit(["a", "Ab"], "kwd", { foldCase: true, nextIn: cs.ws }),
          );
        }),
      ),
    );
    expect(unsafe.code[0]).toBe(2); // neither split (single precedes multi with same first byte)
    expect(unsafe.pool.strings).toContain("=");
    expect(unsafe.pool.strings).toContain("a");

    const pat2 = lowerLang(
      defineLang({ name: "pat2-inline", group: "data" }, (g) => {
        g.mode("root").rules(
          lit("==", "oper"),
          rule(p.seq(p.lit("<>").emit("oper"), p.lit("==").emit("oper"))),
        );
      }),
    );
    const bundle = encodeAllLangs([pat2]);
    const pool = bundle.pools[0]!;
    // "<>" is exclusive to a single non-fold pat.lit -> emitted as 2x PatOp.Byte, not in pool.strings.
    expect(pool.strings).not.toContain("<>");
    expect(pool.strings).toContain("==");
    expect(pool.patCode).toContain(PatOp.Byte);
    expect(pool.patCode).toContain("<".charCodeAt(0));
    expect(pool.patCode).toContain(">".charCodeAt(0));
  });

  test("emits derived baseLang aliases and tableOverrides consistently across all 4 targets", () => {
    const baseTbl = words({ kwd: "class" });
    const derivedTbl = baseTbl.add({ kwd: "struct" });
    const base = lowerLang(
      defineLang({ name: "base-lang", aliases: ["bl"], group: "data" }, (g) => {
        const root = g.mode("root");
        const typeHead = g.expectIdent("typeHead", { fallback: "type" });
        root
          .skipSpaces()
          .rules(identRule({ table: baseTbl, fallback: "var" }).onWords(["class", "struct"], g.push(typeHead)));
      }),
    );
    const derivedWithTbl = lowerLang({
      name: "ext-lang",
      aliases: ["el"],
      group: "data",
      baseLang: "base-lang",
      tableOverrides: [{ replace: baseTbl, with: derivedTbl }],
      modes: [],
    });
    const derivedNoAlias = lowerLang({
      name: "sub-lang",
      group: "data",
      baseLang: "base-lang",
      modes: [],
    });

    expect(lintLangs([base, derivedWithTbl, derivedNoAlias])).toEqual([]);

    const badOverride = lowerLang({
      name: "bad-ov",
      group: "data",
      baseLang: "base-lang",
      tableOverrides: [{ replace: words({ kwd: "missing" }), with: derivedTbl }],
      modes: [],
    });
    expect(lintLangs([base, badOverride]).some((i) => i.message.includes("tableOverride"))).toBe(true);

    const bundle = encodeAllLangs([base, derivedWithTbl, derivedNoAlias]);
    const input = {
      bundle,
      publicLangs: [base, derivedWithTbl, derivedNoAlias],
      themes: [],
      detect: { maxBytes: 64, langs: [], bias: [], shebangs: [], prefixes: [], feats: [], entries: [] },
    };

    const goGram = generateGo(input).find(([p]) => p === "lang/grammars_gen.go")![1];
    expect(goGram).toContain("var tablesExtLang = []vm.WordTableSpec{");
    expect(goGram).toContain('s.Aliases = []string{"el"}');
    expect(goGram).toContain("s.Tables = tablesExtLang");
    expect(goGram).toContain("s.Aliases = nil");

    const rustGram = generateRust(input).find(([p]) => p === "rust/src/generated/grammars.rs")![1];
    expect(rustGram).toContain('aliases: &["el"]');
    expect(rustGram).toContain('"class struct"');

    const tsGram = generateTS(input).find(([p]) => p === "js/src/generated/grammars.ts")![1];
    expect(tsGram).toContain('"ext-lang",poolData,baseLangCode,"1 class struct","el"');
    expect(tsGram).toContain('"sub-lang",poolData,baseLangCode,baseLangTables');

    const zigGram = generateZig(input).find(([p]) => p === "zig/src/generated/grammars.zig")![1];
    expect(zigGram).toContain('.aliases = &.{ "el" }');
    expect(zigGram).toContain('.words = "class struct"');
  });
});
