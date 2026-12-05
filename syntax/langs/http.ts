import { cs, defineLang, lineComment, lit, p, rule } from "../dsl/index.ts";

const httpTemplateVar = rule(
  p.seq("{{", p.span(cs.not("}\n"), { min: 1 }), "}}").emit("var"),
);

const httpBodyPat = p.seq(
  p.notLook(p.choice("\n", "\r\n", "###")),
  p.choice(
    p.seq(
      p.look(p.seq(p.span(cs.allWs), p.char(cs.of("{[")))),
      p.until("\n###", { body: { embedLookup: "json" } }),
    ),
    p.seq(
      p.look(p.seq(p.span(cs.allWs), p.choice(p.litFold("<!doctype"), p.litFold("<html")))),
      p.until("\n###", { body: { embedLookup: "html" } }),
    ),
    p.seq(
      p.look(p.seq(p.span(cs.allWs), "<")),
      p.until("\n###", { body: { embedLookup: "xml" } }),
    ),
    p.until("\n###", {}),
  ),
);

export default defineLang(
  {
    name: "http",
    group: "shell",
    extensions: ["http"],
  },
  (g) => {
    const firstLine = g.mode("firstLine");
    const reqTarget = g.mode("reqTarget");
    const varVal = g.mode("varVal");
    const headers = g.mode("headers");
    const headerVal = g.mode("headerVal");
    const headerCmnt = g.mode("headerCmnt");
    const httpBody = g.mode("httpBody");

    const HTTP_HEADER_NAME = cs.alnum.union("!#$%&'*+-.^_`|~");

    firstLine.rules(
      lit(["\r", " ", "\t"], "plain"),
      lineComment(["###", "#", "//"], { atLineStart: true }),
      // REST Client / JetBrains HTTP file variables: `@host = https://example.com`
      rule(
        p.seq(
          p.seq("@", p.char(cs.identStart), p.span(cs.hyphenIdent)).emit("var"),
          p.span(cs.ws),
          p.lit("=").emit("oper"),
          p.span(cs.ws),
        ),
        { atLineStart: true, trans: g.to(varVal) },
      ),
      // HTTP response status line: `HTTP/1.1 200 OK`, `HTTP/2 200`
      rule(
        p.seq(
          p.seq("HTTP/", p.span(cs.digit.union("."), { min: 1 })).emit("kwd"),
          " ",
          p.span(cs.not(cs.nl, " "), { min: 1 }).emit("str"),
          p.opt(p.seq(" ", p.span(cs.not(cs.nl), { min: 1 }).emit("const"))),
          p.span(cs.not("\n")),
          p.opt("\n"),
        ),
        { atLineStart: true, trans: g.to(headers) },
      ),
      // Omitted GET request line: `https://example.com/a`
      rule(
        p.choice("https://", "http://").emit("str"),
        { atLineStart: true, trans: g.to(reqTarget) },
      ),
      // HTTP request line: `GET https://example.com/a`, `POST {{host}}/login HTTP/1.1`
      rule(
        p.seq(p.span(cs.upper.union("-_"), { min: 1 }).emit("kwd"), " "),
        { atLineStart: true, trans: g.to(reqTarget) },
      ),
    );

    varVal.defaultKind("str").onNewline(g.to(firstLine)).rules(
      lit("\r", "plain"),
      httpTemplateVar,
    );

    reqTarget.defaultKind("str").onNewline(g.to(headers)).rules(
      lit("\r", "plain"),
      httpTemplateVar,
      rule(
        p.seq(
          " ",
          p.seq("HTTP/", p.span(cs.not(cs.nl), { min: 1 })).emit("const"),
        ),
      ),
    );

    headers.onNewline(g.to(httpBody)).rules(
      lit("\r", "plain"),
      lineComment("###", { atLineStart: true, trans: g.to(firstLine) }),
      lineComment(["#", "//"], { atLineStart: true, trans: g.to(headerCmnt) }),
      rule(
        p.seq(
          p.span(HTTP_HEADER_NAME, { min: 1 }).emit("prop"),
          p.lit(":").emit("oper"),
          p.span(cs.ws),
        ),
        { atLineStart: true, trans: g.to(headerVal) },
      ),
      rule(p.seq(p.span(cs.not("\n"), { min: 1 }), p.opt("\n")), {
        atLineStart: true,
      }),
    );

    headerCmnt.onNewline(g.to(headers)).rules(lit("\r", "plain"));

    headerVal.defaultKind("str").onNewline(g.to(headers)).rules(
      lit("\r", "plain"),
      httpTemplateVar,
    );

    httpBody.rules(
      lit("\r", "plain"),
      lineComment("###", { atLineStart: true, trans: g.to(firstLine) }),
      rule(httpBodyPat),
    );
  },
);
