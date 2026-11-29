package lang

import (
	"sync"

	"github.com/ekesti/limn"
	"github.com/ekesti/limn/internal/machine"
)

var (
	goOnce, cOnce, cppOnce, csOnce sync.Once
	javaOnce, ktOnce, swiftOnce    sync.Once
	rsOnce, zigOnce, dartOnce      sync.Once
	phpOnce, sqlOnce               sync.Once
	scalaOnce, groovyOnce          sync.Once
	glslOnce, wgslOnce             sync.Once
	solidityOnce, gleamOnce        sync.Once
	goGram, cGram, cppGram, csGram *limn.Grammar
	javaGram, ktGram, swiftGram    *limn.Grammar
	rsGram, zigGram, dartGram      *limn.Grammar
	phpGram, sqlGram               *limn.Grammar
	scalaGram, groovyGram          *limn.Grammar
	glslGram, wgslGram             *limn.Grammar
	solidityGram, gleamGram        *limn.Grammar
)

// Go returns the Go grammar.
func Go() *limn.Grammar {
	goOnce.Do(func() {
		goGram = buildCodeGrammar(specGo)
	})
	return goGram
}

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

// Java returns the Java grammar.
func Java() *limn.Grammar {
	javaOnce.Do(func() {
		javaGram = buildCodeGrammar(specJava)
	})
	return javaGram
}

// Kotlin returns the Kotlin grammar.
func Kotlin() *limn.Grammar {
	ktOnce.Do(func() {
		ktGram = buildCodeGrammar(specKt)
	})
	return ktGram
}

// Swift returns the Swift grammar.
func Swift() *limn.Grammar {
	swiftOnce.Do(func() {
		swiftGram = buildCodeGrammar(specSwift)
	})
	return swiftGram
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

// Dart returns the Dart grammar.
func Dart() *limn.Grammar {
	dartOnce.Do(func() {
		dartGram = buildCodeGrammar(specDart)
	})
	return dartGram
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

// SQL returns the SQL grammar.
func SQL() *limn.Grammar {
	sqlOnce.Do(func() {
		sqlGram = buildCodeGrammar(specSql)
	})
	return sqlGram
}

// Scala returns the Scala grammar.
func Scala() *limn.Grammar {
	scalaOnce.Do(func() {
		scalaGram = buildCodeGrammar(specScala)
	})
	return scalaGram
}

// Groovy returns the Groovy grammar.
func Groovy() *limn.Grammar {
	groovyOnce.Do(func() {
		groovyGram = buildCodeGrammar(specGroovy)
	})
	return groovyGram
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

// WGSL returns the WebGPU Shading Language grammar.
func WGSL() *limn.Grammar {
	wgslOnce.Do(func() {
		wgslGram = buildCodeGrammar(specWgsl)
	})
	return wgslGram
}

// Solidity returns the Solidity grammar.
func Solidity() *limn.Grammar {
	solidityOnce.Do(func() {
		solidityGram = buildCodeGrammar(specSolidity)
	})
	return solidityGram
}

// Gleam returns the Gleam grammar.
func Gleam() *limn.Grammar {
	gleamOnce.Do(func() {
		gleamGram = buildCodeGrammar(specGleam)
	})
	return gleamGram
}
