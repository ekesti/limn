# goldmarklimn

[`goldmark`](https://github.com/yuin/goldmark) fenced code block renderer for [`limn`](https://github.com/ekesti/limn).

## Install

```sh
go get github.com/ekesti/limn/integrations/go/goldmarklimn
```

## Usage

```go
package main

import (
	"bytes"
	"fmt"

	goldmarklimn "github.com/ekesti/limn/integrations/go/goldmarklimn"
	"github.com/ekesti/limn/render"
	"github.com/ekesti/limn/theme"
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
