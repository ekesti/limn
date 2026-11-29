package lang

import "github.com/ekesti/limn"

var (
	cGram, cppGram, csGram, glslGram onceGrammar
	rsGram, zigGram, phpGram         onceGrammar
)

func cPreprocessorHook(self func() *limn.Grammar) customHook {
	return customHook{
		leadBytes: "#",
		scan: func(src string, pos int, lineStart bool, e *limn.Emitter) int {
			if !lineStart {
				return 0
			}
			return scanCPreprocessor(src, pos, self(), e)
		},
	}
}

// C returns the C grammar.
func C() *limn.Grammar {
	return cGram.get(func() *limn.Grammar {
		return buildCodeGrammar(specC, cPreprocessorHook(C))
	})
}

// CPP returns the C++ grammar.
func CPP() *limn.Grammar {
	return cppGram.get(func() *limn.Grammar {
		return buildCodeGrammar(specCpp,
			cPreprocessorHook(CPP),
			customHook{leadBytes: "R", scan: tryCPPRawString},
		)
	})
}

// CSharp returns the C# grammar.
func CSharp() *limn.Grammar {
	return csGram.get(func() *limn.Grammar {
		return buildCodeGrammar(specCs, cPreprocessorHook(CSharp))
	})
}

// GLSL returns the GLSL shader grammar.
func GLSL() *limn.Grammar {
	return glslGram.get(func() *limn.Grammar {
		return buildCodeGrammar(specGlsl, cPreprocessorHook(GLSL))
	})
}

// Rust returns the Rust grammar.
func Rust() *limn.Grammar {
	return rsGram.get(func() *limn.Grammar {
		return buildCodeGrammar(specRs,
			customHook{leadBytes: "#", scan: tryRustCustom},
			customHook{leadBytes: "rbc", scan: tryRustString},
			customHook{leadBytes: "'", scan: scanRustLifetimeOrChar},
		)
	})
}

// Zig returns the Zig grammar.
func Zig() *limn.Grammar {
	return zigGram.get(func() *limn.Grammar {
		return buildCodeGrammar(specZig, customHook{leadBytes: "\\@", scan: tryZigCustom})
	})
}

// PHP returns the PHP grammar.
func PHP() *limn.Grammar {
	return phpGram.get(func() *limn.Grammar {
		return buildCodeGrammar(specPhp, customHook{leadBytes: "<?", scan: tryPHPTag})
	})
}
