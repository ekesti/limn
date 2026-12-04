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

// Style is a bitmask of font style modifiers applied to a token kind.
type Style uint8

const (
	StyleBold Style = 1 << iota
	StyleItalic
	StyleUnderline
)

// Palette maps each TokenKind directly to a hex color string (e.g. "#ff79c6").
// Using a fixed-size array avoids map allocations and allows linker DCE of unused themes.
type Palette [limn.KindCount]string

// StylePalette maps each TokenKind directly to its font style bitmask.
type StylePalette [limn.KindCount]Style

// Theme describes a syntax highlighting color palette and per-token font styles.
type Theme struct {
	Name    string
	Scheme  ColorScheme
	Bg      string
	Fg      string
	Numbers string
	Tokens  Palette
	Styles  StylePalette
}

// With returns a copy of t with the color for kind replaced by hex.
func (t Theme) With(kind limn.TokenKind, hex string) Theme {
	if kind > limn.Plain && int(kind) < limn.KindCount {
		t.Tokens[kind] = hex
	}
	return t
}

// WithTokens returns a copy of t with every non-empty slot in overrides applied.
func (t Theme) WithTokens(overrides Palette) Theme {
	for k := limn.TokenKind(1); k < limn.TokenKind(limn.KindCount); k++ {
		if overrides[k] != "" {
			t.Tokens[k] = overrides[k]
		}
	}
	return t
}

// WithStyle returns a copy of t with the font style for kind set to style.
func (t Theme) WithStyle(kind limn.TokenKind, style Style) Theme {
	if kind > limn.Plain && int(kind) < limn.KindCount {
		t.Styles[kind] = style
	}
	return t
}
