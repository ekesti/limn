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
			Lang:            language,
			Theme:           &th,
			Classes:         *classesFlag,
			Inline:          *inlineFlag,
			HideLineNumbers: !*lineNums,
		})
	} else {
		err = render.WriteANSI(os.Stdout, reg, src, language, &th)
	}
	if err != nil {
		fmt.Fprintf(os.Stderr, "limn: %v\n", err)
		os.Exit(1)
	}
}
