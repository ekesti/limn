import {
  balanced,
  bareword,
  codeLang,
  commentEol,
  type LangSpec,
  lit,
  prefixIdent,
  quoted,
  tr,
} from "../../tools/compiler/dsl/index.ts";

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

const cmakeShared = [
  commentEol(["#"], { emitTodo: true }),
  quoted('"', { multiline: true, escapes: true, emit: "str" }),
  lit(["("], "punct", tr.push("arg")),
  lit([")"], "punct", tr.pop("cmd")),
  lit(["{", "}", "[", "]", ";"], "punct"),
  balanced("$ENV{", "}", "var"),
  balanced("$CACHE{", "}", "var"),
  balanced("${", "}", "var"),
  prefixIdent("$", { emit: "var" }),
] as const;

export const SCHEMA_LANGS: readonly LangSpec[] = [
  {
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
  },
  {
    name: "cmake",
    group: "data",
    filenames: ["cmakelists.txt"],
    extensions: ["cmake"],
    tables: [
      {
        foldCase: true,
        groups: [
          [
            "kwd",
            "add_compile_definitions add_compile_options add_custom_command add_custom_target add_definitions add_dependencies add_executable add_library add_link_options add_subdirectory add_test block break cmake_minimum_required cmake_policy configure_file continue else elseif endblock endforeach endfunction endif endmacro endwhile execute_process fetchcontent_declare fetchcontent_makeavailable file find_library find_package find_path find_program foreach function get_property if include include_directories install list macro mark_as_advanced math message option project return set set_property set_target_properties string target_compile_definitions target_compile_features target_compile_options target_include_directories target_link_directories target_link_libraries target_link_options target_sources unset while",
          ],
        ],
      },
      {
        groups: [
          [
            "const",
            "ON OFF TRUE FALSE YES NO NOTFOUND PUBLIC PRIVATE INTERFACE STATIC SHARED MODULE OBJECT IMPORTED REQUIRED QUIET CONFIG",
          ],
        ],
      },
    ],
    modes: [
      {
        name: "cmd",
        skipSpaces: true,
        rules: [
          ...cmakeShared,
          bareword(" \t\r\n(){}[];#\"$", { table: 0, callParenSpaces: true }),
        ],
      },
      {
        name: "arg",
        skipSpaces: true,
        rules: [
          ...cmakeShared,
          bareword(" \t\r\n(){}[];#\"$", { table: 1, strictNum: true }),
        ],
      },
    ],
  },
  codeLang({
    name: "graphql",
    aliases: ["gql"],
    group: "data",
    extensions: ["graphql", "gql"],
    keywords:
      "directive enum extend fragment implements input interface mutation on query repeatable schema subscription type union",
    types: "Boolean Float ID Int String",
    constants: "true false null",
    typeAfterKeywords: "type interface input enum union implements",
    lineComments: ["#"],
    quotes: '"',
    tripleQuotes: true,
    stringEscapes: true,
    prefixIdent: { prefixes: "$@" },
  }),
  codeLang({
    name: "proto",
    aliases: ["protobuf"],
    group: "data",
    extensions: ["proto"],
    keywords:
      "edition enum export extend extensions import map message oneof option optional package public repeated required reserved returns rpc service stream syntax to weak",
    types:
      "bool bytes double fixed32 fixed64 float int32 int64 sfixed32 sfixed64 sint32 sint64 string uint32 uint64",
    constants: "true false",
    typeAfterKeywords: "message enum service extend oneof",
    lineComments: ["//"],
    blockComment: ["/*", "*/"],
    quotes: "\"'",
    stringEscapes: true,
  }),
  codeLang({
    name: "hcl",
    aliases: ["terraform", "tf"],
    group: "data",
    extensions: ["hcl", "tf"],
    keywords:
      "check data dynamic else for if in import locals module moved output provider removed resource terraform variable",
    types: "any bool list map number object set string tuple",
    constants: "true false null",
    lineComments: ["#", "//"],
    blockComment: ["/*", "*/"],
    quotes: '"',
    stringEscapes: true,
    interpolation: { kind: "dollarBrace", quotes: '"' },
    identContExtra: "-",
  }),
  codeLang({
    name: "prisma",
    group: "data",
    extensions: ["prisma"],
    keywords: "datasource enum generator model type view",
    types:
      "BigInt Boolean Bytes DateTime Decimal Float Int Json String Unsupported",
    constants: "true false null",
    typeAfterKeywords: "model enum type view datasource generator",
    lineComments: ["//"],
    blockComment: ["/*", "*/"],
    quotes: '"',
    stringEscapes: true,
    prefixIdent: { prefixes: "@" },
  }),
];
