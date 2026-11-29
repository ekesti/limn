import {
  ALL_LANGS,
  CODE_LANGS,
  CUSTOM_WORDS,
  type InterpolationKind,
} from "../langs.ts";
import { THEMES, TOKEN_KEYS, type TokenKey } from "../themes.ts";
import {
  camelCase,
  type GeneratedFile,
  HEADER,
  pascalCase,
  runFormatter,
} from "./common.ts";
import { renderGoModal } from "./modal.ts";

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

export const GO_TOKEN_NAMES: Readonly<Record<TokenKey, string>> = {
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

const GO_INTERP_NAMES: Readonly<Record<InterpolationKind, string>> = {
  dollarBrace: "interpDollarBrace",
  hashBrace: "interpHashBrace",
  backslashParen: "interpBackslashParen",
};

function renderGoThemes(): string {
  const lines: string[] = [
    HEADER,
    "",
    "// Package theme provides built-in color palettes for limn.",
    "//",
    "// Themes are stored as pure static struct values with fixed-size Palette arrays",
    "// and zero package init() functions, allowing Go's linker to dead-code-eliminate",
    "// any themes a binary does not reference.",
    "package theme",
    "",
    "import (",
    '	"strings"',
    "",
    '	"github.com/ekesti/limn"',
    ")",
    "",
    "// ColorScheme indicates whether a Theme targets light or dark backgrounds.",
    "type ColorScheme string",
    "",
    "const (",
    '	SchemeLight ColorScheme = "light"',
    '	SchemeDark  ColorScheme = "dark"',
    ")",
    "",
    '// Palette maps each TokenKind directly to a hex color string (e.g. "#ff79c6").',
    "// Using a fixed-size array avoids map allocations and allows linker DCE of unused themes.",
    "type Palette [limn.KindCount]string",
    "",
    "// Theme describes a syntax highlighting color palette.",
    "type Theme struct {",
    "	Name    string",
    "	Scheme  ColorScheme",
    "	Bg      string",
    "	Fg      string",
    "	Numbers string",
    "	Tokens  Palette",
    "}",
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

function renderGoLangs(): string {
  const hookFree = CODE_LANGS.filter((l) => !l.hasCustomHook);
  const lines: string[] = [HEADER, "", "package lang"];
  if (hookFree.length > 0) {
    lines.push("", 'import "github.com/ekesti/limn"');
  }

  for (const cw of CUSTOM_WORDS) {
    lines.push(`const ${camelCase(cw.key)} = ${JSON.stringify(cw.value)}`);
  }

  for (const lang of CODE_LANGS) {
    lines.push(
      "",
      `var spec${pascalCase(lang.name)} = codeConfig{`,
      `	name: ${JSON.stringify(lang.name)},`,
    );
    if (lang.aliases?.length) {
      lines.push(
        `	aliases: []string{${lang.aliases.map((a) => JSON.stringify(a)).join(", ")}},`,
      );
    }
    if (lang.keywords)
      lines.push(`	keywords: ${JSON.stringify(lang.keywords)},`);
    if (lang.types) lines.push(`	types: ${JSON.stringify(lang.types)},`);
    if (lang.constants)
      lines.push(`	constants: ${JSON.stringify(lang.constants)},`);
    if (lang.typeAfterKeywords) {
      lines.push(
        `	typeAfterKeywords: ${JSON.stringify(lang.typeAfterKeywords)},`,
      );
    }
    if (lang.caseInsensitive) lines.push("	caseInsensitive: true,");
    if (lang.lineComments?.length) {
      lines.push(
        `	lineComments: []string{${lang.lineComments.map((c) => JSON.stringify(c)).join(", ")}},`,
      );
    }
    if (lang.blockComment) {
      lines.push(
        `	blockComment: [2]string{${JSON.stringify(lang.blockComment[0])}, ${JSON.stringify(lang.blockComment[1])}},`,
      );
    }
    if (lang.nestedBlockComments) lines.push("	nestedBlockComments: true,");
    if (lang.quotes) lines.push(`	quotes: ${JSON.stringify(lang.quotes)},`);
    if (lang.multilineQuotes)
      lines.push(`	multilineQuotes: ${JSON.stringify(lang.multilineQuotes)},`);
    if (lang.rawQuotes)
      lines.push(`	rawQuotes: ${JSON.stringify(lang.rawQuotes)},`);
    if (lang.tripleQuotes) lines.push("	tripleQuotes: true,");
    if (lang.stringEscapes) lines.push("	stringEscapes: true,");
    if (lang.interpolation) {
      lines.push(
        `	interpolation: stringInterpolation{kind: ${GO_INTERP_NAMES[lang.interpolation.kind]}, quotes: ${JSON.stringify(lang.interpolation.quotes)}},`,
      );
    }
    if (lang.typeAfterArrow) lines.push("	typeAfterArrow: true,");
    if (lang.bangMacros) lines.push("	bangMacros: true,");
    if (lang.identStartExtra)
      lines.push(`	identStartExtra: ${JSON.stringify(lang.identStartExtra)},`);
    if (lang.identContExtra)
      lines.push(`	identContExtra: ${JSON.stringify(lang.identContExtra)},`);
    if (lang.prefixIdent) {
      const cont = lang.prefixIdent.contExtra
        ? `, contExtra: ${JSON.stringify(lang.prefixIdent.contExtra)}`
        : "";
      lines.push(
        `	prefixIdent: prefixIdentSpec{prefixes: ${JSON.stringify(lang.prefixIdent.prefixes)}${cont}},`,
      );
    }
    lines.push("}");
  }

  for (const lang of hookFree) {
    const id = pascalCase(lang.name);
    const fn = goFuncName(lang.name);
    lines.push(
      "",
      `var spec${id}Gram onceGrammar`,
      "",
      `// ${fn} returns the ${lang.name} grammar.`,
      `func ${fn}() *limn.Grammar {`,
      `	return spec${id}Gram.get(func() *limn.Grammar {`,
      `		return buildCodeGrammar(spec${id})`,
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

export function generateGo(): GeneratedFile[] {
  return [
    ["theme/theme.go", renderGoThemes()],
    ["lang/specs_gen.go", renderGoLangs()],
    ["lang/modal_gen.go", renderGoModal(goFuncName)],
    ["lang/lang_gen.go", renderGoRegistry()],
    ["cmd/limn/ext_gen.go", renderGoCLIExtensions()],
  ];
}
