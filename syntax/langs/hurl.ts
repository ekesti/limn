import {
  cs,
  defineLang,
  esc,
  ident,
  lineComment,
  lit,
  number,
  p,
  rule,
  string,
  words,
} from "../dsl/index.ts";

const hurlMethods = words({
  kwd: "GET POST PUT PATCH DELETE HEAD OPTIONS CONNECT TRACE",
});

const hurlKvSec = words({
  section:
    "Query QueryStringParams Form FormParams Multipart MultipartFormData Cookies Options BasicAuth",
});

const hurlQueryPreds = words({
  kwd: "status header cookie body jsonpath xpath regex sha256 md5 bytes duration variable certificate redirects ip equals startsWith endsWith contains includes matches exists isBoolean isCollection isDate isEmpty isFloat isInteger isIpv4 isIpv6 isIsoDate isList isNumber isObject isString not count urlDecode urlEncode toInt toFloat toString split replace nth base64",
  const: "true false null",
});

const hurlConsts = words({
  const: "true false null",
});

const hurlTemplate = rule(
  p.seq(
    p.lit("{{").emit("kwd"),
    p.span(cs.not("}\n"), { min: 1 }).emit("var"),
    p.lit("}}").emit("kwd"),
  ),
);

const HURL_HEADER_CHAR = cs.alnum.union("!#$%&'*+-.^_`|~");

const hurlUnit = p.choice(p.seq("m", "s"), p.char(cs.of("smh")));

const hurlFence = p.fenced({
  fence: p.span(cs.of("`"), { min: 3, max: 3 }),
  info: (lang) =>
    p.seq(
      p.span(cs.ws),
      lang(p.span(cs.not(cs.allWs, ","))),
      p.span(cs.not("\n")),
    ),
  infoKind: "type",
  maxLead: 0,
  fenceKind: "kwd",
  trailingNewline: true,
});

export default defineLang(
  {
    name: "hurl",
    group: "shell",
    extensions: ["hurl"],
  },
  (g) => {
    const root = g.mode("root");
    const reqUrl = g.mode("reqUrl");
    const headerVal = g.mode("headerVal");
    const kvSection = g.mode("kvSection");
    const kvVal = g.mode("kvVal");
    const captures = g.mode("captures");
    const captureExpr = g.mode("captureExpr");
    const asserts = g.mode("asserts");

    const hurlStr = g.interpString("hurlStr", {
      close: '"',
      escape: esc.backslash("uBrace"),
      extraRules: [hurlTemplate],
    });

    const sectionHeader = (
      table: ReturnType<typeof words>,
      target: typeof kvSection,
    ) =>
      rule(
        p.seq(
          p.lit("[").emit("punct"),
          p.ident(cs.upper, cs.alpha).classify(table, "plain", {
            requireHit: true,
          }),
          p.lit("]").emit("punct"),
          p.span(cs.ws),
          p.look(p.choice(p.atEol(), "#")),
        ),
        { atLineStart: true, trans: g.to(target) },
      );

    const litSectionHeader = (name: string, target: typeof kvSection) =>
      rule(
        p.seq(
          p.lit("[").emit("punct"),
          p.lit(name).emit("section"),
          p.lit("]").emit("punct"),
          p.span(cs.ws),
          p.look(p.choice(p.atEol(), "#")),
        ),
        { atLineStart: true, trans: g.to(target) },
      );

    const sectionSwitchRules = [
      rule(hurlFence, { atLineStart: true, trans: g.to(root) }),
      litSectionHeader("Asserts", asserts),
      litSectionHeader("Captures", captures),
      sectionHeader(hurlKvSec, kvSection),
      // HTTP response line: `HTTP 200`, `HTTP/1.1 200`, `HTTP/2 *`
      rule(
        p.seq(
          p
            .seq("HTTP", p.opt(p.seq("/", p.span(cs.digit.union("."), { min: 1 }))))
            .emit("kwd"),
          p.span(cs.ws, { min: 1 }),
          p.choice(
            p.span(cs.digit, { min: 1 }).emit("num"),
            p.lit("*").emit("oper"),
          ),
        ),
        { atLineStart: true, trans: g.to(root) },
      ),
      // HTTP request line: `GET https://example.com`
      rule(
        p.seq(
          p.ident(cs.upper, cs.upper).classify(hurlMethods, "plain", {
            requireHit: true,
          }),
          p.span(cs.ws, { min: 1 }),
        ),
        { atLineStart: true, trans: g.to(reqUrl) },
      ),
    ] as const;

    const queryExprRules = [
      lineComment("#", { prevIn: cs.allWs }),
      hurlTemplate,
      lit('"', "str", { trans: g.push(hurlStr) }),
      string("`", { escape: esc.none }),
      rule(p.span(cs.of("=!><"), { min: 1 }).emit("oper")),
      number({ suffix: hurlUnit }),
      ident({ table: hurlQueryPreds, fallback: "var" }),
      lit([":", ",", "(", ")", "[", "]"], "punct"),
    ] as const;

    root.skipSpaces().rules(
      lineComment("#", { atLineStart: true }),
      lineComment("#", { prevIn: cs.ws }),
      ...sectionSwitchRules,
      rule(
        p.seq(
          p.span(HURL_HEADER_CHAR, { min: 1 }).emit("prop"),
          p.lit(":").emit("punct"),
          p.span(cs.ws),
        ),
        { atLineStart: true, trans: g.to(headerVal) },
      ),
      hurlTemplate,
      lit('"', "str", { trans: g.push(hurlStr) }),
      number(),
      ident({ table: hurlConsts, requireTableHit: true }),
      lit(["{", "}", "[", "]", ",", ":"], "punct"),
    );

    reqUrl
      .defaultKind("str")
      .onNewline(g.to(root))
      .rules(hurlTemplate, lineComment("#", { prevIn: cs.ws }));

    headerVal
      .defaultKind("str")
      .onNewline(g.to(root))
      .rules(hurlTemplate, lineComment("#", { prevIn: cs.ws }));

    kvSection.skipSpaces().rules(
      lineComment("#", { atLineStart: true }),
      ...sectionSwitchRules,
      rule(
        p.seq(
          p.span(HURL_HEADER_CHAR, { min: 1 }).emit("prop"),
          p.lit(":").emit("punct"),
        ),
        { atLineStart: true, trans: g.to(kvVal) },
      ),
    );

    kvVal
      .skipSpaces()
      .onNewline(g.to(kvSection))
      .rules(
        lineComment("#", { prevIn: cs.ws }),
        hurlTemplate,
        lit('"', "str", { trans: g.push(hurlStr) }),
        rule(
          p
            .seq(
              p.span(cs.digit, { min: 1 }),
              p.opt(p.seq(".", p.span(cs.digit, { min: 1 }))),
              p.opt(hurlUnit),
              p.look(p.choice(p.atEol(), p.char(cs.ws))),
            )
            .emit("num"),
        ),
        rule(
          p.seq(
            p.span(cs.alpha, { min: 1 }).classify(hurlConsts, "str", {
              requireHit: true,
            }),
            p.look(p.choice(p.atEol(), p.char(cs.ws))),
          ),
        ),
        rule(
          p.seq(
            p.notLook(p.char(cs.ws)),
            p.span(cs.not(cs.nl, "#{"), { min: 1 }).emit("str"),
          ),
        ),
      );

    captures.skipSpaces().rules(
      lineComment("#", { atLineStart: true }),
      ...sectionSwitchRules,
      rule(
        p.seq(
          p.ident(cs.identStart, cs.hyphenIdent).emit("prop"),
          p.lit(":").emit("punct"),
        ),
        { atLineStart: true, trans: g.to(captureExpr) },
      ),
    );

    captureExpr
      .skipSpaces()
      .onNewline(g.to(captures))
      .rules(...queryExprRules);

    asserts
      .skipSpaces()
      .rules(
        lineComment("#", { atLineStart: true }),
        ...sectionSwitchRules,
        ...queryExprRules,
      );
  },
);
