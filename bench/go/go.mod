module github.com/ekesti/limn/bench/go

go 1.27

require (
	github.com/alecthomas/chroma/v2 v2.27.0
	github.com/ekesti/limn v0.0.0
)

require github.com/dlclark/regexp2/v2 v2.2.1 // indirect

replace github.com/ekesti/limn => ../..
