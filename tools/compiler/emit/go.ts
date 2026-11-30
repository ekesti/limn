import { TOKEN_KIND_ID } from "../dsl/ir.ts";
import {
  DETECT_BIAS,
  DETECT_ENTRIES,
  DETECT_FEATS,
  DETECT_LANGS,
  DETECT_MAX_BYTES,
  DETECT_PREFIXES,
  DETECT_SHEBANGS,
} from "../../../grammars/detect.ts";
import { ALL_LANGS } from "../../../grammars/index.ts";
import { THEMES, TOKEN_KEYS, type TokenKey } from "../../../themes/index.ts";
import { type EncodedLang, escapeByteStr } from "../bytecode/encode.ts";
import {
  camelCase,
  type GeneratedFile,
  HEADER,
  pascalCase,
  runFormatter,
} from "./common.ts";

const GO_FN_OVERRIDES: Readonly<Record<string, string>> = {
  cmake: "CMake",
  cpp: "CPP",
  cs: "CS",
  css: "CSS",
  glsl: "GLSL",
  graphql: "GraphQL",
  hcl: "HCL",
  html: "HTML",
  http: "HTTP",
  ini: "INI",
  js: "JS",
  json: "JSON",
  jsx: "JSX",
  kt: "KT",
  md: "MD",
  php: "PHP",
  powershell: "PowerShell",
  py: "PY",
  rb: "RB",
  rs: "RS",
  scss: "SCSS",
  sql: "SQL",
  toml: "TOML",
  ts: "TS",
  tsx: "TSX",
  wgsl: "WGSL",
  xml: "XML",
  yaml: "YAML",
};

function goFuncName(name: string): string {
  return GO_FN_OVERRIDES[name] ?? pascalCase(name);
}

const GO_TOKEN_NAMES: Readonly<Record<TokenKey, string>> = {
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

function renderGoThemes(): string {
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

  for (const th of THEMES) {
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
    for (const key of TOKEN_KEYS) {
      lines.push(`		${GO_TOKEN_NAMES[key]}: ${JSON.stringify(th.tokens[key])},`);
    }
    lines.push("	},", "}");
  }

  lines.push(
    "",
    "// ByName looks up a built-in theme by name (case-insensitive).",
    "func ByName(name string) (Theme, bool) {",
    "	switch strings.ToLower(strings.TrimSpace(name)) {",
  );
  for (const th of THEMES) {
    lines.push(
      `	case ${JSON.stringify(th.name)}:`,
      `		return ${pascalCase(th.name)}, true`,
    );
  }
  lines.push("	default:", "		return Theme{}, false", "	}", "}");

  const sortedNames = THEMES.map((t) => t.name).sort();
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

  return runFormatter(["gofumpt"], lines.join("\n") + "\n");
}

function renderGoGrammars(encodedLangs: readonly EncodedLang[]): string {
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
  for (const { spec } of encodedLangs) {
    lines.push(`	gram${pascalCase(spec.name)} vm.OnceGrammar`);
  }
  lines.push(")");

  const internalNames = new Set(
    encodedLangs.filter((e) => e.spec.internal).map((e) => e.spec.name),
  );
  const goEmbedRef = (name: string): string =>
    internalNames.has(name) ? camelCase(name) : goFuncName(name);

  for (const enc of encodedLangs) {
    const { spec, strings, masks, patCode, code } = enc;
    const id = `spec${pascalCase(spec.name)}`;
    lines.push("", `var ${id} = vm.Spec{`, `	Name: ${JSON.stringify(spec.name)},`);
    if (spec.aliases?.length) {
      lines.push(
        `	Aliases: []string{${spec.aliases.map((a) => JSON.stringify(a)).join(", ")}},`,
      );
    }
    if (spec.tables.length) {
      lines.push("	Tables: []vm.WordTableSpec{");
      for (const tbl of spec.tables) {
        const fold = tbl.foldCase ? "FoldCase: true, " : "";
        const grp = tbl.groups
          .map(
            ([k, w]) =>
              `{Kind: ${TOKEN_KIND_ID[k]}, Words: ${JSON.stringify(w)}}`,
          )
          .join(", ");
        lines.push(`		{${fold}Groups: []vm.WordGroupSpec{${grp}}},`);
      }
      lines.push("	},");
    }
    if (strings.length) {
      lines.push(
        `	Strings: []string{${strings.map((s) => escapeByteStr(s)).join(", ")}},`,
      );
    }
    if (masks.length) {
      lines.push(
        `	Masks: []string{${masks.map((m) => escapeByteStr(m)).join(", ")}},`,
      );
    }
    if (patCode.length) {
      lines.push(`	PatCode: []byte{${patCode.join(", ")}},`);
    }
    lines.push(`	Code: []byte{${code.join(", ")}},`, "}");
  }

  for (const { spec, embeds } of encodedLangs) {
    const p = pascalCase(spec.name);
    const body = embeds.length
      ? [
          `		s := spec${p}`,
          `		s.Embeds = []func() *limn.Grammar{${embeds.map(goEmbedRef).join(", ")}}`,
          "		return vm.BuildGrammar(s)",
        ]
      : [`		return vm.BuildGrammar(spec${p})`];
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

  return runFormatter(["gofumpt"], lines.join("\n") + "\n");
}

function renderGoRegistry(): string {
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
  for (const lang of ALL_LANGS) {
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
  return runFormatter(["gofumpt"], lines.join("\n") + "\n");
}

function renderGoCLIExtensions(): string {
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
  for (const lang of ALL_LANGS) {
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
  const allExts = ALL_LANGS.flatMap((l) => l.extensions ?? []);
  lines.push(`	case ${allExts.map((e) => JSON.stringify(e)).join(", ")}:`);
  lines.push("		return ext", "	}", '	return ""', "}");
  return runFormatter(["gofumpt"], lines.join("\n") + "\n");
}

function renderGoDetect(): string {
  const lines: string[] = [
    HEADER,
    "",
    "package limn",
    "",
    "const (",
    `	detectMaxBytes  = ${DETECT_MAX_BYTES}`,
    `	detectLangCount = ${DETECT_LANGS.length}`,
    `	detectFeatCount = ${DETECT_FEATS.length}`,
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
    "type detectWeight struct {",
    "	lang   uint8",
    "	weight int8",
    "}",
    "",
    "type detectFeat struct {",
    "	key string",
    "	off uint32",
    "	cnt uint8",
    "}",
    "",
    `var detectLangNames = [${DETECT_LANGS.length}]string{${DETECT_LANGS.map((n) => JSON.stringify(n)).join(", ")}}`,
    "",
    `var detectLangBias = [${DETECT_BIAS.length}]int16{${DETECT_BIAS.join(", ")}}`,
    "",
    "var detectShebangs = [...]detectShebangRule{",
    ...DETECT_SHEBANGS.map(
      (r) => `	{needle: ${JSON.stringify(r.needle)}, lang: ${JSON.stringify(r.lang)}},`,
    ),
    "}",
    "",
    "var detectPrefixes = [...]detectPrefixRule{",
    ...DETECT_PREFIXES.map(
      (r) =>
        `	{prefix: ${JSON.stringify(r.prefix)}, lang: ${JSON.stringify(r.lang)}, fold: ${Boolean(r.fold)}},`,
    ),
    "}",
    "",
    `var detectEntries = [${DETECT_ENTRIES.length}]detectWeight{`,
  ];
  for (let i = 0; i < DETECT_ENTRIES.length; i += 12) {
    const chunk = DETECT_ENTRIES.slice(i, i + 12)
      .map((e) => `{${e.lang}, ${e.weight}}`)
      .join(", ");
    lines.push(`	${chunk},`);
  }
  lines.push("}", "", `var detectFeats = [${DETECT_FEATS.length}]detectFeat{`);
  for (const f of DETECT_FEATS) {
    lines.push(`	{${JSON.stringify(f.key)}, ${f.off}, ${f.cnt}},`);
  }
  lines.push("}");
  return runFormatter(["gofumpt"], lines.join("\n") + "\n");
}

export function generateGo(encodedLangs: readonly EncodedLang[]): GeneratedFile[] {
  return [
    ["theme/themes_gen.go", renderGoThemes()],
    ["lang/grammars_gen.go", renderGoGrammars(encodedLangs)],
    ["lang/lang_gen.go", renderGoRegistry()],
    ["cmd/limn/ext_gen.go", renderGoCLIExtensions()],
    ["detect_gen.go", renderGoDetect()],
  ];
}
