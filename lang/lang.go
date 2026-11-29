// Package lang provides built-in language grammars for limn.
//
// There are no package init() functions: callers importing only specific
// language functions (e.g. lang.Go()) allow Go's linker to dead-code-eliminate
// all unused grammars.
package lang

import (
	"sync"

	"github.com/ekesti/limn"
)

var (
	allOnce sync.Once
	allReg  *limn.Registry
)

// All returns an immutable Registry containing every built-in language and alias.
func All() *limn.Registry {
	allOnce.Do(func() {
		allReg = limn.NewRegistry(
			Asm(),
			Astro(),
			Bash(),
			Bat(),
			C(),
			CMake(),
			CPP(),
			CSharp(),
			CSS(),
			Dart(),
			Diff(),
			Docker(),
			Gleam(),
			GLSL(),
			Go(),
			GraphQL(),
			Groovy(),
			HCL(),
			HTML(),
			HTTP(),
			INI(),
			Java(),
			JS(),
			JSON(),
			JSX(),
			Kotlin(),
			Log(),
			Lua(),
			Make(),
			Markdown(),
			Mermaid(),
			Nginx(),
			Nix(),
			PHP(),
			Plain(),
			PowerShell(),
			Prisma(),
			Proto(),
			Python(),
			R(),
			Regex(),
			Ruby(),
			Rust(),
			Scala(),
			SCSS(),
			Solidity(),
			SQL(),
			Svelte(),
			Swift(),
			Tex(),
			TOML(),
			TS(),
			TSX(),
			Typst(),
			Vue(),
			WGSL(),
			XML(),
			YAML(),
			Zig(),
		)
	})
	return allReg
}

// Names returns sorted canonical names of all built-in languages.
func Names() []string {
	return All().Names()
}
