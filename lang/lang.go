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
			Astro(),
			Bash(),
			C(),
			CPP(),
			CSharp(),
			CSS(),
			Dart(),
			Diff(),
			Docker(),
			Go(),
			GraphQL(),
			HTML(),
			HTTP(),
			INI(),
			Java(),
			JS(),
			JSON(),
			JSX(),
			Kotlin(),
			Lua(),
			Make(),
			Markdown(),
			Nix(),
			PHP(),
			Plain(),
			Python(),
			Regex(),
			Ruby(),
			Rust(),
			SCSS(),
			SQL(),
			Svelte(),
			Swift(),
			TOML(),
			TS(),
			TSX(),
			Vue(),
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
