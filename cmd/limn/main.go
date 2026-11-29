package main

import (
	"flag"
	"fmt"
	"io"
	"os"
	"path/filepath"
	"strings"

	"github.com/ekesti/limn"
	"github.com/ekesti/limn/lang"
	"github.com/ekesti/limn/render"
	"github.com/ekesti/limn/theme"
)

func main() {
	var (
		langFlag    = flag.String("lang", "", "language name or alias (auto-detected if empty)")
		themeFlag   = flag.String("theme", "tokyo-night", "color theme name")
		htmlFlag    = flag.Bool("html", false, "output HTML instead of ANSI")
		classesFlag = flag.Bool("classes", false, "emit CSS class names instead of inline styles in HTML mode")
		inlineFlag  = flag.Bool("inline", false, "render inline <code> in HTML mode")
		lineNums    = flag.Bool("line-numbers", true, "include line numbers in multiline HTML mode")
		listLangs   = flag.Bool("list-langs", false, "list supported languages")
		listThemes  = flag.Bool("list-themes", false, "list built-in themes")
	)
	flag.Parse()

	reg := lang.All()
	if *listLangs {
		for _, name := range reg.Names() {
			fmt.Println(name)
		}
		return
	}
	if *listThemes {
		for _, name := range theme.Names() {
			fmt.Println(name)
		}
		return
	}

	th, ok := theme.ByName(*themeFlag)
	if !ok {
		fmt.Fprintf(os.Stderr, "limn: unknown theme %q\n", *themeFlag)
		os.Exit(1)
	}

	var srcBytes []byte
	var err error
	var filename string
	if flag.NArg() > 0 {
		filename = flag.Arg(0)
		srcBytes, err = os.ReadFile(filename)
	} else {
		srcBytes, err = io.ReadAll(os.Stdin)
	}
	if err != nil {
		fmt.Fprintf(os.Stderr, "limn: %v\n", err)
		os.Exit(1)
	}
	src := string(srcBytes)

	language := *langFlag
	if language == "" && filename != "" {
		language = langFromFilename(filename)
	}
	if language == "" {
		language = limn.Detect(src)
	}

	if *htmlFlag {
		err = render.WriteHTML(os.Stdout, reg, src, render.HTMLOptions{
			Lang:        language,
			Theme:       &th,
			Classes:     *classesFlag,
			Inline:      *inlineFlag,
			LineNumbers: lineNums,
		})
	} else {
		err = render.WriteANSI(os.Stdout, reg, src, language, th)
	}
	if err != nil {
		fmt.Fprintf(os.Stderr, "limn: %v\n", err)
		os.Exit(1)
	}
}

func langFromFilename(name string) string {
	base := strings.ToLower(filepath.Base(name))
	switch base {
	case "dockerfile":
		return "docker"
	case "makefile", "gnumakefile":
		return "make"
	case "cmakelists.txt":
		return "cmake"
	}
	ext := strings.TrimPrefix(strings.ToLower(filepath.Ext(base)), ".")
	switch ext {
	case "go", "js", "mjs", "cjs", "ts", "mts", "cts", "jsx", "tsx",
		"py", "rs", "c", "h", "cpp", "cc", "cxx", "hpp", "cs",
		"java", "kt", "kts", "swift", "zig", "dart", "php", "sql",
		"rb", "lua", "nix", "r",
		"scala", "sc", "groovy", "gradle", "glsl", "vert", "frag", "wgsl", "sol", "gleam",
		"json", "jsonc", "json5", "yaml", "yml",
		"toml", "ini", "conf", "env", "graphql", "gql",
		"proto", "hcl", "tf", "prisma", "cmake", "nginx",
		"html", "htm", "xml", "svg", "css", "scss", "sass", "less",
		"vue", "svelte", "astro", "md", "markdown", "tex", "latex", "typ", "typst", "mermaid", "mmd",
		"sh", "bash", "zsh", "fish", "ps1", "pwsh", "bat", "cmd", "asm", "s", "nasm",
		"diff", "patch", "http", "log":
		return ext
	}
	return ""
}
