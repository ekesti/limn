// Package theme provides built-in color palettes for limn.
//
// Themes are stored as pure static struct values with fixed-size Palette arrays
// and zero package init() functions, allowing Go's linker to dead-code-eliminate
// any themes a binary does not reference.
package theme

import "github.com/ekesti/limn"

// ColorScheme indicates whether a Theme targets light or dark backgrounds.
type ColorScheme string

const (
	SchemeLight ColorScheme = "light"
	SchemeDark  ColorScheme = "dark"
)

// Palette maps each TokenKind directly to a hex color string (e.g. "#ff79c6").
// Using a fixed-size array avoids map allocations and allows linker DCE of unused themes.
type Palette [limn.KindCount]string

// Theme describes a syntax highlighting color palette.
type Theme struct {
	Name    string
	Scheme  ColorScheme
	Bg      string
	Fg      string
	Numbers string
	Tokens  Palette
}
