import {
  esc,
  balancedRule,
  barewordRule,
  cs,
  defineLang,
  lineComment,
  lit,
  sigil,
  words,
} from "../dsl/index.ts";

const nginxDirs = words({
  kwd: "access_log add_header alias auth_basic autoindex client_max_body_size default_type deny error_log error_page events expires fastcgi_pass fastcgi_param gzip gzip_types http if include index keepalive_timeout limit_req limit_req_zone listen location log_format map pid proxy_buffering proxy_cache proxy_http_version proxy_pass proxy_read_timeout proxy_redirect proxy_set_header return rewrite root sendfile server server_name set ssl_certificate ssl_certificate_key ssl_ciphers ssl_protocols tcp_nodelay tcp_nopush try_files types upstream user worker_connections worker_processes",
});
const nginxConsts = words({ const: "on off permanent redirect last break" });
const NGINX_STOP = cs.allWs.union(";{}()\"'$");

export default defineLang(
  {
    name: "nginx",
    aliases: ["nginxconf"],
    group: "data",
    extensions: ["nginx"],
  },
  (g) => {
    const dir = g.mode("dir");
    const arg = g.mode("arg");
    const nginxVars = [
      balancedRule("${", "}", "var"),
      sigil("$", { start: cs.identCont, cont: cs.identCont, emit: "var" }),
    ] as const;
    const dblStr = g.interpString("dblStr", {
      close: '"',
      multiline: true,
      escape: esc.backslash(),
      popFallback: arg,
      extraRules: nginxVars,
    });
    const sglStr = g.interpString("sglStr", {
      close: "'",
      multiline: true,
      escape: esc.backslash(),
      popFallback: arg,
      extraRules: nginxVars,
    });

    const shared = [
      lineComment("#", { prevIn: cs.allWs.union(";{}") }),
      lit([";", "{", "}"], "punct", { trans: g.to(dir) }),
      lit(["(", ")"], "punct", { trans: g.to(arg) }),
      lit('"', "str", { trans: g.push(dblStr, { returnTo: arg }) }),
      lit("'", "str", { trans: g.push(sglStr, { returnTo: arg }) }),
      balancedRule("${", "}", "var", { trans: g.to(arg) }),
      sigil("$", { start: cs.identCont, cont: cs.identCont, emit: "var", trans: g.to(arg) }),
      lit(["~*", "^~", "~", "="], "oper", { trans: g.to(arg) }),
    ] as const;

    dir
      .skipSpaces()
      .rules(...shared, barewordRule(NGINX_STOP, { table: nginxDirs, trans: g.to(arg) }));

    arg
      .skipSpaces()
      .rules(...shared, barewordRule(NGINX_STOP, { table: nginxConsts, strictNum: true }));
  },
);
