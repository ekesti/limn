import {
  cs,
  defineLang,
  esc,
  ident,
  identRule,
  lineComment,
  lit,
  number,
  p,
  rule,
  string,
  words,
} from "../dsl/index.ts";

const lfEsc = esc.backslash();

// Hyphenated identifiers (`auth-svc`, `tokyo-night`) without consuming arrows (`a->b`, `a--b`).
const lfIdent = p.seq(
  p.char(cs.identStart),
  p.repeat(
    p.choice(
      p.span(cs.identCont, { min: 1 }),
      p.seq("-", p.look(p.char(cs.identCont))),
    ),
  ),
);
const lfWordEnd = p.notLook(
  p.choice(p.char(cs.identCont), p.seq("-", p.char(cs.identCont))),
);

const rootTable = words({
  kwd: "row col grid group auto manual lanes lane stack sequence dim note mark phase alt else loop opt",
  type: "box plate store bus chip circle start end diamond cards label bar region record packet",
  prop: "accent wrap visible port_labels",
  const: "true false",
});

const enumTable = words({
  const:
    "true false black red green yellow blue magenta cyan white accent cosmofi catppuccin tokyo-night nord gruvbox rose-pine dracula solarized draft sketch technical minimal plan iso none hatch dots grid solid dashed line signal ortho smooth end start both lr tb rl bt center stretch initial terminal n ne e se s sw w nw",
});

const markKindTable = words({
  const: "orbit target cross axis",
});

const directiveTable = words({
  kwd: "variant theme accent projection port_labels style layer step",
});

const boolTable = words({
  const: "true false",
});

const flagTable = words({
  prop: "accent wrap visible port_labels",
  const: "true false",
});

export default defineLang(
  {
    name: "lineform",
    aliases: ["lf"],
    group: "docs",
    extensions: ["lf", "lineform"],
  },
  (g) => {
    const root = g.mode("root");
    const directive = g.mode("directive");
    const declName = g.mode("declName");
    const markKind = g.mode("markKind");
    const wireEnd = g.mode("wireEnd");
    const afterDot = g.mode("afterDot");
    const valTail = g.mode("valTail");
    const attrVal = g.mode("attrVal");
    const listVal = g.mode("listVal");
    const portObj = g.mode("portObj");
    const fieldHead = g.mode("fieldHead");
    const fieldBody = g.mode("fieldBody");

    const portRef = rule(p.seq(p.lit("#").emit("punct"), lfIdent.emit("prop")));
    const portRefOffset = rule(
      p.seq(
        p.lit("#").emit("punct"),
        lfIdent.emit("prop"),
        p.opt(
          p.seq(
            p.lit(":").emit("punct"),
            p.seq(p.span(cs.digit, { min: 1 }), p.opt(p.seq(".", p.span(cs.digit, { min: 1 })))).emit(
              "num",
            ),
          ),
        ),
      ),
    );
    const strDbl = string('"', { escape: lfEsc });
    const strSgl = string("'", { escape: lfEsc });

    afterDot.onDefault(g.popReconsume()).rules(rule(lfIdent.emit("prop"), { trans: g.pop() }));

    valTail
      .onDefault(g.popReconsume())
      .rules(lit(".", "punct", { trans: g.push(afterDot) }), portRefOffset);

    attrVal
      .skipSpaces()
      .onNewline(g.pop())
      .onDefault(g.popReconsume())
      .rules(
        string('"', { escape: lfEsc, trans: g.pop() }),
        string("'", { escape: lfEsc, trans: g.pop() }),
        lit(["-", "+"], "oper"),
        number({ trans: g.pop() }),
        lit("[", "punct", { trans: g.to(listVal) }),
        lit("{", "punct", { trans: g.to(portObj) }),
        rule(lfIdent.classify(enumTable, "var"), { trans: g.to(valTail) }),
      );

    listVal
      .skipSpaces()
      .onNewline(g.stay())
      .rules(
        lineComment("//"),
        lit("]", "punct", { trans: g.pop() }),
        lit("[", "punct", { trans: g.push(listVal) }),
        lit("{", "punct", { trans: g.push(portObj) }),
        strDbl,
        strSgl,
        lit(["-", "+"], "oper"),
        number(),
        portRef,
        lit(".", "punct", { trans: g.push(afterDot) }),
        lit([",", ":"], "punct"),
        rule(lfIdent.classify(boolTable, "var")),
      );

    portObj
      .skipSpaces()
      .onNewline(g.stay())
      .rules(
        lineComment("//"),
        lit("}", "punct", { trans: g.pop() }),
        lit("=", "oper", { trans: g.push(attrVal) }),
        lit([",", ";"], "punct"),
        rule(lfIdent.emit("prop")),
      );

    declName
      .skipSpaces()
      .onNewline(g.pop())
      .onDefault(g.popReconsume())
      .rules(
        string('"', { escape: lfEsc, trans: g.pop() }),
        string("'", { escape: lfEsc, trans: g.pop() }),
        rule(lfIdent.emit("var"), { trans: g.pop() }),
      );

    directive
      .onDefault(g.popReconsume())
      .rules(
        identRule({ table: directiveTable, fallback: "kwd" })
          .onWords(["variant", "theme", "accent", "projection", "port_labels"], g.to(attrVal))
          .onWords(["style", "layer", "step"], g.to(declName))
          .trans(g.pop())
          .toRule(),
      );

    markKind
      .skipSpaces()
      .onNewline(g.pop())
      .onDefault(g.popReconsume())
      .rules(ident({ table: markKindTable, requireTableHit: true, trans: g.pop() }));

    wireEnd
      .skipSpaces()
      .onNewline(g.pop())
      .onDefault(g.popReconsume())
      .rules(
        lit("[", "punct", { trans: g.to(listVal) }),
        rule(lfIdent.emit("var"), { trans: g.pop() }),
      );

    fieldHead
      .skipSpaces()
      .onNewline(g.pop())
      .rules(
        lineComment("//"),
        lit(";", "punct", { trans: g.pop() }),
        lit("{", "punct", { trans: g.to(fieldBody) }),
        strDbl,
        strSgl,
        lit("=", "oper", { trans: g.push(attrVal) }),
        lit(",", "punct"),
        rule(p.seq(lfIdent.emit("prop"), p.look(p.seq(p.span(cs.ws), "=")))),
        rule(lfIdent.classify(flagTable, "var")),
      );

    fieldBody
      .skipSpaces()
      .onNewline(g.stay())
      .rules(
        lineComment("//"),
        lit("}", "punct", { trans: g.pop() }),
        lit("=", "oper", { trans: g.push(attrVal) }),
        lit([":", ",", ";", "[", "]"], "punct"),
        strDbl,
        strSgl,
        number(),
        rule(lfIdent.classify(boolTable, "prop")),
      );

    root
      .skipSpaces()
      .onNewline(g.stay())
      .rules(
        lineComment("//"),
        lit("@", "kwd", { nextIn: cs.identStart, trans: g.push(directive) }),
        strDbl,
        strSgl,
        number(),
        lit(["<-->", "-->", "<--", "<->", "->", "<-", "--"], "oper", { trans: g.push(wireEnd) }),
        lit("..", "oper"),
        lit("=", "oper", { trans: g.push(attrVal) }),
        lit(["-", "+"], "oper"),
        portRef,
        lit(".", "punct", { trans: g.push(afterDot) }),
        lit("[", "punct", { trans: g.push(listVal) }),
        lit(["{", "}", "]", ",", ";", ":"], "punct"),
        rule(p.seq(lfIdent.emit("prop"), p.look(p.seq(p.span(cs.ws), "=")))),
        rule(
          p.seq(
            lfIdent.emit("var"),
            p.look(p.choice(":", ".", "#", p.seq(p.span(cs.ws), p.choice(":", "->", "<-", "--")))),
          ),
        ),
        rule(p.seq(p.lit("mark").emit("kwd"), lfWordEnd), { trans: g.push(markKind) }),
        rule(p.seq(p.choice("record", "packet").emit("type"), lfWordEnd), {
          trans: g.push(fieldHead),
        }),
        rule(lfIdent.classify(rootTable, "var")),
      );
  },
);
