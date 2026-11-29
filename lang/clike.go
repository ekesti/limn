package lang

import (
	"sync"

	"github.com/ekesti/limn"
	"github.com/ekesti/limn/internal/machine"
)

var (
	cOnce, cppOnce, csOnce, glslOnce sync.Once
	rsOnce, zigOnce, phpOnce         sync.Once
	cGram, cppGram, csGram, glslGram *limn.Grammar
	rsGram, zigGram, phpGram         *limn.Grammar
)

// C returns the C grammar.
func C() *limn.Grammar {
	cOnce.Do(func() {
		cGram = buildCodeGrammar(specC,
			machine.LineStartRule("#", func(src string, pos int, _ bool, e *limn.Emitter) machine.StepResult {
				return scanCPreprocessor(src, pos, cGram, e)
			}),
		)
	})
	return cGram
}

// CPP returns the C++ grammar.
func CPP() *limn.Grammar {
	cppOnce.Do(func() {
		cppGram = buildCodeGrammar(specCpp,
			machine.LineStartRule("#", func(src string, pos int, _ bool, e *limn.Emitter) machine.StepResult {
				return scanCPreprocessor(src, pos, cppGram, e)
			}),
			machine.CustomRule("R", tryCPPRawString),
		)
	})
	return cppGram
}

// CSharp returns the C# grammar.
func CSharp() *limn.Grammar {
	csOnce.Do(func() {
		csGram = buildCodeGrammar(specCs,
			machine.LineStartRule("#", func(src string, pos int, _ bool, e *limn.Emitter) machine.StepResult {
				return scanCPreprocessor(src, pos, csGram, e)
			}),
		)
	})
	return csGram
}

// GLSL returns the GLSL shader grammar.
func GLSL() *limn.Grammar {
	glslOnce.Do(func() {
		glslGram = buildCodeGrammar(specGlsl,
			machine.LineStartRule("#", func(src string, pos int, _ bool, e *limn.Emitter) machine.StepResult {
				return scanCPreprocessor(src, pos, glslGram, e)
			}),
		)
	})
	return glslGram
}

// Rust returns the Rust grammar.
func Rust() *limn.Grammar {
	rsOnce.Do(func() {
		rsGram = buildCodeGrammar(specRs,
			machine.CustomRule("#", tryRustCustom),
			machine.CustomRule("rbc", tryRustString),
			machine.CustomRule("'", scanRustLifetimeOrChar),
		)
	})
	return rsGram
}

// Zig returns the Zig grammar.
func Zig() *limn.Grammar {
	zigOnce.Do(func() {
		zigGram = buildCodeGrammar(specZig,
			machine.CustomRule("\\@", tryZigCustom),
		)
	})
	return zigGram
}

// PHP returns the PHP grammar.
func PHP() *limn.Grammar {
	phpOnce.Do(func() {
		phpGram = buildCodeGrammar(specPhp,
			machine.CustomRule("<?", tryPHPTag),
		)
	})
	return phpGram
}
