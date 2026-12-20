# goldmarklimn

[`goldmark`](https://github.com/yuin/goldmark) fenced code block renderer for [`limn`](https://github.com/ekesti/limn).

## Install

```sh
go get ekesti.dev/limn/integrations/go/goldmarklimn
```

## Usage

```go
package main

import (
	"bytes"
	"fmt"

	goldmarklimn "ekesti.dev/limn/integrations/go/goldmarklimn"
	"ekesti.dev/limn/render"
	"ekesti.dev/limn/theme"
	"github.com/yuin/goldmark"
)

func main() {
	md := goldmark.New(
		goldmark.WithExtensions(
			goldmarklimn.New(goldmarklimn.Options{
				HTML: render.HTMLOptions{
					Theme:       &theme.TokyoNight,
					LineNumbers: true,
				},
				AutoDetect: true,
			}),
		),
	)

	var out bytes.Buffer
	_ = md.Convert([]byte("```go\npackage main\nfunc main() {}\n```\n"), &out)
	fmt.Print(out.String())
}
```

See [`docs/integrations.md`](https://github.com/ekesti/limn/blob/main/docs/integrations.md) for custom registries, CSS-class output, and priority options.
