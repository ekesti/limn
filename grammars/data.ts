import {
  CCBit,
  commentBlock,
  commentEol,
  type LangSpec,
  lit,
  numberRule,
  patRule,
  quoted,
  tr,
  type TransSpec,
} from "../compiler/ir.ts";
import { HEX_BYTES, pat, PAT_STRICT_NUM } from "../compiler/pat.ts";
import {
  balanced,
  bareword,
  codeLang,
  hyphenWord,
  prefixed,
  prefixIdent,
  spanToEol,
  tomlKeyWord,
} from "../compiler/wrappers.ts";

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

const tomlNumberRule = patRule(
  { firstBytes: "0123456789+-" },
  pat.token(
    pat.seq(
      pat.opt(pat.bytes("+-")),
      pat.cls(CCBit.Digit),
      pat.span(CCBit.Digit, "._-:TZ+xob" + HEX_BYTES),
    ),
    "num",
  ),
);

const tomlValCommon = [
  commentEol(["#"], { emitTodo: true }),
  quoted('"', { triple: true, emit: "str" }),
  quoted("'", { triple: true, emit: "str" }),
  quoted('"', { emit: "str" }),
  quoted("'", { raw: true, emit: "str" }),
  lit(["."], "punct"),
  tomlNumberRule,
  hyphenWord({ table: 0 }),
] as const;

const jsonNegNum = (trans?: ReturnType<typeof tr.set>) =>
  patRule(
    { firstBytes: "-" },
    pat.choice(
      pat.token(
        pat.seq(pat.lit("-"), pat.span(CCBit.Digit, ".eE+-xX" + HEX_BYTES, 1)),
        "num",
      ),
      pat.token(pat.lit("-"), "oper"),
    ),
    trans ? { trans } : undefined,
  );

const jsonCmnt = [
  commentEol(["//"], { emitTodo: false }),
  commentBlock("/*", "*/", { emitTodo: false }),
] as const;

const jsonValStrings = [
  quoted('"', { escapes: true, emit: "str", colonKey: true }),
  quoted("'", { escapes: true, emit: "str", colonKey: true }),
] as const;

const jsonValTail = [
  numberRule(),
  jsonNegNum(),
  lit(["{"], "punct", tr.push("objKey")),
  lit(["["], "punct", tr.push("arrVal")),
  lit(["}", "]"], "punct", tr.pop("val")),
  lit([":", ","], "punct"),
  hyphenWord({ afterPat: { kind: "prop", guardBytes: ":", node: pat.lit(":") }, table: 0 }),
] as const;

const yamlColonAhead = pat.look(
  pat.seq(pat.lit(":"), pat.choice(pat.atLimit(), pat.bytes(" \t\n,}]"))),
);

const yamlQuoted = (q: string, raw: boolean) => [
  patRule(
    { firstBytes: q },
    pat.seq(
      pat.mark(0),
      pat.lit(q),
      raw
        ? pat.spanNot(q + "\n")
        : pat.repeat(
            pat.choice(
              pat.spanNot(q + "\\\n", 1),
              pat.seq(pat.lit("\\"), pat.notCls("\n")),
            ),
          ),
      pat.lit(q),
      pat.mark(1),
      pat.look(pat.seq(pat.spanBytes(" \t"), yamlColonAhead)),
      pat.emit(0, 1, "prop"),
    ),
  ),
  quoted(q, { emit: "str", raw }),
];

const yamlKeyRule = (notFirst: string, stopExtra: string, trans?: TransSpec) =>
  patRule(
    { notFirstBytes: notFirst },
    pat.seq(
      pat.mark(0),
      pat.repeat(
        pat.seq(
          pat.notLook(
            pat.choice(
              pat.bytes("\n\r" + stopExtra),
              yamlColonAhead,
              pat.seq(pat.bytes(" \t"), pat.lit("#")),
            ),
          ),
          pat.notCls(""),
        ),
        1,
      ),
      pat.mark(1),
      yamlColonAhead,
      pat.emit(0, 1, "prop", { trimRight: true }),
    ),
    trans ? { trans } : undefined,
  );

const yamlValRule = (notFirst: string, stopExtra: string) =>
  patRule(
    { notFirstBytes: notFirst },
    pat.choice(
      pat.seq(
        pat.mark(0),
        PAT_STRICT_NUM,
        pat.mark(1),
        pat.choice(
          pat.seq(pat.spanBytes(" \t", 1), pat.look(pat.lit("#"))),
          pat.seq(pat.spanBytes(" \t"), pat.look(pat.choice(pat.atLimit(), pat.bytes("\n\r" + stopExtra)))),
        ),
        pat.emit(0, 1, "num"),
      ),
      pat.seq(
        pat.mark(0),
        pat.repeat(
          pat.seq(
            pat.notLook(
              pat.choice(
                pat.bytes("\n\r" + stopExtra),
                pat.seq(pat.bytes(" \t"), pat.lit("#")),
              ),
            ),
            pat.notCls(""),
          ),
          1,
        ),
        pat.mark(1),
        pat.emitTable(0, 1, 0, 1, 0, "str", { trimRight: true }),
      ),
    ),
  );

export const DATA_LANGS: readonly LangSpec[] = [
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
  {
    name: "toml",
    group: "data",
    extensions: ["toml"],
    tables: [
      {
        groups: [
          ["const", "true false"],
          ["num", "inf nan"],
        ],
      },
    ],
    modes: [
      {
        name: "key",
        skipSpaces: true,
        newlineTrans: tr.resetIfEmpty("key"),
        rules: [
          commentEol(["#"], { emitTodo: true }),
          spanToEol("[", "section", {
            atLineStart: true,
            stopBytes: "#",
            trimRight: true,
          }),
          quoted('"', { triple: true, emit: "prop" }),
          quoted("'", { triple: true, emit: "prop" }),
          quoted('"', { emit: "prop" }),
          quoted("'", { raw: true, emit: "prop" }),
          lit(["="], "oper", tr.set("val")),
          lit(["["], "punct", tr.push("arr")),
          lit(["{"], "punct", tr.push("inlineKey")),
          lit(["."], "punct"),
          tomlKeyWord({ fallbackKind: "prop" }),
        ],
      },
      {
        name: "val",
        skipSpaces: true,
        newlineTrans: tr.set("key"),
        rules: [
          lit(["="], "oper"),
          lit(["["], "punct", tr.push("arr", "key")),
          lit(["{"], "punct", tr.push("inlineKey", "key")),
          ...tomlValCommon,
        ],
      },
      {
        name: "inlineKey",
        skipSpaces: true,
        rules: [
          commentEol(["#"], { emitTodo: true }),
          quoted('"', { triple: true, emit: "prop" }),
          quoted("'", { triple: true, emit: "prop" }),
          quoted('"', { emit: "prop" }),
          quoted("'", { raw: true, emit: "prop" }),
          lit(["="], "oper", tr.set("inlineVal")),
          lit(["}"], "punct", tr.pop("key")),
          lit(["."], "punct"),
          tomlKeyWord({ fallbackKind: "prop" }),
        ],
      },
      {
        name: "inlineVal",
        skipSpaces: true,
        rules: [
          lit([","], "punct", tr.set("inlineKey")),
          lit(["}"], "punct", tr.pop("key")),
          lit(["["], "punct", tr.push("arr")),
          lit(["{"], "punct", tr.push("inlineKey")),
          ...tomlValCommon,
        ],
      },
      {
        name: "arr",
        skipSpaces: true,
        rules: [
          lit(["]"], "punct", tr.pop("key")),
          lit([","], "punct"),
          lit(["["], "punct", tr.push("arr")),
          lit(["{"], "punct", tr.push("inlineKey")),
          ...tomlValCommon,
        ],
      },
    ],
  },
  {
    name: "ini",
    aliases: ["conf", "cfg", "properties", "dotenv", "env"],
    group: "data",
    extensions: ["ini", "conf", "env"],
    tables: [{ groups: [["const", "true false yes no on off"]] }],
    modes: [
      {
        name: "key",
        skipSpaces: true,
        rules: [
          commentEol(["#", ";"], { atLineStart: true, emitTodo: true }),
          spanToEol("[", "section", { atLineStart: true }),
          patRule(
            { notFirstBytes: " \t\n=:" },
            pat.seq(
              pat.mark(0),
              pat.spanNot("=:\n", 1),
              pat.mark(1),
              pat.look(pat.bytes("=:")),
              pat.emit(0, 1, "prop", { trimRight: true }),
            ),
            { trans: tr.set("val") },
          ),
        ],
      },
      {
        name: "val",
        skipSpaces: true,
        newlineTrans: tr.set("key"),
        rules: [
          lit(["=", ":"], "oper"),
          patRule(
            { firstBytes: '"' },
            pat.token(pat.seq(pat.lit('"'), pat.spanNot("\n")), "str"),
            { trans: tr.set("key") },
          ),
          patRule(
            { firstBytes: "'" },
            pat.token(pat.seq(pat.lit("'"), pat.spanNot("\n")), "str"),
            { trans: tr.set("key") },
          ),
          patRule(
            { notFirstBytes: " \t\n" },
            pat.choice(
              pat.seq(
                pat.mark(0),
                PAT_STRICT_NUM,
                pat.mark(1),
                pat.spanBytes(" \t"),
                pat.atEol(),
                pat.emit(0, 1, "num"),
              ),
              pat.seq(
                pat.mark(0),
                pat.spanNot("\n", 1),
                pat.mark(1),
                pat.emitTable(0, 1, 0, 1, 0, "str", { trimRight: true }),
              ),
            ),
            { trans: tr.set("key") },
          ),
        ],
      },
    ],
  },
  {
    name: "json",
    aliases: ["jsonc", "json5", "jsonl", "ndjson"],
    group: "data",
    extensions: ["json", "jsonc", "json5"],
    tables: [{ groups: [["const", "true false null Infinity NaN"]] }],
    modes: [
      {
        name: "val",
        skipSpaces: true,
        rules: [...jsonCmnt, ...jsonValStrings, ...jsonValTail],
      },
      {
        name: "objKey",
        skipSpaces: true,
        rules: [
          ...jsonCmnt,
          quoted('"', { escapes: true, emit: "prop", trans: tr.set("objVal") }),
          quoted("'", { escapes: true, emit: "prop", trans: tr.set("objVal") }),
          numberRule({ trans: tr.set("objVal") }),
          jsonNegNum(tr.set("objVal")),
          lit([":"], "punct", tr.set("objVal")),
          lit(["{"], "punct", tr.push("objKey", "objVal")),
          lit(["["], "punct", tr.push("arrVal", "objVal")),
          lit(["}", "]"], "punct", tr.pop("val")),
          lit([","], "punct"),
          hyphenWord({
            afterPat: { kind: "prop", guardBytes: ":", node: pat.lit(":") },
            table: 0,
            fallbackKind: "prop",
            trans: tr.set("objVal"),
          }),
        ],
      },
      {
        name: "objVal",
        skipSpaces: true,
        rules: [
          ...jsonCmnt,
          ...jsonValStrings,
          numberRule(),
          jsonNegNum(),
          lit([","], "punct", tr.set("objKey")),
          lit(["{"], "punct", tr.push("objKey")),
          lit(["["], "punct", tr.push("arrVal")),
          lit(["}", "]"], "punct", tr.pop("val")),
          lit([":"], "punct"),
          hyphenWord({
            afterPat: { kind: "prop", guardBytes: ":", node: pat.lit(":") },
            table: 0,
          }),
        ],
      },
      {
        name: "arrVal",
        skipSpaces: true,
        rules: [...jsonCmnt, ...jsonValStrings, ...jsonValTail],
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
  {
    name: "yaml",
    aliases: ["yml"],
    group: "data",
    extensions: ["yaml", "yml"],
    tables: [
      {
        groups: [
          [
            "const",
            "true false yes no on off null ~ True False Null TRUE FALSE NULL",
          ],
        ],
      },
    ],
    modes: [
      {
        name: "lineStart",
        skipSpaces: true,
        newlineTrans: tr.set("lineStart"),
        defaultTrans: tr.setReconsume("val"),
        rules: [
          commentEol(["#"], { emitTodo: true }),
          lit(["---", "..."], "section", tr.set("val"), {
            atLineStart: true,
            requireSpaceAfter: true,
          }),
          lit(["-"], "oper", tr.set("afterDash"), { requireSpaceAfter: true }),
          yamlKeyRule(" \t\n\r\"'[{", "", tr.set("val")),
        ],
      },
      {
        name: "afterDash",
        skipSpaces: true,
        newlineTrans: tr.set("lineStart"),
        defaultTrans: tr.setReconsume("val"),
        rules: [
          commentEol(["#"], { emitTodo: true }),
          yamlKeyRule(" \t\n\r\"'[{", "", tr.set("val")),
        ],
      },
      {
        name: "val",
        skipSpaces: true,
        newlineTrans: tr.reset("lineStart"),
        rules: [
          commentEol(["#"], { boundaryBytes: " \t\n:", emitTodo: true }),
          ...yamlQuoted('"', false),
          ...yamlQuoted("'", true),
          prefixed("&", 0, 0, { stopBytes: " \t\n\r,]}", emit: "var" }),
          prefixed("*", 0, 0, { stopBytes: " \t\n\r,]}", emit: "var" }),
          prefixed("!", 0, 0, {
            stopBytes: " \t\n\r",
            requireNonEmptyBody: true,
            emit: "type",
          }),
          lit(["[", "{"], "punct", tr.push("flow")),
          lit(["]", "}", ",", ":"], "punct"),
          lit(["|", ">"], "oper", undefined, { boundaryBytes: " \t\n:" }),
          yamlValRule(" \t\n\r", ""),
        ],
      },
      {
        name: "flow",
        skipSpaces: true,
        newlineTrans: tr.reset("lineStart"),
        rules: [
          commentEol(["#"], { boundaryBytes: " \t\n:[,{", emitTodo: true }),
          ...yamlQuoted('"', false),
          ...yamlQuoted("'", true),
          prefixed("&", 0, 0, { stopBytes: " \t\n\r,]}", emit: "var" }),
          prefixed("*", 0, 0, { stopBytes: " \t\n\r,]}", emit: "var" }),
          prefixed("!", 0, 0, {
            stopBytes: " \t\n\r,]}",
            requireNonEmptyBody: true,
            emit: "type",
          }),
          lit(["[", "{"], "punct", tr.push("flow")),
          lit(["]", "}"], "punct", tr.pop("val")),
          lit([",", ":"], "punct"),
          yamlKeyRule(" \t\n\r,]}", ",]}"),
          yamlValRule(" \t\n\r,]}", ",]}"),
        ],
      },
    ],
  },
];
