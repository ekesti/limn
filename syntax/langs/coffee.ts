import {
  blockComment,
  CODE_OPER,
  cs,
  defineLang,
  esc,
  identRule,
  lineComment,
  lit,
  type ModeBuilder,
  type ModeRef,
  nextRune,
  number,
  p,
  regexLiteral,
  rule,
  sigil,
  type SyntaxRule,
  type Trans,
  words,
} from "../dsl/index.ts";

const COFFEE_KEYWORDS =
  "and async await by catch class continue debugger delete do else export extends finally for from if import in instanceof is isnt loop new no not of off on or own return static super switch then this throw try unless until when while yes yield";
const COFFEE_CONSTS = "true false null undefined NaN Infinity";
const COFFEE_EXPR_KWDS =
  "and by catch do else extends for if in instanceof is isnt new not of or own return switch then throw try unless until when while yield await";

const coffeeTable = words({ kwd: COFFEE_KEYWORDS, const: COFFEE_CONSTS });
const coffeeEsc = esc.backslash("hex2", "u4", "uBrace");
const coffeeExprKwdList = COFFEE_EXPR_KWDS.split(" ");
const coffeeStart = cs.identStart.union("$");
const coffeeCont = cs.identCont.union("$");

export default defineLang(
  {
    name: "coffee",
    aliases: ["coffeescript"],
    group: "js",
    extensions: ["coffee", "cson", "cake"],
  },
  (g) => {
    const root = g.mode("root");
    const rootVal = g.mode("rootVal");
    const interpExpr = g.mode("interpExpr");
    const interpExprVal = g.mode("interpExprVal");
    const interpNested = g.mode("interpNested");
    const interpNestedVal = g.mode("interpNestedVal");
    const afterDot = g.afterDot({ start: coffeeStart, cont: coffeeCont });
    const typeExpect = g.expectIdent("coffeeTypeExpect", {
      start: coffeeStart,
      cont: coffeeCont,
      table: coffeeTable,
      fallback: "type",
    });

    const tripleDblStr = g.interpString("coffeeTripleDblStr", {
      close: '"""',
      multiline: true,
      exprOpener: "#{",
      exprMode: interpExpr,
      escape: coffeeEsc,
    });
    const dblStr = g.interpString("coffeeDblStr", {
      close: '"',
      multiline: true,
      exprOpener: "#{",
      exprMode: interpExpr,
      escape: coffeeEsc,
    });
    const tripleSglStr = g.interpString("coffeeTripleSglStr", {
      close: "'''",
      multiline: true,
      escape: coffeeEsc,
    });
    const sglStr = g.interpString("coffeeSglStr", {
      close: "'",
      multiline: true,
      escape: coffeeEsc,
    });

    const heregex = g
      .mode("coffeeHeregex")
      .defaultKind("str")
      .onNewline(g.stay())
      .rules(
        rule(
          p.seq(p.lit("///").emit("punct"), p.span(cs.of("gimsuy")).emit("kwd")),
          { trans: g.pop() },
        ),
        lit("#{", "kwd", { trans: g.push(interpExpr) }),
        lineComment("#"),
        nextRune("\\", "esc"),
      );

    const buildRules = (
      allowRegex: boolean,
      toExpr: Trans | undefined,
      toVal: Trans | undefined,
      valRetMode: ModeRef,
    ): SyntaxRule[] => {
      const modeIdent = identRule({
        start: coffeeStart,
        cont: coffeeCont,
        table: coffeeTable,
        callParen: true,
        checks: [
          {
            when: "beforeTable",
            match: p.seq(":", p.notLook(":")),
            emit: "prop",
            noSpace: true,
          },
        ],
        fallback: "var",
        trans: toVal,
      })
        .onWords(["class", "extends", "new", "instanceof"], g.push(typeExpect, { returnTo: valRetMode }))
        .onWords(coffeeExprKwdList, toExpr ?? g.stay())
        .toRule();

      return [
        // Block comment `### ... ###` BEFORE `#` line comment
        blockComment("###", "###"),
        lineComment("#"),
        // Triple-quoted strings BEFORE single-quoted strings
        lit('"""', "str", { trans: g.push(tripleDblStr, { returnTo: valRetMode }) }),
        lit('"', "str", { trans: g.push(dblStr, { returnTo: valRetMode }) }),
        lit("'''", "str", { trans: g.push(tripleSglStr, { returnTo: valRetMode }) }),
        lit("'", "str", { trans: g.push(sglStr, { returnTo: valRetMode }) }),
        // Heregex `/// ... ///` BEFORE inline regex `/.../`
        lit("///", "punct", { trans: g.push(heregex, { returnTo: valRetMode }) }),
        ...(allowRegex ? [regexLiteral("gimsuy", { trans: toVal })] : []),
        // Dot-leading numbers BEFORE `.`
        number({ dotLeading: true, trans: toVal }),
        // `@prop` shorthand for `this.prop` and bare `@` for `this`
        sigil("@", { start: coffeeStart, cont: coffeeCont, emit: "prop", trans: toVal }),
        lit("@", "kwd", { trans: toVal }),
        // Arrows and CoffeeScript-specific operators
        lit(["->", "=>", "::", "?."], "oper", { trans: toExpr }),
        lit(["...", ".."], "oper", { trans: toExpr }),
        lit(".", "punct", { trans: g.push(afterDot, { returnTo: valRetMode }) }),
        modeIdent,
        number({ trans: toVal }),
        lit(["(", "[", "{", ",", ";", ":"], "punct", { trans: toExpr }),
        lit([")", "]", "}"], "punct", { trans: toVal }),
        lit(CODE_OPER, "oper", { trans: toExpr }),
      ];
    };

    const wirePair = (base: ModeBuilder, val: ModeBuilder, lead: readonly SyntaxRule[] = []) => {
      base.skipSpaces().rules(...lead, ...buildRules(true, undefined, g.to(val), val));
      val
        .skipSpaces()
        .onNewline(g.to(base))
        .rules(...lead, ...buildRules(false, g.to(base), undefined, val));
    };

    wirePair(root, rootVal);

    const wireInterp = (base: ModeBuilder, val: ModeBuilder, closeKind: "kwd" | "punct") =>
      wirePair(base, val, [
        lit("{", "punct", { trans: g.push(interpNested, { returnTo: val }) }),
        lit("}", closeKind, { trans: g.pop() }),
      ]);
    wireInterp(interpExpr, interpExprVal, "kwd");
    wireInterp(interpNested, interpNestedVal, "punct");
  },
);
