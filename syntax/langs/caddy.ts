import {
  cs,
  defineLang,
  esc,
  heredoc,
  lineComment,
  lit,
  p,
  rule,
  sigilIdent,
  STRICT_NUM,
  string,
  words,
} from "../dsl/index.ts";

const caddyDirs = words({
  kwd:
    "abort acme_ca acme_server admin auto_https basic_auth basicauth bind browse debug default_bind default_sni dial_timeout email encode error expression fallback_sni file file_server flush_interval format forward_auth grace_period handle handle_errors handle_path header header_down header_regexp header_up health_interval health_port health_status health_timeout health_uri host http_port https_port import invoke lb_policy lb_retries lb_try_duration local_certs log map max_header_size method ocsp_stapling on_demand order output path path_regexp persist_config php_fastcgi pki protocol push query rate_limit redir remote_ip renew_interval request_body request_header respond reverse_proxy rewrite roll_keep roll_size root route servers skip_install_trust storage templates timeouts tls tracing transport trusted_proxies try_files uri vars",
});

const caddyConsts = words({
  const: "on off true false permanent temporary internal",
});

const CADDY_STOP = cs.allWs.union('{}"`,');
const CADDY_ARG_CHAR = cs.not(cs.allWs, '{}"`');

const caddyPlaceholders = [
  rule(p.seq("{", "$", p.span(cs.not("}\n"), { min: 1 }), "}").emit("var")),
  rule(p.seq("{", p.char(cs.identStart.union(".")), p.span(cs.not(cs.allWs, "{}")), "}").emit("var")),
] as const;

const caddyNumUnit = p.choice(
  p.seq(p.char(cs.of("KMGT")), "i", "B"),
  p.seq(p.char(cs.of("KMGTk")), "B"),
  p.seq(p.char(cs.of("num")), "s"),
  p.char(cs.of("smhdBKMGTk")),
);

const caddyNumberRule = rule(
  p
    .seq(
      STRICT_NUM,
      p.opt(caddyNumUnit),
      p.look(p.choice(p.atLimit(), p.char(CADDY_STOP))),
    )
    .emit("num"),
);

export default defineLang(
  {
    name: "caddy",
    aliases: ["caddyfile"],
    group: "data",
    filenames: ["caddyfile"],
    extensions: ["caddy", "caddyfile"],
  },
  (g) => {
    const top = g.mode("top");
    const dir = g.mode("dir");
    const arg = g.mode("arg");
    const topArg = g.mode("topArg");

    const dblStr = g.interpString("dblStr", {
      close: '"',
      multiline: true,
      escape: esc.backslash(),
      extraRules: caddyPlaceholders,
    });

    const caddyHeredoc = heredoc()
      .noSpace()
      .delim((cap) => cap(p.span(cs.identCont, { min: 1, max: 32 })))
      .restOfLine(p.span(cs.not("\n")).embedMode(arg))
      .strip("ws")
      .allowTrail()
      .open("<<");

    const sharedArgRules = [
      lineComment("#", { prevIn: cs.allWs }),
      lit('"', "str", { trans: g.push(dblStr) }),
      string("`", { multiline: true, escape: esc.none }),
      sigilIdent("@", { cont: cs.hyphenIdent, emit: "var" }),
      lit("*", "oper", { prevIn: cs.ws, nextIn: cs.allWs }),
      caddyNumberRule,
      rule(p.span(CADDY_ARG_CHAR, { min: 1 }).classify(caddyConsts, "plain")),
    ] as const;

    top.skipSpaces().rules(
      lineComment("#", { prevIn: cs.allWs }),
      ...caddyPlaceholders,
      lit("{", "punct", { trans: g.push(dir) }),
      lit("}", "punct"),
      lit(",", "punct"),
      // Snippet header `(name)`
      rule(
        p.seq(
          p.lit("(").emit("punct"),
          p.span(cs.not(cs.allWs, "()"), { min: 1 }).emit("section"),
          p.lit(")").emit("punct"),
        ),
        { atLineStart: true },
      ),
      // Top-level directive (e.g. `import snippets/*.caddy`), guarded against hostnames like `log.example.com`
      rule(
        p.seq(
          p.ident(cs.identStart, cs.hyphenIdent).classify(caddyDirs, "plain", { requireHit: true }),
          p.look(p.choice(p.atLimit(), p.char(cs.allWs))),
        ),
        { trans: g.to(topArg) },
      ),
      // Site address (`https://example.com:8443`, `:80`, `*.example.com`, `log.example.com`)
      rule(p.span(cs.not(CADDY_STOP), { min: 1 }).emit("section")),
    );

    dir.skipSpaces().rules(
      lineComment("#", { prevIn: cs.allWs }),
      ...caddyPlaceholders,
      lit("{", "punct", { trans: g.push(dir) }),
      lit("}", "punct", { trans: g.pop(top) }),
      sigilIdent("@", { cont: cs.hyphenIdent, emit: "var" }),
      rule(
        p.seq(
          p.ident(cs.identStart, cs.hyphenIdent).classify(caddyDirs, "plain", { requireHit: true }),
          p.look(p.choice(p.atLimit(), p.char(cs.allWs))),
        ),
        { trans: g.to(arg) },
      ),
      rule(p.span(CADDY_ARG_CHAR, { min: 1 }).emit("prop"), { trans: g.to(arg) }),
    );

    arg
      .skipSpaces()
      .onNewline(g.to(dir))
      .rules(
        caddyHeredoc.toRule(),
        ...caddyPlaceholders,
        lit("{", "punct", { trans: g.push(dir, { returnTo: dir }) }),
        lit("}", "punct", { trans: g.pop(top) }),
        ...sharedArgRules,
      );

    topArg
      .skipSpaces()
      .onNewline(g.to(top))
      .rules(
        caddyHeredoc.toRule(),
        ...caddyPlaceholders,
        lit("{", "punct", { trans: g.push(dir, { returnTo: top }) }),
        ...sharedArgRules,
      );
  },
);
