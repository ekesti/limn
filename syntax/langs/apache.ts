import {
  barewordRule,
  cs,
  defineLang,
  esc,
  lineComment,
  lit,
  p,
  rule,
  STRICT_NUM,
  string,
  words,
} from "../dsl/index.ts";

const apacheDirs = words({
  foldCase: true,
  kwd: [
    "AccessFileName",
    "Action",
    "AddAlt",
    "AddCharset",
    "AddDefaultCharset",
    "AddDescription",
    "AddEncoding",
    "AddHandler",
    "AddIcon",
    "AddLanguage",
    "AddOutputFilter",
    "AddOutputFilterByType",
    "AddType",
    "Alias",
    "AliasMatch",
    "Allow",
    "AllowEncodedSlashes",
    "AllowOverride",
    "AllowOverrideList",
    "AuthBasicProvider",
    "AuthGroupFile",
    "AuthName",
    "AuthType",
    "AuthUserFile",
    "BalancerMember",
    "BrowserMatch",
    "BrowserMatchNoCase",
    "CacheDefaultExpire",
    "CacheDisable",
    "CacheEnable",
    "CacheQuickHandler",
    "CacheRoot",
    "CGIDScriptTimeout",
    "ContentDigest",
    "CustomLog",
    "DefaultType",
    "Define",
    "DeflateCompressionLevel",
    "Deny",
    "DirectoryIndex",
    "DirectorySlash",
    "DocumentRoot",
    "EnableMMAP",
    "EnableSendfile",
    "ErrorDocument",
    "ErrorLog",
    "ErrorLogFormat",
    "ExpiresActive",
    "ExpiresByType",
    "ExpiresDefault",
    "ExtendedStatus",
    "FallbackResource",
    "FileETag",
    "FilterChain",
    "FilterDeclare",
    "FilterProvider",
    "ForceType",
    "Group",
    "H2Direct",
    "H2Push",
    "Header",
    "HeaderName",
    "HostnameLookups",
    "Include",
    "IncludeOptional",
    "IndexIgnore",
    "IndexOptions",
    "KeepAlive",
    "KeepAliveTimeout",
    "LimitRequestBody",
    "LimitRequestFieldSize",
    "LimitRequestFields",
    "LimitRequestLine",
    "Listen",
    "ListenBacklog",
    "LoadFile",
    "LoadModule",
    "LogFormat",
    "LogLevel",
    "MaxConnectionsPerChild",
    "MaxKeepAliveRequests",
    "MaxRequestWorkers",
    "MaxSpareServers",
    "MaxSpareThreads",
    "MinSpareServers",
    "MinSpareThreads",
    "Mutex",
    "Options",
    "Order",
    "PassEnv",
    "PidFile",
    "Protocols",
    "ProxyErrorOverride",
    "ProxyPass",
    "ProxyPassMatch",
    "ProxyPassReverse",
    "ProxyPreserveHost",
    "ProxyRequests",
    "ProxySet",
    "ProxyTimeout",
    "ReadmeName",
    "Redirect",
    "RedirectMatch",
    "RedirectPermanent",
    "RedirectTemp",
    "RemoteIPHeader",
    "RemoteIPTrustedProxy",
    "RequestHeader",
    "Require",
    "RewriteBase",
    "RewriteCond",
    "RewriteEngine",
    "RewriteMap",
    "RewriteOptions",
    "RewriteRule",
    "Satisfy",
    "ScriptAlias",
    "ScriptAliasMatch",
    "SendBufferSize",
    "ServerAdmin",
    "ServerAlias",
    "ServerName",
    "ServerRoot",
    "ServerSignature",
    "ServerTokens",
    "SetEnv",
    "SetEnvIf",
    "SetEnvIfNoCase",
    "SetHandler",
    "SetInputFilter",
    "SetOutputFilter",
    "SSLCACertificateFile",
    "SSLCertificateChainFile",
    "SSLCertificateFile",
    "SSLCertificateKeyFile",
    "SSLCipherSuite",
    "SSLEngine",
    "SSLHonorCipherOrder",
    "SSLOpenSSLConfCmd",
    "SSLProtocol",
    "SSLProxyEngine",
    "SSLProxyVerify",
    "SSLSessionTickets",
    "SSLStaplingCache",
    "SSLUseStapling",
    "StartServers",
    "ThreadsPerChild",
    "TimeOut",
    "TraceEnable",
    "TransferLog",
    "TypesConfig",
    "UnDefine",
    "UnsetEnv",
    "Use",
    "UseCanonicalName",
    "User",
    "VirtualDocumentRoot",
  ],
});

const apacheConsts = words({
  foldCase: true,
  const: "on off none all granted denied true false",
});

const APACHE_STOP = cs.allWs.union("\"'<>[]$%");
const APACHE_TAG_STOP = cs.allWs.union("\"'<>:*!$%=");
const APACHE_VAR_PREFIX = cs.of("$%");
const APACHE_BRACE_BODY = cs.not("}\r\n");

export default defineLang(
  {
    name: "apache",
    aliases: ["htaccess", "apacheconf", "httpd"],
    group: "data",
    filenames: [".htaccess", "httpd.conf", "apache2.conf"],
    extensions: ["htaccess"],
  },
  (g) => {
    const dir = g.mode("dir");
    const arg = g.mode("arg");
    const tagArg = g.mode("tagArg");
    const flags = g.mode("flags");

    const apacheVars = [
      rule(p.seq("%{", p.span(APACHE_BRACE_BODY, { min: 1 }), "}").emit("var")),
      rule(p.seq("${", p.span(APACHE_BRACE_BODY, { min: 1 }), "}").emit("var")),
      rule(
        p.seq(p.char(APACHE_VAR_PREFIX), p.char(cs.digit), p.notLook(p.char(cs.digit))).emit("var"),
      ),
    ] as const;

    const dblStr = g.interpString("dblStr", {
      close: '"',
      multiline: false,
      escape: esc.backslash(),
      popFallback: arg,
      extraRules: apacheVars,
    });

    const tagNamePat = p.seq(p.char(cs.alpha), p.span(cs.identCont));
    const lineCont = lit(["\\\r\n", "\\\n"], "esc");

    dir
      .skipSpaces()
      .onNewline(g.to(dir))
      .rules(
        lineComment("#", { atLineStart: true }),
        rule(
          p.seq(
            p.lit("</").emit("punct"),
            p.span(cs.ws),
            tagNamePat.emit("section"),
            p.span(cs.ws),
            p.opt(p.lit(">").emit("punct")),
          ),
          { atLineStart: true },
        ),
        rule(
          p.seq(p.lit("<").emit("punct"), tagNamePat.emit("section")),
          { atLineStart: true, trans: g.to(tagArg) },
        ),
        barewordRule(APACHE_STOP, { table: apacheDirs, trans: g.to(arg) }),
      );

    const apacheVarFallback = rule(
      p.seq(p.char(APACHE_VAR_PREFIX), p.span(APACHE_STOP.invert())),
    );

    tagArg
      .skipSpaces()
      .onNewline(g.to(dir))
      .rules(
        lineCont,
        lit(["==", "!=", "<=", ">=", "&&", "||", "=~", "!~", "!", "~", "=", "*"], "oper"),
        lit(">", "punct", { trans: g.to(dir) }),
        lit('"', "str", { trans: g.push(dblStr, { returnTo: tagArg }) }),
        string("'", { escape: esc.backslash() }),
        ...apacheVars,
        apacheVarFallback,
        lit(":", "punct"),
        barewordRule(APACHE_TAG_STOP, { table: apacheConsts, strictNum: true }),
      );

    arg
      .skipSpaces()
      .onNewline(g.to(dir))
      .rules(
        lineCont,
        lit('"', "str", { trans: g.push(dblStr, { returnTo: arg }) }),
        string("'", { escape: esc.backslash() }),
        ...apacheVars,
        apacheVarFallback,
        lit("[", "punct", { prevIn: cs.ws, trans: g.to(flags) }),
        lit(["!=", "==", "<=", ">="], "oper", { prevIn: cs.ws }),
        lit(["+", "-"], "oper", { prevIn: cs.ws, nextIn: cs.alpha }),
        barewordRule(APACHE_STOP, { table: apacheConsts, strictNum: true }),
      );

    flags
      .skipSpaces()
      .onNewline(g.to(dir))
      .rules(
        lit("]", "punct", { trans: g.to(arg) }),
        lit(",", "punct"),
        lit(["=", ":"], "oper"),
        rule(
          p.seq(STRICT_NUM, p.look(p.choice(p.atLimit(), p.char(cs.allWs.union(",]:="))))).emit("num"),
        ),
        rule(
          p.seq(p.char(cs.alpha), p.span(cs.hyphenIdent)).emit("prop"),
          { prevIn: cs.ws.union("[,") },
        ),
        rule(p.span(cs.not(cs.allWs, ",]="), { min: 1 }).emit("str")),
      );
  },
);
