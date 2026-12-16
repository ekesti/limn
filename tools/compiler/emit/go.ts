import {
  TOKEN_KEYS,
  type ThemeSpec,
  type TokenKey as ThemeTokenKey,
} from "../../../themes/index.ts";
import type { CompressedWordTable, EncodedBundle } from "../bytecode/encode.ts";
import type { DetectData } from "../detect.ts";
import { type LangMeta, TOKEN_KIND_ID } from "../ir.ts";
import {
  camelCase,
  chunkNums,
  type CompileInput,
  encodeByteChunks,
  encodeEntryChunks,
  escapeByteStr,
  escapeUtf8ByteStr,
  type GeneratedFile,
  HEADER,
  pascalCase,
  resolveThemeStyles,
  STYLE_BOLD,
  STYLE_ITALIC,
  STYLE_UNDERLINE,
} from "./common.ts";

const GO_FN_OVERRIDES: Readonly<Record<string, string>> = {
  abap: "ABAP",
  ahk: "AHK",
  asciidoc: "AsciiDoc",
  cmake: "CMake",
  codeql: "CodeQL",
  cpp: "CPP",
  cs: "CS",
  css: "CSS",
  csv: "CSV",
  cue: "CUE",
  erb: "ERB",
  glsl: "GLSL",
  gn: "GN",
  graphql: "GraphQL",
  hcl: "HCL",
  hlsl: "HLSL",
  html: "HTML",
  http: "HTTP",
  ini: "INI",
  jq: "JQ",
  js: "JS",
  json: "JSON",
  jsx: "JSX",
  kdl: "KDL",
  kt: "KT",
  llvm: "LLVM",
  md: "MD",
  mdx: "MDX",
  openscad: "OpenSCAD",
  php: "PHP",
  po: "PO",
  powershell: "PowerShell",
  py: "PY",
  qml: "QML",
  rb: "RB",
  ron: "RON",
  rs: "RS",
  scss: "SCSS",
  sql: "SQL",
  "ssh-config": "SSHConfig",
  surrealql: "SurrealQL",
  toml: "TOML",
  ts: "TS",
  tsv: "TSV",
  tsx: "TSX",
  typespec: "TypeSpec",
  wat: "WAT",
  wgsl: "WGSL",
  wit: "WIT",
  xml: "XML",
  yaml: "YAML",
};

function goFuncName(name: string): string {
  return GO_FN_OVERRIDES[name] ?? pascalCase(name);
}

const GO_TOKEN_NAMES: Readonly<Record<ThemeTokenKey, string>> = {
  kwd: "limn.Keyword",
  type: "limn.Type",
  const: "limn.Constant",
  num: "limn.Number",
  str: "limn.String",
  esc: "limn.Escape",
  cmnt: "limn.Comment",
  func: "limn.Func",
  var: "limn.Variable",
  prop: "limn.Property",
  oper: "limn.Operator",
  punct: "limn.Punctuation",
  section: "limn.Section",
  ins: "limn.Inserted",
  del: "limn.Deleted",
  err: "limn.Error",
};

function renderGoThemes(themes: readonly ThemeSpec[]): string {
  const lines: string[] = [
    HEADER,
    "",
    "package theme",
    "",
    "import (",
    '	"strings"',
    "",
    '	"github.com/ekesti/limn"',
    ")",
  ];

  for (const th of themes) {
    const id = pascalCase(th.name);
    const schemeIdent = th.scheme === "dark" ? "SchemeDark" : "SchemeLight";
    lines.push(
      "",
      `// ${id}: ${th.doc}`,
      `var ${id} = Theme{`,
      `	Name:    ${JSON.stringify(th.name)},`,
      `	Scheme:  ${schemeIdent},`,
      `	Bg:      ${JSON.stringify(th.bg)},`,
      `	Fg:      ${JSON.stringify(th.fg)},`,
      `	Numbers: ${JSON.stringify(th.numbers)},`,
      "	Tokens: Palette{",
    );
    const tokCol = Math.max(...TOKEN_KEYS.map((k) => GO_TOKEN_NAMES[k].length)) + 1;
    for (const key of TOKEN_KEYS) {
      lines.push(
        `		${(GO_TOKEN_NAMES[key] + ":").padEnd(tokCol)} ${JSON.stringify(th.tokens[key])},`,
      );
    }
    const styles = resolveThemeStyles(th);
    const styleEntries: Array<readonly [string, string]> = [];
    for (let i = 0; i < TOKEN_KEYS.length; i++) {
      const bits = styles[i + 1]!;
      if (bits === 0) continue;
      const parts: string[] = [];
      if (bits & STYLE_BOLD) parts.push("StyleBold");
      if (bits & STYLE_ITALIC) parts.push("StyleItalic");
      if (bits & STYLE_UNDERLINE) parts.push("StyleUnderline");
      styleEntries.push([GO_TOKEN_NAMES[TOKEN_KEYS[i]!], parts.join(" | ")]);
    }
    if (styleEntries.length > 0) {
      lines.push("	},", "	Styles: StylePalette{");
      const stCol = Math.max(...styleEntries.map(([k]) => k.length)) + 1;
      for (const [k, v] of styleEntries) {
        lines.push(`		${(k + ":").padEnd(stCol)} ${v},`);
      }
      lines.push("	},", "}");
    } else {
      lines.push("	},", "}");
    }
  }

  lines.push(
    "",
    "// ByName looks up a built-in theme by name (case-insensitive).",
    "func ByName(name string) (Theme, bool) {",
    "	switch strings.ToLower(strings.TrimSpace(name)) {",
  );
  for (const th of themes) {
    lines.push(
      `	case ${JSON.stringify(th.name)}:`,
      `		return ${pascalCase(th.name)}, true`,
    );
  }
  lines.push("	default:", "		return Theme{}, false", "	}", "}");

  const sortedNames = themes.map((t) => t.name).sort();
  lines.push(
    "",
    "// Names returns all built-in theme names in sorted order.",
    "func Names() []string {",
    "	return []string{",
  );
  for (const name of sortedNames) {
    lines.push(`		${JSON.stringify(name)},`);
  }
  lines.push("	}", "}");

  return lines.join("\n") + "\n";
}

function renderGoGrammars(bundle: EncodedBundle): string {
  const { pools, langs: encodedLangs } = bundle;
  const lines: string[] = [
    HEADER,
    "",
    "package lang",
    "",
    "import (",
    '	"github.com/ekesti/limn"',
    '	"github.com/ekesti/limn/internal/vm"',
    ")",
  ];

  lines.push("", "var (");
  const gramCol = Math.max(
    ...encodedLangs.map(({ spec }) => `gram${pascalCase(spec.name)}`.length),
  );
  for (const { spec } of encodedLangs) {
    lines.push(`	${`gram${pascalCase(spec.name)}`.padEnd(gramCol)} vm.OnceGrammar`);
  }
  lines.push(")");

  const internalNames = new Set(
    encodedLangs.filter((e) => e.spec.internal).map((e) => e.spec.name),
  );
  const goEmbedRef = (name: string): string =>
    internalNames.has(name) ? camelCase(name) : goFuncName(name);

  const pushAligned = (fields: ReadonlyArray<readonly [string, string]>): void => {
    // gofmt aligns consecutive single-line fields, breaking alignment groups on multi-line values.
    let i = 0;
    while (i < fields.length) {
      if (fields[i]![1].includes("\n")) {
        lines.push(`	${fields[i]![0]}: ${fields[i]![1]}`);
        i++;
        continue;
      }
      let j = i;
      while (j < fields.length && !fields[j]![1].includes("\n")) j++;
      const col = Math.max(...fields.slice(i, j).map(([k]) => k.length)) + 1;
      for (let k = i; k < j; k++) {
        lines.push(`	${(fields[k]![0] + ":").padEnd(col)} ${fields[k]![1]}`);
      }
      i = j;
    }
  };

  const goByteStr = (bytes: readonly number[]): string => {
    const chunks = encodeByteChunks(bytes, 96);
    if (chunks.length === 0) return '""';
    if (chunks.length === 1) return `"${chunks[0]!}"`;
    return chunks.map((c) => `"${c}"`).join(" +\n\t\t");
  };

  for (const pool of pools) {
    const id = `pool${pascalCase(pool.id)}`;
    lines.push("", `var ${id} = vm.Pool{`);
    const fields: Array<readonly [string, string]> = [];
    if (pool.strings.length) {
      fields.push([
        "Strings",
        `[]string{${pool.strings.map((s) => escapeUtf8ByteStr(s)).join(", ")}},`,
      ]);
    }
    if (pool.masks.length) {
      fields.push([
        "Masks",
        `[]string{${pool.masks.map((m) => escapeByteStr(m)).join(", ")}},`,
      ]);
    }
    if (pool.patCode.length) {
      fields.push(["PatCode", `${goByteStr(pool.patCode)},`]);
    }
    if (fields.length) pushAligned(fields);
    lines.push("}");
  }

  const formatGoTableLine = (tbl: CompressedWordTable, indent: string): string => {
    const fold = tbl.foldCase ? "FoldCase: true, " : "";
    const base = tbl.base > 0 ? `Base: ${tbl.base}, ` : "";
    const grp = tbl.groups
      .map(([k, w]) => `{Kind: ${TOKEN_KIND_ID[k]}, Words: ${JSON.stringify(w)}}`)
      .join(", ");
    return `${indent}{${fold}${base}Groups: []vm.WordGroupSpec{${grp}}},`;
  };

  for (const enc of encodedLangs) {
    if (enc.baseLang) {
      if (enc.hasOwnTables) {
        const id = `tables${pascalCase(enc.spec.name)}`;
        lines.push("", `var ${id} = []vm.WordTableSpec{`);
        for (const tbl of enc.tables) lines.push(formatGoTableLine(tbl, "\t"));
        lines.push("}");
      }
      continue;
    }
    const { spec, tables, poolId, code } = enc;
    const id = `spec${pascalCase(spec.name)}`;
    lines.push("", `var ${id} = vm.Spec{`);
    const pre: Array<readonly [string, string]> = [
      ["Name", `${JSON.stringify(spec.name)},`],
    ];
    if (spec.aliases?.length) {
      pre.push([
        "Aliases",
        `[]string{${spec.aliases.map((a) => JSON.stringify(a)).join(", ")}},`,
      ]);
    }
    pre.push(["Pool", `&pool${pascalCase(poolId)},`]);
    const post: Array<readonly [string, string]> = [
      ["Code", `${goByteStr(code)},`],
    ];

    if (tables.length) {
      pushAligned(pre);
      lines.push("	Tables: []vm.WordTableSpec{");
      for (const tbl of tables) lines.push(formatGoTableLine(tbl, "\t\t"));
      lines.push("	},");
      pushAligned(post);
    } else {
      pushAligned([...pre, ...post]);
    }
    lines.push("}");
  }

  for (const { spec, hasOwnTables, baseLang, startMode, embeds } of encodedLangs) {
    const p = pascalCase(spec.name);
    const srcSpec = baseLang ? `spec${pascalCase(baseLang)}` : `spec${p}`;
    const aliasesExpr = spec.aliases?.length
      ? `[]string{${spec.aliases.map((a) => JSON.stringify(a)).join(", ")}}`
      : "nil";
    const body =
      baseLang || embeds.length
        ? [
            `		s := ${srcSpec}`,
            ...(baseLang
              ? [
                  `		s.Name = ${JSON.stringify(spec.name)}`,
                  `		s.Aliases = ${aliasesExpr}`,
                  ...(startMode ? [`		s.StartMode = ${startMode}`] : []),
                  ...(hasOwnTables ? [`		s.Tables = tables${p}`] : []),
                ]
              : []),
            ...(embeds.length
              ? [
                  `		s.Embeds = []func() *limn.Grammar{${embeds.map(goEmbedRef).join(", ")}}`,
                ]
              : []),
            "		return vm.BuildGrammar(s)",
          ]
        : [`		return vm.BuildGrammar(${srcSpec})`];
    if (spec.internal) {
      const fn = camelCase(spec.name);
      lines.push(
        "",
        `func ${fn}() *limn.Grammar {`,
        `	return gram${p}.Get(func() *limn.Grammar {`,
        ...body,
        "	})",
        "}",
      );
      continue;
    }
    const fn = goFuncName(spec.name);
    lines.push(
      "",
      `// ${fn} returns the ${spec.name} grammar.`,
      `func ${fn}() *limn.Grammar {`,
      `	return gram${p}.Get(func() *limn.Grammar {`,
      ...body,
      "	})",
      "}",
    );
  }

  return lines.join("\n") + "\n";
}

function renderGoRegistry(publicLangs: readonly LangMeta[]): string {
  const lines: string[] = [
    HEADER,
    "",
    "// Package lang provides built-in language grammars for limn.",
    "//",
    "// There are no package init() functions: callers importing only specific",
    "// language functions (e.g. lang.Go()) allow Go's linker to dead-code-eliminate",
    "// all unused grammars.",
    "package lang",
    "",
    "import (",
    '	"sync"',
    "",
    '	"github.com/ekesti/limn"',
    ")",
    "",
    "var (",
    "	allOnce sync.Once",
    "	allReg  *limn.Registry",
    ")",
    "",
    "// All returns an immutable Registry containing every built-in language and alias.",
    "func All() *limn.Registry {",
    "	allOnce.Do(func() {",
    "		allReg = limn.NewRegistry(",
  ];
  for (const lang of publicLangs) {
    lines.push(`			${goFuncName(lang.name)}(),`);
  }
  lines.push(
    "		)",
    "	})",
    "	return allReg",
    "}",
    "",
    "// Names returns sorted canonical names of all built-in languages.",
    "func Names() []string {",
    "	return All().Names()",
    "}",
  );
  return lines.join("\n") + "\n";
}

function renderGoCLIExtensions(publicLangs: readonly LangMeta[]): string {
  const lines: string[] = [
    HEADER,
    "",
    "package main",
    "",
    "import (",
    '	"path/filepath"',
    '	"strings"',
    ")",
    "",
    "func langFromFilename(name string) string {",
    "	base := strings.ToLower(filepath.Base(name))",
    "	switch base {",
  ];
  for (const lang of publicLangs) {
    if (!lang.filenames?.length) continue;
    lines.push(
      `	case ${lang.filenames.map((f) => JSON.stringify(f)).join(", ")}:`,
    );
    lines.push(`		return ${JSON.stringify(lang.name)}`);
  }
  lines.push(
    "	}",
    '	ext := strings.TrimPrefix(strings.ToLower(filepath.Ext(base)), ".")',
    "	switch ext {",
  );
  for (const lang of publicLangs) {
    if (!lang.extensions?.length) continue;
    lines.push(
      `	case ${lang.extensions.map((e) => JSON.stringify(e)).join(", ")}:`,
    );
    lines.push(`		return ${JSON.stringify(lang.name)}`);
  }
  lines.push("	}", '	return ""', "}");
  return lines.join("\n") + "\n";
}

function renderGoDetect(detect: DetectData): string {
  const lines: string[] = [
    HEADER,
    "",
    "package limn",
    "",
    "const (",
    `	detectMaxBytes  = ${detect.maxBytes}`,
    `	detectLangCount = ${detect.langs.length}`,
    `	detectFeatCount = ${detect.feats.length}`,
    ")",
    "",
    "type detectShebangRule struct {",
    "	needle string",
    "	lang   string",
    "}",
    "",
    "type detectPrefixRule struct {",
    "	prefix string",
    "	lang   string",
    "	fold   bool",
    "}",
    "",
    `var detectLangNames = [${detect.langs.length}]string{${detect.langs.map((n) => JSON.stringify(n)).join(", ")}}`,
    "",
    `var detectLangBias = [${detect.bias.length}]int16{${detect.bias.join(", ")}}`,
    "",
    "var detectShebangs = [...]detectShebangRule{",
    ...detect.shebangs.map(
      (r) => `	{needle: ${JSON.stringify(r.needle)}, lang: ${JSON.stringify(r.lang)}},`,
    ),
    "}",
    "",
    "var detectPrefixes = [...]detectPrefixRule{",
    ...detect.prefixes.map(
      (r) =>
        `	{prefix: ${JSON.stringify(r.prefix)}, lang: ${JSON.stringify(r.lang)}, fold: ${Boolean(r.fold)}},`,
    ),
    "}",
    "",
    'const detectEntries = "" +',
  ];
  const entryChunks = encodeEntryChunks(detect.entries, 64);
  for (let i = 0; i < entryChunks.length; i++) {
    const suffix = i + 1 < entryChunks.length ? " +" : "";
    lines.push(`	"${entryChunks[i]!}"${suffix}`);
  }
  lines.push(
    "",
    `var detectFeatHash = [${detect.feats.length}]uint32{`,
    ...chunkNums(detect.feats.map((f) => f.hash), 12, "\t"),
    "}",
    "",
    `var detectFeatOff = [${detect.feats.length + 1}]uint16{`,
    ...chunkNums([...detect.feats.map((f) => f.off), detect.entries.length], 24, "\t"),
    "}",
  );
  return lines.join("\n") + "\n";
}

export function generateGo(input: CompileInput): GeneratedFile[] {
  return [
    ["theme/themes_gen.go", renderGoThemes(input.themes)],
    ["lang/grammars_gen.go", renderGoGrammars(input.bundle)],
    ["lang/lang_gen.go", renderGoRegistry(input.publicLangs)],
    ["cmd/limn/ext_gen.go", renderGoCLIExtensions(input.publicLangs)],
    ["detect_gen.go", renderGoDetect(input.detect)],
  ];
}
