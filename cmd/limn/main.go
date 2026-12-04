package main

import (
	"flag"
	"fmt"
	"io"
	"os"

	"github.com/ekesti/limn"
	"github.com/ekesti/limn/lang"
	"github.com/ekesti/limn/render"
	"github.com/ekesti/limn/theme"
)

func main() {
	var (
		langFlag    = flag.String("lang", "", "language name or alias (auto-detected if empty)")
		themeFlag   = flag.String("theme", "tokyo-night", "built-in theme name or path to JSON theme file")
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

	th, err := resolveTheme(*themeFlag)
	if err != nil {
		fmt.Fprintf(os.Stderr, "limn: %v\n", err)
		os.Exit(1)
	}

	var (
		srcBytes []byte
		filename string
	)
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
		wrapper := render.WrapperPre
		if *inlineFlag {
			wrapper = render.WrapperCode
		}
		r := render.NewHTML(render.HTMLOptions{
			Theme:       &th,
			Classes:     *classesFlag,
			Wrapper:     wrapper,
			LineNumbers: *lineNums,
		})
		err = r.WriteHighlight(os.Stdout, reg, src, language)
	} else {
		r := render.NewANSI(render.ANSIOptions{Theme: &th})
		err = r.WriteHighlight(os.Stdout, reg, src, language)
	}
	if err != nil {
		fmt.Fprintf(os.Stderr, "limn: %v\n", err)
		os.Exit(1)
	}
}
