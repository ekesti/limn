import { TOKEN_KIND_ID } from "../ir.ts";
import {
  DETECT_BIAS,
  DETECT_ENTRIES,
  DETECT_FEATS,
  DETECT_LANGS,
  DETECT_MAX_BYTES,
  DETECT_PREFIXES,
  DETECT_SHEBANGS,
} from "../detect.ts";
import { ALL_LANGS } from "../grammars.ts";
import { THEMES, TOKEN_KEYS, type TokenKey } from "../../../themes/index.ts";
import { type EncodedBundle, escapeByteStr } from "../bytecode/encode.ts";
import {
  camelCase,
  encodeEntryChunks,
  type GeneratedFile,
  HEADER,
  pascalCase,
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
    const tokCol = Math.max(...TOKEN_KEYS.map((k) => GO_TOKEN_NAMES[k].length)) + 1;
    for (const key of TOKEN_KEYS) {
      lines.push(
        `		${(GO_TOKEN_NAMES[key] + ":").padEnd(tokCol)} ${JSON.stringify(th.tokens[key])},`,
      );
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
    const col = Math.max(...fields.map(([k]) => k.length)) + 1;
    for (const [k, v] of fields) {
      lines.push(`	${(k + ":").padEnd(col)} ${v}`);
    }
  };

  for (const pool of pools) {
    const id = `pool${pascalCase(pool.id)}`;
    lines.push("", `var ${id} = vm.Pool{`);
    const fields: Array<readonly [string, string]> = [];
    if (pool.strings.length) {
      fields.push([
        "Strings",
        `[]string{${pool.strings.map((s) => escapeByteStr(s)).join(", ")}},`,
      ]);
    }
    if (pool.masks.length) {
      fields.push([
        "Masks",
        `[]string{${pool.masks.map((m) => escapeByteStr(m)).join(", ")}},`,
      ]);
    }
    if (pool.patCode.length) {
      fields.push(["PatCode", `[]byte{${pool.patCode.join(", ")}},`]);
    }
    if (pool.ruleCode.length) {
      fields.push(["RuleCode", `[]byte{${pool.ruleCode.join(", ")}},`]);
    }
    if (fields.length) pushAligned(fields);
    lines.push("}");
  }

  for (const enc of encodedLangs) {
    if (enc.baseLang) continue;
    const { spec, poolId, code } = enc;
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
      ["Code", `[]byte{${code.join(", ")}},`],
    ];

    if (spec.tables.length) {
      pushAligned(pre);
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
      pushAligned(post);
    } else {
      pushAligned([...pre, ...post]);
    }
    lines.push("}");
  }

  for (const { spec, baseLang, startMode, embeds } of encodedLangs) {
    const p = pascalCase(spec.name);
    const srcSpec = baseLang ? `spec${pascalCase(baseLang)}` : `spec${p}`;
    const body =
      baseLang || embeds.length
        ? [
            `		s := ${srcSpec}`,
            ...(baseLang
              ? [
                  `		s.Name = ${JSON.stringify(spec.name)}`,
                  ...(startMode ? [`		s.StartMode = ${startMode}`] : []),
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
  return lines.join("\n") + "\n";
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
  return lines.join("\n") + "\n";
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
    "const detectEntries = \"\" +",
  ];
  const entryChunks = encodeEntryChunks(DETECT_ENTRIES, 64);
  for (let i = 0; i < entryChunks.length; i++) {
    const suffix = i + 1 < entryChunks.length ? " +" : "";
    lines.push(`	"${entryChunks[i]!}"${suffix}`);
  }
  const pushNumArr = (decl: string, nums: readonly number[], perLine: number): void => {
    lines.push("", `${decl}{`);
    for (let i = 0; i < nums.length; i += perLine) {
      lines.push(`	${nums.slice(i, i + perLine).join(", ")},`);
    }
    lines.push("}");
  };
  pushNumArr(
    `var detectFeatHash = [${DETECT_FEATS.length}]uint32`,
    DETECT_FEATS.map((f) => f.hash),
    12,
  );
  pushNumArr(
    `var detectFeatOff = [${DETECT_FEATS.length}]uint16`,
    DETECT_FEATS.map((f) => f.off),
    24,
  );
  pushNumArr(
    `var detectFeatCnt = [${DETECT_FEATS.length}]uint8`,
    DETECT_FEATS.map((f) => f.cnt),
    32,
  );
  return lines.join("\n") + "\n";
}

export function generateGo(bundle: EncodedBundle): GeneratedFile[] {
  return [
    ["theme/themes_gen.go", renderGoThemes()],
    ["lang/grammars_gen.go", renderGoGrammars(bundle)],
    ["lang/lang_gen.go", renderGoRegistry()],
    ["cmd/limn/ext_gen.go", renderGoCLIExtensions()],
    ["detect_gen.go", renderGoDetect()],
  ];
}
