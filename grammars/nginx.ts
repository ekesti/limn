import {
  balanced,
  bareword,
  commentEol,
  type LangSpec,
  lit,
  prefixIdent,
  quoted,
  tr,
} from "../tools/compiler/dsl/index.ts";

const nginxShared = [
  commentEol(["#"], { emitTodo: true }),
  lit([";", "{", "}"], "punct", tr.set("dir")),
  lit(["(", ")"], "punct", tr.set("arg")),
  quoted('"', { escapes: true, emit: "str", trans: tr.set("arg") }),
  quoted("'", { escapes: true, emit: "str", trans: tr.set("arg") }),
  balanced("${", "}", "var", { trans: tr.set("arg") }),
  prefixIdent("$", { emit: "var", trans: tr.set("arg") }),
  lit(["~*", "^~", "~", "="], "oper", tr.set("arg")),
] as const;

const nginxLang: LangSpec = {
  name: "nginx",
  aliases: ["nginxconf"],
  group: "data",
  extensions: ["nginx"],
  tables: [
    {
      groups: [
        [
          "kwd",
          "access_log add_header alias auth_basic autoindex client_max_body_size default_type deny error_log error_page events expires fastcgi_pass fastcgi_param gzip gzip_types http if include index keepalive_timeout limit_req limit_req_zone listen location log_format map pid proxy_buffering proxy_cache proxy_http_version proxy_pass proxy_read_timeout proxy_redirect proxy_set_header return rewrite root sendfile server server_name set ssl_certificate ssl_certificate_key ssl_ciphers ssl_protocols tcp_nodelay tcp_nopush try_files types upstream user worker_connections worker_processes",
        ],
      ],
    },
    { groups: [["const", "on off permanent redirect last break"]] },
  ],
  modes: [
    {
      name: "dir",
      skipSpaces: true,
      rules: [
        ...nginxShared,
        bareword(" \t\r\n;{}()\"'$#", { table: 0, trans: tr.set("arg") }),
      ],
    },
    {
      name: "arg",
      skipSpaces: true,
      rules: [
        ...nginxShared,
        bareword(" \t\r\n;{}()\"'$#", { table: 1, strictNum: true }),
      ],
    },
  ],
};

export default nginxLang;
