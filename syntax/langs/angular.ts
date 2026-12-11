import { jsExprSkip } from "../dsl/families/js-patterns.ts";
import {
  blockComment,
  cs,
  esc,
  identRule,
  lineComment,
  lit,
  markupLang,
  type ModeRef,
  mustacheRule,
  number,
  p,
  rule,
  string,
  type SyntaxRule,
  words,
  type WordTable,
} from "../dsl/index.ts";

const JS_START = cs.identStart.union("$");
const JS_CONT = cs.identCont.union("$");
const TS_ESC = esc.backslash("hex2", "u4", "uBrace", "oct3");

const ANGULAR_CTRL_WORDS = words({
  kwd: "as of track let in instanceof typeof new void delete await",
  const: "true false null undefined NaN Infinity",
});

const ANGULAR_DEFER_WORDS = words({
  kwd: "on when prefetch hydrate never after minimum in instanceof typeof new void delete await",
  const: "true false null undefined NaN Infinity",
});

const DURATION_SUFFIX = p.seq(p.choice("ms", "s"), p.notLook(p.char(JS_CONT)));

export default markupLang({
  name: "angular",
  aliases: ["angular-html", "ng-html", "ng"],
  embedTags: true,
  defaultScriptLang: "ts",
  directives: ["*", "#", "@"],
  extend: (g, ctx) => {
    const block = g.mode("ngBlock");
    const ctrlHead = g.mode("ngCtrlHead");
    const deferHead = g.mode("ngDeferHead");
    const ctrlParen = g.mode("ngCtrlParen");
    const deferParen = g.mode("ngDeferParen");
    const afterDot = g.afterDot({ start: JS_START, cont: JS_CONT });

    const makeParenRules = (
      self: ModeRef,
      table: WordTable,
      extra: readonly SyntaxRule[] = [],
    ): SyntaxRule[] => [
      lit(")", "punct", { trans: g.pop() }),
      lit("(", "punct", { trans: g.push(self) }),
      lineComment("//"),
      blockComment("/*", "*/"),
      string('"', { escape: TS_ESC }),
      string("'", { escape: TS_ESC }),
      string("`", { escape: TS_ESC, multiline: true }),
      number({ suffix: DURATION_SUFFIX }),
      lit("?.", "oper", { trans: g.push(afterDot) }),
      lit(".", "punct", { trans: g.push(afterDot) }),
      lit(
        ["===", "!==", "==", "!=", "<=", ">=", "&&", "||", "??", "=>", "**", "<<", ">>>", ">>"],
        "oper",
      ),
      lit(["+", "-", "*", "/", "%", "!", "<", ">", "=", "|", "&", "^", "~", "?"], "oper"),
      lit(["[", "]", "{", "}", ":", ";", ","], "punct"),
      ...extra,
      identRule({
        start: JS_START,
        cont: JS_CONT,
        table,
        fallback: "var",
      })
        .callParen()
        .toRule(),
    ];

    ctrlParen.skipSpaces().rules(...makeParenRules(ctrlParen, ANGULAR_CTRL_WORDS));

    deferParen.skipSpaces().rules(
      ...makeParenRules(deferParen, ANGULAR_DEFER_WORDS, [
        // Defer trigger keyword pairs: `on viewport`, `on idle`, `on timer(500ms)`, etc.
        rule(
          p.seq(
            p.lit("on").emit("kwd"),
            p.span(cs.allWs, { min: 1 }),
            p.choice("immediate", "interaction", "viewport", "hover", "idle", "timer").emit("kwd"),
            p.notLook(p.char(JS_CONT)),
          ),
        ),
      ]),
    );

    ctrlHead
      .skipSpaces()
      .onDefault(g.popReconsume())
      .rules(
        lit("if", "kwd", { nextIn: cs.allWs.union("(") }),
        lit("(", "punct", { trans: g.push(ctrlParen) }),
        lit("{", "punct", { trans: g.to(block) }),
      );

    deferHead
      .skipSpaces()
      .onDefault(g.popReconsume())
      .rules(
        lit("(", "punct", { trans: g.push(deferParen) }),
        lit("{", "punct", { trans: g.to(block) }),
      );

    const letRule = rule(
      p.seq(
        p.lit("@let").emit("kwd"),
        p.look(
          p.limit(
            96,
            p.seq(
              p.span(cs.allWs, { min: 1 }),
              p.char(JS_START),
              p.span(JS_CONT),
              p.span(cs.allWs),
              "=",
            ),
          ),
        ),
        p
          .repeat(
            p.choice(
              p.seq(
                '"',
                p.repeat(
                  p.choice(p.span(cs.not('"\\\n'), { min: 1 }), p.seq("\\", p.char(cs.not("\n")))),
                ),
                p.opt('"'),
              ),
              p.seq(
                "'",
                p.repeat(
                  p.choice(p.span(cs.not("'\\\n"), { min: 1 }), p.seq("\\", p.char(cs.not("\n")))),
                ),
                p.opt("'"),
              ),
              p.seq(
                "`",
                p.repeat(p.choice(p.span(cs.not("`\\"), { min: 1 }), p.seq("\\", p.anyUtf8()))),
                p.opt("`"),
              ),
              p.seq("(", p.balanced("(", ")", { skip: jsExprSkip })),
              p.seq("[", p.balanced("[", "]", { skip: jsExprSkip })),
              p.seq("{", p.balanced("{", "}", { skip: jsExprSkip })),
              p.span(cs.not(";<\"'`([{"), { min: 1 }),
              p.seq(p.notLook(p.choice("</", "<!--")), p.lit("<")),
            ),
          )
          .embedLookup("ts"),
        p.opt(p.lit(";").emit("punct")),
      ),
      { prevNot: cs.identCont },
    );

    const templateRules: SyntaxRule[] = [
      mustacheRule("ts"),
      rule(
        p.seq(
          p.choice("@if", "@for", "@switch", "@case").emit("kwd"),
          p.look(p.limit(64, p.seq(p.span(cs.allWs), "("))),
        ),
        { prevNot: cs.identCont, trans: g.push(ctrlHead) },
      ),
      rule(
        p.seq(
          p.lit("@else").emit("kwd"),
          p.look(
            p.limit(
              64,
              p.seq(
                p.span(cs.allWs),
                p.choice("{", p.seq("if", p.notLook(p.char(JS_CONT)))),
              ),
            ),
          ),
        ),
        { prevNot: cs.identCont, trans: g.push(ctrlHead) },
      ),
      rule(
        p.seq(
          p.choice("@empty", "@default", "@error").emit("kwd"),
          p.look(p.limit(64, p.seq(p.span(cs.allWs), "{"))),
        ),
        { prevNot: cs.identCont, trans: g.push(ctrlHead) },
      ),
      rule(
        p.seq(
          p.choice("@defer", "@placeholder", "@loading").emit("kwd"),
          p.look(p.limit(64, p.seq(p.span(cs.allWs), p.char(cs.of("({"))))),
        ),
        { prevNot: cs.identCont, trans: g.push(deferHead) },
      ),
      letRule,
    ];

    block.rules(lit("}", "punct", { trans: g.pop() }), ...templateRules, ...ctx.rootRules);

    // Bound attribute mustache at the enclosing quote/newline so unclosed `{{` recovers cleanly.
    const attrMustache = (quote: '"' | "'") =>
      rule(
        p.seq(
          p.lit("{{").emit("punct"),
          p
            .repeat(
              p.choice(
                p.span(cs.not(`}\n${quote}`), { min: 1 }),
                p.seq(p.notLook("}}"), p.lit("}")),
              ),
            )
            .embedLookup("ts"),
          p.opt(p.lit("}}").emit("punct")),
        ),
      );
    const attrDbl = g.mode("ngAttrDbl");
    const attrSgl = g.mode("ngAttrSgl");
    attrDbl.defaultKind("str").rules(lit('"', "str", { trans: g.pop() }), attrMustache('"'));
    attrSgl.defaultKind("str").rules(lit("'", "str", { trans: g.pop() }), attrMustache("'"));

    const bindingRules: SyntaxRule[] = [
      // Two-way binding: `[(ngModel)]="name"`
      rule(
        p.seq(
          p.lit("[(").emit("punct"),
          p.span(cs.not(")]=>/{< \t\r\n"), { min: 1 }).emit("prop"),
          p.lit(")]").emit("punct"),
        ),
        { trans: g.push(ctx.attrEq) },
      ),
      // Property / class / style / attr / animation binding: `[title]="user.name"`
      rule(
        p.seq(
          p.lit("[").emit("punct"),
          p.span(cs.not("]=>/{< \t\r\n"), { min: 1 }).emit("prop"),
          p.lit("]").emit("punct"),
        ),
        { trans: g.push(ctx.attrEq) },
      ),
      // Event binding: `(click)="save($event)"`
      rule(
        p.seq(
          p.lit("(").emit("punct"),
          p.span(cs.not(")=>/{< \t\r\n"), { min: 1 }).emit("prop"),
          p.lit(")").emit("punct"),
        ),
        { trans: g.push(ctx.attrEq) },
      ),
    ];

    return {
      root: templateRules,
      attrs: bindingRules,
      attrStrings: [
        lit('"', "str", { trans: g.to(attrDbl) }),
        lit("'", "str", { trans: g.to(attrSgl) }),
      ],
    };
  },
});
