import type { LangMeta } from "./langs.ts";
import type { TokenKey as ThemeTokenKey } from "./themes.ts";

export type TokenKey = "plain" | ThemeTokenKey;

export type TransSpec =
  | { readonly op: "stay" }
  | { readonly op: "set"; readonly mode: string }
  | { readonly op: "push"; readonly mode: string; readonly retMode?: string }
  | { readonly op: "pop"; readonly mode?: string }
  | { readonly op: "reset"; readonly mode: string }
  | { readonly op: "resetIfEmpty"; readonly mode: string }
  | { readonly op: "popReconsume" };

export const tr = {
  stay: (): TransSpec => ({ op: "stay" }),
  set: (mode: string): TransSpec => ({ op: "set", mode }),
  push: (mode: string, retMode?: string): TransSpec => ({
    op: "push",
    mode,
    retMode,
  }),
  pop: (mode?: string): TransSpec => ({ op: "pop", mode }),
  reset: (mode: string): TransSpec => ({ op: "reset", mode }),
  resetIfEmpty: (mode: string): TransSpec => ({ op: "resetIfEmpty", mode }),
  popReconsume: (): TransSpec => ({ op: "popReconsume" }),
} as const;

export interface WordTransSpec {
  readonly word: string;
  readonly trans: TransSpec;
}

export type BodyClass =
  | "ident"
  | "hyphenIdent"
  | "cssDotIdent"
  | "asciiAlpha"
  | "asciiAlnum"
  | "psVar"
  | "psVarIdent"
  | "dotIdent"
  | "nonSpace"
  | "nextRune"
  | "batPercent";

export type WordClass =
  | "ident"
  | "hyphenIdent"
  | "cssIdent"
  | "bareword"
  | "tomlKey"
  | "toEol";

export type PrevNot = "none" | "identCont" | "hyphenIdentCont";

export type NumStyle =
  | "standard"
  | "simpleFloat"
  | "tomlNum"
  | "tomlSignedNum"
  | "jsonNum"
  | "cssNum"
  | "asmDollarNum";

export type WordFallback =
  | "none"
  | "emit"
  | "strictNumber"
  | "strictNumberOrString";

export type ModalRuleDef =
  | {
      readonly kind: "lit";
      readonly lits: readonly string[];
      readonly emit?: TokenKey;
      readonly trans?: TransSpec;
      readonly atLineStart?: boolean;
      readonly caseInsensitive?: boolean;
      readonly prevBoundary?: boolean;
      readonly boundaryBytes?: string;
      readonly prevNot?: PrevNot;
    }
  | {
      readonly kind: "commentEol";
      readonly lits: readonly string[];
      readonly emitTodo?: boolean;
      readonly trans?: TransSpec;
      readonly atLineStart?: boolean;
      readonly lineStartOrSpace?: boolean;
      readonly requireSpaceOrEOF?: boolean;
      readonly caseInsensitive?: boolean;
    }
  | {
      readonly kind: "commentBlock";
      readonly open: string;
      readonly close: string;
      readonly emitTodo?: boolean;
      readonly nested?: boolean;
      readonly trans?: TransSpec;
    }
  | {
      readonly kind: "quoted";
      readonly quote: string;
      readonly emit?: TokenKey;
      readonly trans?: TransSpec;
      readonly multiline?: boolean;
      readonly raw?: boolean;
      readonly escapes?: boolean;
      readonly emitEscapes?: boolean;
      readonly doubledQuote?: boolean;
      readonly triple?: boolean;
      readonly toEol?: boolean;
      readonly reqNonEmptyUnclose?: boolean;
      readonly lookaheadColonProp?: boolean;
    }
  | {
      readonly kind: "balanced";
      readonly open: string;
      readonly close: string;
      readonly emit?: TokenKey;
      readonly handleQuotes?: boolean;
      readonly trans?: TransSpec;
    }
  | {
      readonly kind: "prefixed";
      readonly prefix: string;
      readonly bodyClass: BodyClass;
      readonly closeByte?: string;
      readonly emit?: TokenKey;
      readonly trans?: TransSpec;
      readonly atLineStart?: boolean;
      readonly prevBoundary?: boolean;
      readonly boundaryBytes?: string;
      readonly hexColorCheck?: boolean;
      readonly table?: number;
      readonly wordTrans?: readonly WordTransSpec[];
      readonly suffixColonConsume?: boolean;
      readonly suffixColonKind?: TokenKey;
      readonly suffixColonTrans?: TransSpec;
    }
  | {
      readonly kind: "word";
      readonly wordClass: WordClass;
      readonly stopBytes?: string;
      readonly delimBytes?: string;
      readonly prevNot?: PrevNot;
      readonly atLineStart?: boolean;
      readonly requireDelim?: boolean;
      readonly requireTableHit?: boolean;
      readonly trimRight?: boolean;
      readonly lookaheadColonKind?: TokenKey;
      readonly suffixColonConsume?: boolean;
      readonly suffixColonKind?: TokenKey;
      readonly suffixColonTrans?: TransSpec;
      readonly callParenNoSpace?: boolean;
      readonly callParenSpaces?: boolean;
      readonly table?: number;
      readonly wordTrans?: readonly WordTransSpec[];
      readonly fallback?: WordFallback;
      readonly fallbackKind?: TokenKey;
      readonly trans?: TransSpec;
    }
  | {
      readonly kind: "number";
      readonly style?: NumStyle;
      readonly prevNot?: PrevNot;
      readonly units?: readonly string[];
      readonly trans?: TransSpec;
    }
  | {
      readonly kind: "spanToEol";
      readonly open: string;
      readonly emit: TokenKey;
      readonly atLineStart?: boolean;
      readonly repeatPrefix?: boolean;
      readonly requireSpaceAfter?: boolean;
      readonly stopBytes?: string;
      readonly trimRight?: boolean;
      readonly trans?: TransSpec;
    };

export interface WordTableDef {
  readonly foldCase?: boolean;
  readonly groups: ReadonlyArray<readonly [kind: TokenKey, words: string]>;
}

export interface ModalModeDef {
  readonly name: string;
  readonly defaultKind?: TokenKey;
  readonly skipSpaces?: boolean;
  readonly newlineTrans?: TransSpec;
  readonly defaultTrans?: TransSpec;
  readonly rules: readonly ModalRuleDef[];
}

export interface ModalLangSpec extends LangMeta {
  readonly aliases?: readonly string[];
  readonly tables: readonly WordTableDef[];
  readonly modes: readonly ModalModeDef[];
}

const lit = (
  lits: readonly string[],
  emit?: TokenKey,
  trans?: TransSpec,
  extra?: Partial<Extract<ModalRuleDef, { kind: "lit" }>>,
): ModalRuleDef => ({ kind: "lit", lits, emit, trans, ...extra });

const commentEol = (
  lits: readonly string[],
  extra?: Partial<Extract<ModalRuleDef, { kind: "commentEol" }>>,
): ModalRuleDef => ({ kind: "commentEol", lits, ...extra });

const commentBlock = (
  open: string,
  close: string,
  extra?: Partial<Extract<ModalRuleDef, { kind: "commentBlock" }>>,
): ModalRuleDef => ({ kind: "commentBlock", open, close, ...extra });

const quoted = (
  quote: string,
  extra?: Partial<Extract<ModalRuleDef, { kind: "quoted" }>>,
): ModalRuleDef => ({ kind: "quoted", quote, ...extra });

const balanced = (
  open: string,
  close: string,
  emit: TokenKey,
  extra?: Partial<Extract<ModalRuleDef, { kind: "balanced" }>>,
): ModalRuleDef => ({ kind: "balanced", open, close, emit, ...extra });

const prefixed = (
  prefix: string,
  bodyClass: BodyClass,
  extra?: Partial<Extract<ModalRuleDef, { kind: "prefixed" }>>,
): ModalRuleDef => ({ kind: "prefixed", prefix, bodyClass, ...extra });

const word = (
  wordClass: WordClass,
  extra?: Partial<Extract<ModalRuleDef, { kind: "word" }>>,
): ModalRuleDef => ({ kind: "word", wordClass, ...extra });

const numberRule = (
  style: NumStyle = "standard",
  extra?: Partial<Extract<ModalRuleDef, { kind: "number" }>>,
): ModalRuleDef => ({ kind: "number", style, ...extra });

const spanToEol = (
  open: string,
  emit: TokenKey,
  extra?: Partial<Extract<ModalRuleDef, { kind: "spanToEol" }>>,
): ModalRuleDef => ({ kind: "spanToEol", open, emit, ...extra });

const nginxShared = [
  commentEol(["#"], { emitTodo: true }),
  lit([";", "{", "}"], "punct", tr.set("dir")),
  lit(["(", ")"], "punct", tr.set("arg")),
  quoted('"', { escapes: true, emitEscapes: true, emit: "str", trans: tr.set("arg") }),
  quoted("'", { escapes: true, emitEscapes: true, emit: "str", trans: tr.set("arg") }),
  balanced("${", "}", "var", { trans: tr.set("arg") }),
  prefixed("$", "ident", { emit: "var", trans: tr.set("arg") }),
  lit(["~*", "^~", "~", "="], "oper", tr.set("arg")),
] as const;

const cmakeShared = [
  commentEol(["#"], { emitTodo: true }),
  quoted('"', {
    multiline: true,
    escapes: true,
    emitEscapes: true,
    emit: "str",
  }),
  lit(["("], "punct", tr.push("arg")),
  lit([")"], "punct", tr.pop("cmd")),
  lit(["{", "}", "[", "]", ";"], "punct"),
  balanced("$ENV{", "}", "var"),
  balanced("$CACHE{", "}", "var"),
  balanced("${", "}", "var"),
  prefixed("$", "ident", { emit: "var" }),
] as const;

const asmInstrs =
  "mov movq movl movw movb movzx movsx movabs lea leaq push pushq pop popq add addq addl sub subq subl mul imul div idiv inc dec neg and or xor not shl shr sar sal rol ror cmp cmpq cmpl test jmp je jne jz jnz jg jge jl jle ja jae jb jbe call callq ret retq nop syscall sysenter int hlt ldr str stp ldp adrp adr b bl br blr cbz cbnz beq bne bgt blt svc addi ld sd lw sw jal jalr ecall section segment global extern bits db dw dd dq dt resb resw resd resq equ times";

const asmRegs =
  "rax rbx rcx rdx rsi rdi rbp rsp r8 r9 r10 r11 r12 r13 r14 r15 rip eax ebx ecx edx esi edi ebp esp eip ax bx cx dx si di bp sp al bl cl dl ah bh ch dh xmm0 xmm1 xmm2 xmm3 xmm4 xmm5 xmm6 xmm7 x0 x1 x2 x3 x4 x5 x6 x7 x8 x9 x10 x11 x12 x13 x14 x15 x16 x17 x18 x19 x20 x21 x22 x23 x24 x25 x26 x27 x28 x29 x30 w0 w1 w2 w3 w4 w5 w6 w7 lr pc fp zero ra gp tp t0 t1 t2 t3 t4 t5 t6 s0 s1 s2 s3 s4 s5 s6 s7 a0 a1 a2 a3 a4 a5 a6 a7";

const asmShared = [
  commentEol([";", "//"], { emitTodo: true }),
  commentBlock("/*", "*/", { emitTodo: true }),
  commentEol(["#"], { lineStartOrSpace: true, emitTodo: true }),
  lit(["#"], "oper"),
  quoted('"', { escapes: true, emitEscapes: true, emit: "str", trans: tr.set("operand") }),
  quoted("'", { escapes: true, emitEscapes: true, emit: "str", trans: tr.set("operand") }),
  prefixed("%", "asciiAlnum", { emit: "var", trans: tr.set("operand") }),
  prefixed(".", "dotIdent", {
    emit: "kwd",
    suffixColonConsume: true,
    suffixColonKind: "section",
    suffixColonTrans: tr.set("instr"),
    trans: tr.set("operand"),
  }),
  lit(["."], "punct", tr.set("operand")),
  numberRule("standard"),
  numberRule("asmDollarNum"),
  lit(["$"], "oper"),
  lit(["(", ")", "[", "]", ",", ":"], "punct"),
  lit(["+", "-", "*", "/"], "oper"),
] as const;

const tomlValCommon: readonly ModalRuleDef[] = [
  commentEol(["#"], { emitTodo: true }),
  quoted('"', { triple: true, emit: "str" }),
  quoted("'", { triple: true, emit: "str" }),
  quoted('"', { emit: "str" }),
  quoted("'", { raw: true, emit: "str" }),
  lit(["."], "punct"),
  numberRule("tomlNum"),
  numberRule("tomlSignedNum"),
  word("hyphenIdent", { table: 0 }),
];

const mermaidShared: readonly ModalRuleDef[] = [
  commentEol(["%%"], { emitTodo: true }),
  lit(
    [
      "-.->",
      "<-->",
      "-->>",
      "o--o",
      "x--x",
      "-->",
      "==>",
      "---",
      "->>",
      "--x",
      "-x",
      "--o",
      "-o",
      ":::",
      "->",
    ],
    "oper",
  ),
  quoted('"', { escapes: true, emitEscapes: true, emit: "str" }),
  quoted("'", { escapes: true, emitEscapes: true, emit: "str" }),
  quoted("|", { toEol: true, reqNonEmptyUnclose: true, emit: "str" }),
  lit(["{", "(", "["], "punct", tr.push("label")),
  lit(["}", ")", "]"], "punct", tr.pop("root")),
  lit([".", ",", ";", ":"], "punct"),
  lit(["=", "+", "-", "*", "/", "<", ">"], "oper"),
  numberRule("standard"),
];

export const MODAL_LANGS: readonly ModalLangSpec[] = [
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
          word("bareword", {
            stopBytes: " \t\r\n;{}()\"'$#",
            table: 0,
            trans: tr.set("arg"),
          }),
        ],
      },
      {
        name: "arg",
        skipSpaces: true,
        rules: [
          ...nginxShared,
          word("bareword", {
            stopBytes: " \t\r\n;{}()\"'$#",
            table: 1,
            fallback: "strictNumber",
          }),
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
          word("bareword", {
            stopBytes: " \t\r\n(){}[];#\"$",
            table: 0,
            callParenSpaces: true,
          }),
        ],
      },
      {
        name: "arg",
        skipSpaces: true,
        rules: [
          ...cmakeShared,
          word("bareword", {
            stopBytes: " \t\r\n(){}[];#\"$",
            table: 1,
            fallback: "strictNumber",
          }),
        ],
      },
    ],
  },
  {
    name: "asm",
    aliases: ["s", "nasm", "assembly"],
    group: "shell",
    extensions: ["asm", "s", "nasm"],
    tables: [
      {
        foldCase: true,
        groups: [
          ["kwd", asmInstrs],
          ["var", asmRegs],
        ],
      },
      { foldCase: true, groups: [["var", asmRegs]] },
    ],
    modes: [
      {
        name: "instr",
        skipSpaces: true,
        newlineTrans: tr.set("instr"),
        rules: [
          ...asmShared,
          word("ident", {
            table: 0,
            suffixColonConsume: true,
            suffixColonKind: "section",
            suffixColonTrans: tr.set("instr"),
            trans: tr.set("operand"),
          }),
        ],
      },
      {
        name: "operand",
        skipSpaces: true,
        newlineTrans: tr.set("instr"),
        rules: [
          ...asmShared,
          word("ident", {
            table: 1,
            suffixColonConsume: true,
            suffixColonKind: "section",
            suffixColonTrans: tr.set("instr"),
          }),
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
          word("tomlKey", { fallback: "emit", fallbackKind: "prop" }),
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
          word("tomlKey", { fallback: "emit", fallbackKind: "prop" }),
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
          word("toEol", {
            delimBytes: "=:",
            stopBytes: " \t\n",
            requireDelim: true,
            trimRight: true,
            fallback: "emit",
            fallbackKind: "prop",
            trans: tr.set("val"),
          }),
        ],
      },
      {
        name: "val",
        skipSpaces: true,
        newlineTrans: tr.set("key"),
        rules: [
          lit(["=", ":"], "oper"),
          quoted('"', { toEol: true, emit: "str", trans: tr.set("key") }),
          quoted("'", { toEol: true, emit: "str", trans: tr.set("key") }),
          word("toEol", {
            stopBytes: " \t\n",
            trimRight: true,
            table: 0,
            fallback: "strictNumberOrString",
            trans: tr.set("key"),
          }),
        ],
      },
    ],
  },
  {
    name: "mermaid",
    aliases: ["mmd"],
    group: "markup",
    extensions: ["mermaid", "mmd"],
    tables: [
      {
        groups: [
          [
            "section",
            "graph flowchart sequenceDiagram classDiagram stateDiagram stateDiagram-v2 erDiagram gantt pie gitGraph journey mindmap timeline quadrantChart xychart-beta block-beta sankey-beta C4Context C4Container C4Component",
          ],
        ],
      },
      {
        groups: [
          [
            "kwd",
            "subgraph end direction participant actor activate deactivate note loop alt else opt par and critical break rect state class style classDef linkStyle click title section dateFormat axisFormat accTitle accDescr TB TD BT RL LR over left right of as",
          ],
        ],
      },
    ],
    modes: [
      {
        name: "root",
        skipSpaces: true,
        newlineTrans: tr.reset("root"),
        rules: [
          ...mermaidShared,
          word("hyphenIdent", {
            atLineStart: true,
            table: 0,
            requireTableHit: true,
          }),
          word("hyphenIdent", { table: 1 }),
        ],
      },
      {
        name: "label",
        skipSpaces: true,
        newlineTrans: tr.reset("root"),
        rules: [...mermaidShared],
      },
    ],
  },
  makeStylesheet(
    { name: "css", group: "markup", extensions: ["css"] },
    false,
  ),
  makeStylesheet(
    {
      name: "scss",
      aliases: ["sass", "less"],
      group: "markup",
      extensions: ["scss", "sass", "less"],
    },
    true,
  ),
  (() => {
    const jsonCmnt = [
      commentEol(["//"], { emitTodo: false }),
      commentBlock("/*", "*/", { emitTodo: false }),
    ] as const;
    const jsonValTail = [
      numberRule("jsonNum"),
      lit(["{"], "punct", tr.push("objKey")),
      lit(["["], "punct", tr.push("arrVal")),
      lit(["}", "]"], "punct", tr.pop("val")),
      lit([":", ","], "punct"),
      word("hyphenIdent", { lookaheadColonKind: "prop", table: 0 }),
    ] as const;
    const jsonValStrings = [
      quoted('"', {
        escapes: true,
        emitEscapes: true,
        emit: "str",
        lookaheadColonProp: true,
      }),
      quoted("'", {
        escapes: true,
        emitEscapes: true,
        emit: "str",
        lookaheadColonProp: true,
      }),
    ] as const;
    return {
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
            quoted('"', {
              escapes: true,
              emitEscapes: true,
              emit: "prop",
              trans: tr.set("objVal"),
            }),
            quoted("'", {
              escapes: true,
              emitEscapes: true,
              emit: "prop",
              trans: tr.set("objVal"),
            }),
            numberRule("jsonNum", { trans: tr.set("objVal") }),
            lit([":"], "punct", tr.set("objVal")),
            lit(["{"], "punct", tr.push("objKey", "objVal")),
            lit(["["], "punct", tr.push("arrVal", "objVal")),
            lit(["}", "]"], "punct", tr.pop("val")),
            lit([","], "punct"),
            word("hyphenIdent", {
              lookaheadColonKind: "prop",
              table: 0,
              fallback: "emit",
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
            numberRule("jsonNum"),
            lit([","], "punct", tr.set("objKey")),
            lit(["{"], "punct", tr.push("objKey")),
            lit(["["], "punct", tr.push("arrVal")),
            lit(["}", "]"], "punct", tr.pop("val")),
            lit([":"], "punct"),
            word("hyphenIdent", { lookaheadColonKind: "prop", table: 0 }),
          ],
        },
        {
          name: "arrVal",
          skipSpaces: true,
          rules: [...jsonCmnt, ...jsonValStrings, ...jsonValTail],
        },
      ],
    };
  })(),
  (() => {
    const texMathShared = [
      commentEol(["%"], { emitTodo: true }),
      prefixed("\\", "asciiAlpha", { emit: "func" }),
      prefixed("\\", "nextRune", { emit: "esc" }),
      numberRule("simpleFloat"),
      lit(["{", "}", "[", "]", "(", ")"], "punct"),
      lit(
        ["^", "_", "+", "-", "=", "<", ">", "*", "/", "&", "|", "!"],
        "oper",
      ),
    ] as const;
    return {
      name: "tex",
      aliases: ["latex"],
      group: "markup",
      extensions: ["tex", "latex"],
      tables: [
        {
          groups: [
            [
              "section",
              "part chapter section subsection subsubsection paragraph subparagraph title",
            ],
            [
              "kwd",
              "documentclass documentstyle usepackage begin end newcommand renewcommand providecommand def let input include if else fi item label ref eqref pageref cite footnote caption author date maketitle",
            ],
          ],
        },
      ],
      modes: [
        {
          name: "text",
          rules: [
            commentEol(["%"], { emitTodo: true }),
            prefixed("\\", "asciiAlpha", { emit: "func", table: 0 }),
            prefixed("\\", "nextRune", { emit: "esc" }),
            lit(["$$"], "kwd", tr.push("mathDisplay")),
            lit(["$"], "kwd", tr.push("mathInline")),
            lit(["{", "}", "[", "]", "(", ")"], "punct"),
            lit(["&"], "oper"),
            numberRule("simpleFloat", { prevNot: "identCont" }),
          ],
        },
        {
          name: "mathInline",
          newlineTrans: tr.pop("text"),
          rules: [lit(["$"], "kwd", tr.pop("text")), ...texMathShared],
        },
        {
          name: "mathDisplay",
          rules: [lit(["$$"], "kwd", tr.pop("text")), ...texMathShared],
        },
      ],
    };
  })(),
  (() => {
    const typstKwds = [
      "let",
      "set",
      "show",
      "import",
      "include",
      "if",
      "else",
      "for",
      "in",
      "while",
      "break",
      "continue",
      "return",
      "and",
      "or",
      "not",
      "as",
      "context",
    ] as const;
    const typstConsts = ["true", "false", "none", "auto"] as const;
    const typstShared = [
      spanToEol("=", "section", {
        atLineStart: true,
        repeatPrefix: true,
        requireSpaceAfter: true,
      }),
      commentEol(["//"], { emitTodo: true }),
      commentBlock("/*", "*/", { emitTodo: true, nested: true }),
      quoted("`", { triple: true, multiline: true, raw: true, emit: "str" }),
      quoted("`", { multiline: true, raw: true, emit: "str" }),
      quoted('"', {
        multiline: true,
        escapes: true,
        emitEscapes: true,
        emit: "str",
      }),
      lit(["$"], "kwd", tr.push("math")),
      prefixed("@", "hyphenIdent", { emit: "var" }),
      prefixed("#", "hyphenIdent", {
        emit: "func",
        table: 0,
        trans: tr.push("afterHash"),
        wordTrans: [
          ...typstKwds.map((word) => ({
            word,
            trans: tr.resetIfEmpty("stmtCode"),
          })),
          ...typstConsts.map((word) => ({ word, trans: tr.stay() })),
        ],
      }),
      lit(["#"], "kwd", tr.push("afterHash")),
    ] as const;
    const typstCodeShared = [
      ...typstShared,
      lit(["(", "{"], "punct", tr.push("code")),
      lit(["["], "punct", tr.push("markupArg")),
      lit([")", "}", "]"], "punct", tr.pop("markup")),
      word("hyphenIdent", {
        prevNot: "hyphenIdentCont",
        table: 0,
        callParenSpaces: true,
      }),
      numberRule("standard", {
        prevNot: "hyphenIdentCont",
        units: ["pt", "mm", "cm", "in", "em", "fr", "deg", "rad", "%"],
      }),
      lit([".", ",", ":"], "punct"),
      lit(["+", "-", "*", "/", "=", "<", ">", "!", "&", "|"], "oper"),
    ] as const;
    return {
      name: "typst",
      aliases: ["typ"],
      group: "markup",
      extensions: ["typ", "typst"],
      tables: [
        {
          groups: [
            ["kwd", typstKwds.join(" ")],
            ["const", typstConsts.join(" ")],
          ],
        },
      ],
      modes: [
        {
          name: "markup",
          skipSpaces: true,
          rules: [
            ...typstShared,
            lit(["(", "{", "["], undefined, tr.push("markup")),
            lit([")", "}", "]"], undefined, tr.pop("markup")),
            word("hyphenIdent", { prevNot: "hyphenIdentCont" }),
          ],
        },
        {
          name: "markupArg",
          skipSpaces: true,
          rules: [
            ...typstShared,
            lit(["(", "{", "["], undefined, tr.push("markup")),
            lit([")", "}", "]"], "punct", tr.pop("markup")),
            word("hyphenIdent", { prevNot: "hyphenIdentCont" }),
          ],
        },
        {
          name: "afterHash",
          skipSpaces: false,
          defaultTrans: tr.popReconsume(),
          rules: [
            lit(["(", "{"], "punct", tr.set("code")),
            lit(["["], "punct", tr.set("markup")),
          ],
        },
        {
          name: "code",
          skipSpaces: true,
          rules: [lit([";"], "punct"), ...typstCodeShared],
        },
        {
          name: "stmtCode",
          skipSpaces: true,
          newlineTrans: tr.set("markup"),
          rules: [lit([";"], "punct", tr.set("markup")), ...typstCodeShared],
        },
        {
          name: "math",
          skipSpaces: false,
          rules: [
            lit(["$"], "kwd", tr.pop("markup")),
            commentEol(["//"], { emitTodo: true }),
            quoted('"', {
              multiline: true,
              escapes: true,
              emitEscapes: true,
              emit: "str",
            }),
            numberRule("standard"),
            word("hyphenIdent", {
              callParenSpaces: true,
              fallback: "emit",
              fallbackKind: "var",
            }),
            lit(
              ["^", "_", "+", "-", "=", "<", ">", "*", "/", "&", "|", "!"],
              "oper",
            ),
            lit(["(", ")", "[", "]", "{", "}", ",", ";"], "punct"),
          ],
        },
      ],
    };
  })(),
  (() => {
    const psCommon = (stayTrans: TransSpec, dblRet: string) =>
      [
        commentBlock("<#", "#>", { emitTodo: true }),
        commentEol(["#"], { emitTodo: true }),
        lit(['"'], "str", tr.push("dblStr", dblRet)),
        quoted("'", {
          multiline: true,
          raw: true,
          doubledQuote: true,
          emit: "str",
          trans: stayTrans,
        }),
        balanced("${", "}", "var", { trans: stayTrans }),
        prefixed("$", "psVar", { emit: "var", table: 2, trans: stayTrans }),
        lit(["$"], undefined, stayTrans),
        prefixed("-", "hyphenIdent", {
          prevBoundary: true,
          boundaryBytes: " \t\n\r({|;,=",
          emit: "prop",
          table: 1,
          trans: stayTrans,
        }),
        numberRule("standard", {
          prevNot: "hyphenIdentCont",
          trans: stayTrans,
        }),
        lit([";", "{", "}"], "punct", tr.set("cmd")),
        lit(["(", ")", "[", "]", ".", ",", ":"], "punct", stayTrans),
        lit(["&&", "||", "&", "|"], "oper", tr.set("cmd")),
        lit(["=="], "oper", stayTrans),
        lit(["="], "oper", tr.set("cmd")),
        lit(["+", "-", "*", "/", "%", "<", ">", "!"], "oper", stayTrans),
      ] as const;
    return {
      name: "powershell",
      aliases: ["ps1", "pwsh"],
      group: "shell",
      extensions: ["ps1", "pwsh"],
      tables: [
        {
          foldCase: true,
          groups: [
            [
              "kwd",
              "begin break catch class continue data do dynamicparam else elseif end enum exit filter finally for foreach from function if in param process return switch throw trap try until using while",
            ],
          ],
        },
        {
          foldCase: true,
          groups: [
            [
              "oper",
              "eq ne gt lt ge le like notlike match notmatch contains notcontains in notin and or not xor band bor bxor bnot is isnot as f replace split join shl shr",
            ],
          ],
        },
        { foldCase: true, groups: [["const", "true false null"]] },
        { foldCase: true, groups: [["kwd", "in"]] },
      ],
      modes: [
        {
          name: "cmd",
          skipSpaces: true,
          newlineTrans: tr.set("cmd"),
          rules: [
            ...psCommon(tr.set("arg"), "arg"),
            word("hyphenIdent", {
              prevNot: "hyphenIdentCont",
              table: 0,
              fallback: "emit",
              fallbackKind: "func",
              trans: tr.set("arg"),
              wordTrans: [
                { word: "foreach", trans: tr.set("forIn") },
                ...[
                  "else",
                  "do",
                  "try",
                  "finally",
                  "begin",
                  "process",
                  "end",
                ].map((word) => ({ word, trans: tr.set("cmd") })),
              ],
            }),
          ],
        },
        {
          name: "arg",
          skipSpaces: true,
          newlineTrans: tr.set("cmd"),
          rules: [
            ...psCommon(tr.set("arg"), "arg"),
            word("hyphenIdent", {
              prevNot: "hyphenIdentCont",
              callParenSpaces: true,
            }),
          ],
        },
        {
          name: "forIn",
          skipSpaces: true,
          newlineTrans: tr.set("cmd"),
          rules: [
            ...psCommon(tr.stay(), "forIn"),
            word("hyphenIdent", {
              prevNot: "hyphenIdentCont",
              table: 3,
              callParenSpaces: true,
              wordTrans: [{ word: "in", trans: tr.set("arg") }],
            }),
          ],
        },
        {
          name: "dblStr",
          defaultKind: "str",
          skipSpaces: false,
          rules: [
            lit(['"'], "str", tr.pop("arg")),
            prefixed("`", "nextRune", { emit: "esc" }),
            balanced("${", "}", "var"),
            prefixed("$", "psVarIdent", { emit: "var" }),
          ],
        },
      ],
    };
  })(),
  (() => {
    const batCommon = (
      clearEchoCmd: TransSpec,
      atTrans: TransSpec,
      lparenTrans: TransSpec,
      punctTrans: TransSpec,
    ) =>
      [
        commentEol(["::"], {
          atLineStart: true,
          emitTodo: true,
          trans: tr.set("arg"),
        }),
        prefixed(":", "nonSpace", {
          atLineStart: true,
          emit: "section",
          trans: tr.set("arg"),
        }),
        commentEol(["rem"], {
          atLineStart: true,
          caseInsensitive: true,
          requireSpaceOrEOF: true,
          emitTodo: true,
          trans: tr.set("arg"),
        }),
        quoted('"', {
          raw: true,
          multiline: false,
          emit: "str",
          trans: clearEchoCmd,
        }),
        prefixed("%", "batPercent", { emit: "var", trans: clearEchoCmd }),
        lit(["%"], undefined, clearEchoCmd),
        prefixed("!", "ident", {
          closeByte: "!",
          emit: "var",
          trans: clearEchoCmd,
        }),
        lit(["!"], undefined, clearEchoCmd),
        numberRule("standard", { trans: clearEchoCmd }),
        lit(["&", "|"], "oper", tr.set("cmd")),
        lit(["@"], "oper", atTrans),
        lit([">", "<", "="], "oper", clearEchoCmd),
        lit(["("], "punct", lparenTrans),
        lit([")"], "punct", clearEchoCmd),
        lit([".", ","], "punct", punctTrans),
      ] as const;
    return {
      name: "bat",
      aliases: ["cmd", "batch"],
      group: "shell",
      extensions: ["bat", "cmd"],
      tables: [
        {
          foldCase: true,
          groups: [
            [
              "kwd",
              "echo if for else call start set setlocal endlocal goto exit shift rem",
            ],
          ],
        },
        { foldCase: true, groups: [["kwd", "on off"]] },
        {
          foldCase: true,
          groups: [
            [
              "kwd",
              "not exist defined errorlevel equ neq lss leq gtr geq",
            ],
          ],
        },
        { foldCase: true, groups: [["kwd", "in"]] },
        { foldCase: true, groups: [["kwd", "do"]] },
      ],
      modes: [
        {
          name: "cmd",
          skipSpaces: true,
          newlineTrans: tr.set("cmd"),
          rules: [
            ...batCommon(
              tr.set("arg"),
              tr.stay(),
              tr.set("cmd"),
              tr.stay(),
            ),
            word("ident", {
              table: 0,
              fallback: "emit",
              fallbackKind: "func",
              trans: tr.set("arg"),
              wordTrans: [
                { word: "echo", trans: tr.set("echo") },
                { word: "if", trans: tr.set("ifCond") },
                { word: "for", trans: tr.set("forIn") },
                { word: "else", trans: tr.set("cmd") },
                { word: "call", trans: tr.set("cmd") },
                { word: "start", trans: tr.set("cmd") },
              ],
            }),
          ],
        },
        {
          name: "arg",
          skipSpaces: true,
          newlineTrans: tr.set("cmd"),
          rules: [
            ...batCommon(
              tr.stay(),
              tr.stay(),
              tr.set("cmd"),
              tr.stay(),
            ),
            word("ident"),
          ],
        },
        {
          name: "echo",
          skipSpaces: true,
          newlineTrans: tr.set("cmd"),
          rules: [
            ...batCommon(
              tr.set("arg"),
              tr.set("arg"),
              tr.set("cmd"),
              tr.set("arg"),
            ),
            word("ident", {
              table: 1,
              delimBytes: "\n\r&|",
              trans: tr.set("arg"),
            }),
          ],
        },
        {
          name: "ifCond",
          skipSpaces: true,
          newlineTrans: tr.set("cmd"),
          rules: [
            ...batCommon(
              tr.stay(),
              tr.stay(),
              tr.set("cmd"),
              tr.stay(),
            ),
            word("ident", { table: 2 }),
          ],
        },
        {
          name: "forIn",
          skipSpaces: true,
          newlineTrans: tr.set("cmd"),
          rules: [
            ...batCommon(
              tr.stay(),
              tr.stay(),
              tr.set("cmd"),
              tr.stay(),
            ),
            word("ident", {
              table: 3,
              wordTrans: [{ word: "in", trans: tr.set("forDo") }],
            }),
          ],
        },
        {
          name: "forDo",
          skipSpaces: true,
          newlineTrans: tr.set("cmd"),
          rules: [
            ...batCommon(
              tr.stay(),
              tr.stay(),
              tr.stay(),
              tr.stay(),
            ),
            word("ident", {
              table: 4,
              wordTrans: [{ word: "do", trans: tr.set("cmd") }],
            }),
          ],
        },
      ],
    };
  })(),
];

function makeStylesheet(
  spec: Omit<ModalLangSpec, "tables" | "modes">,
  isScss: boolean,
): ModalLangSpec {
  const sharedHead = [
    commentBlock("/*", "*/", { emitTodo: false }),
    ...(isScss ? [commentEol(["//"], { emitTodo: false })] : []),
    quoted('"', { emit: "str" }),
    quoted("'", { emit: "str" }),
    prefixed("@", "cssDotIdent", { emit: "kwd" }),
    ...(isScss ? [prefixed("$", "cssDotIdent", { emit: "var" })] : []),
  ] as const;
  const sharedTail = [
    lit(["(", ")", "[", "]", ",", ";", ":"], "punct"),
    numberRule("cssNum"),
    lit(["!important"], "kwd"),
    prefixed(".", "cssDotIdent", { emit: "type" }),
  ] as const;
  return {
    ...spec,
    aliases: isScss ? ["sass", "less"] : undefined,
    tables: [{ groups: [["const", "inherit initial unset none auto"]] }],
    modes: [
      {
        name: "root",
        skipSpaces: true,
        rules: [
          ...sharedHead,
          prefixed("#", "hyphenIdent", { emit: "type" }),
          prefixed("#", "asciiAlnum", { emit: "type" }),
          lit(["{"], "punct", tr.push("block")),
          lit(["}"], "punct"),
          ...sharedTail,
          word("cssIdent", { table: 0, callParenNoSpace: true }),
        ],
      },
      {
        name: "block",
        skipSpaces: true,
        rules: [
          ...sharedHead,
          prefixed("#", "hyphenIdent", { emit: "type", hexColorCheck: true }),
          prefixed("#", "asciiAlnum", { emit: "type", hexColorCheck: true }),
          lit(["{"], "punct", tr.push("block")),
          lit(["}"], "punct", tr.pop("root")),
          ...sharedTail,
          word("cssIdent", {
            table: 0,
            lookaheadColonKind: "prop",
            callParenNoSpace: true,
          }),
        ],
      },
    ],
  };
}
