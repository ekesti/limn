// Package theme provides built-in color palettes for limn.
//
// Themes are stored as pure static struct values with fixed-size Palette arrays
// and zero package init() functions, allowing Go's linker to dead-code-eliminate
// any themes a binary does not reference.
package theme

import (
	"strings"

	"github.com/ekesti/limn"
)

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

// Default is the built-in light theme.
var Default = Theme{
	Name:    "default",
	Scheme:  SchemeLight,
	Bg:      "#ffffff",
	Fg:      "#111122",
	Numbers: "#999999",
	Tokens: Palette{
		limn.Keyword:     "#ee1166",
		limn.Type:        "#55aaff",
		limn.Constant:    "#33bbff",
		limn.Number:      "#ff6600",
		limn.String:      "#77dd88",
		limn.Escape:      "#ee1166",
		limn.Comment:     "#999999",
		limn.Func:        "#8844ff",
		limn.Variable:    "#ff4444",
		limn.Property:    "#ff6600",
		limn.Operator:    "#55aaff",
		limn.Punctuation: "#999999",
		limn.Section:     "#8844ff",
		limn.Inserted:    "#77dd88",
		limn.Deleted:     "#ff4444",
		limn.Error:       "#ee1166",
	},
}

// Dark is the built-in dark theme.
var Dark = Theme{
	Name:    "dark",
	Scheme:  SchemeDark,
	Bg:      "#1a1a1c",
	Fg:      "#f8f8f2",
	Numbers: "#7d828b",
	Tokens: Palette{
		limn.Keyword:     "#ff7cc6",
		limn.Type:        "#71d58a",
		limn.Constant:    "#71d58a",
		limn.Number:      "#b581fd",
		limn.String:      "#4dacfa",
		limn.Escape:      "#ff7cc6",
		limn.Comment:     "#7d828b",
		limn.Func:        "#71d58a",
		limn.Variable:    "#ff5261",
		limn.Property:    "#eab07c",
		limn.Operator:    "#80c6ff",
		limn.Punctuation: "#7d828b",
		limn.Section:     "#ff7cc6",
		limn.Inserted:    "#71d58a",
		limn.Deleted:     "#ff5261",
		limn.Error:       "#ff5261",
	},
}

// GitHubLight is GitHub's light default theme.
var GitHubLight = Theme{
	Name:    "github-light",
	Scheme:  SchemeLight,
	Bg:      "#ffffff",
	Fg:      "#1f2328",
	Numbers: "#6e7781",
	Tokens: Palette{
		limn.Keyword:     "#cf222e",
		limn.Type:        "#953800",
		limn.Constant:    "#0550ae",
		limn.Number:      "#0550ae",
		limn.String:      "#0a3069",
		limn.Escape:      "#cf222e",
		limn.Comment:     "#6e7781",
		limn.Func:        "#8250df",
		limn.Variable:    "#0550ae",
		limn.Property:    "#0550ae",
		limn.Operator:    "#cf222e",
		limn.Punctuation: "#57606a",
		limn.Section:     "#0550ae",
		limn.Inserted:    "#116329",
		limn.Deleted:     "#82071e",
		limn.Error:       "#82071e",
	},
}

// GitHubDark is GitHub's dark default theme.
var GitHubDark = Theme{
	Name:    "github-dark",
	Scheme:  SchemeDark,
	Bg:      "#0d1117",
	Fg:      "#e6edf3",
	Numbers: "#8b949e",
	Tokens: Palette{
		limn.Keyword:     "#ff7b72",
		limn.Type:        "#ffa657",
		limn.Constant:    "#79c0ff",
		limn.Number:      "#79c0ff",
		limn.String:      "#a5d6ff",
		limn.Escape:      "#ff7b72",
		limn.Comment:     "#8b949e",
		limn.Func:        "#d2a8ff",
		limn.Variable:    "#79c0ff",
		limn.Property:    "#79c0ff",
		limn.Operator:    "#ff7b72",
		limn.Punctuation: "#8b949e",
		limn.Section:     "#79c0ff",
		limn.Inserted:    "#7ee787",
		limn.Deleted:     "#ffa198",
		limn.Error:       "#ffa198",
	},
}

// GitHubDim is GitHub's dark dimmed theme.
var GitHubDim = Theme{
	Name:    "github-dim",
	Scheme:  SchemeDark,
	Bg:      "#22272e",
	Fg:      "#adbac7",
	Numbers: "#768390",
	Tokens: Palette{
		limn.Keyword:     "#f47067",
		limn.Type:        "#f69d50",
		limn.Constant:    "#6cb6ff",
		limn.Number:      "#6cb6ff",
		limn.String:      "#96d0ff",
		limn.Escape:      "#f47067",
		limn.Comment:     "#768390",
		limn.Func:        "#dcbdfb",
		limn.Variable:    "#6cb6ff",
		limn.Property:    "#6cb6ff",
		limn.Operator:    "#f47067",
		limn.Punctuation: "#768390",
		limn.Section:     "#6cb6ff",
		limn.Inserted:    "#8ddb8c",
		limn.Deleted:     "#ff938a",
		limn.Error:       "#ff938a",
	},
}

// CatppuccinLatte is the Catppuccin Latte light theme.
var CatppuccinLatte = Theme{
	Name:    "catppuccin-latte",
	Scheme:  SchemeLight,
	Bg:      "#eff1f5",
	Fg:      "#4c4f69",
	Numbers: "#7c7f93",
	Tokens: Palette{
		limn.Keyword:     "#8839ef",
		limn.Type:        "#df8e1d",
		limn.Constant:    "#fe640b",
		limn.Number:      "#fe640b",
		limn.String:      "#40a02b",
		limn.Escape:      "#ea76cb",
		limn.Comment:     "#7c7f93",
		limn.Func:        "#1e66f5",
		limn.Variable:    "#4c4f69",
		limn.Property:    "#1e66f5",
		limn.Operator:    "#179299",
		limn.Punctuation: "#7c7f93",
		limn.Section:     "#1e66f5",
		limn.Inserted:    "#40a02b",
		limn.Deleted:     "#d20f39",
		limn.Error:       "#d20f39",
	},
}

// CatppuccinMocha is the Catppuccin Mocha dark theme.
var CatppuccinMocha = Theme{
	Name:    "catppuccin-mocha",
	Scheme:  SchemeDark,
	Bg:      "#1e1e2e",
	Fg:      "#cdd6f4",
	Numbers: "#9399b2",
	Tokens: Palette{
		limn.Keyword:     "#cba6f7",
		limn.Type:        "#f9e2af",
		limn.Constant:    "#fab387",
		limn.Number:      "#fab387",
		limn.String:      "#a6e3a1",
		limn.Escape:      "#f5c2e7",
		limn.Comment:     "#9399b2",
		limn.Func:        "#89b4fa",
		limn.Variable:    "#cdd6f4",
		limn.Property:    "#89b4fa",
		limn.Operator:    "#94e2d5",
		limn.Punctuation: "#9399b2",
		limn.Section:     "#89b4fa",
		limn.Inserted:    "#a6e3a1",
		limn.Deleted:     "#f38ba8",
		limn.Error:       "#f38ba8",
	},
}

// EverforestLight is the Everforest Light Medium theme.
var EverforestLight = Theme{
	Name:    "everforest-light",
	Scheme:  SchemeLight,
	Bg:      "#fdf6e3",
	Fg:      "#5c6a72",
	Numbers: "#939f91",
	Tokens: Palette{
		limn.Keyword:     "#f85552",
		limn.Type:        "#3a94c5",
		limn.Constant:    "#df69ba",
		limn.Number:      "#df69ba",
		limn.String:      "#dfa000",
		limn.Escape:      "#f57d26",
		limn.Comment:     "#939f91",
		limn.Func:        "#8da101",
		limn.Variable:    "#35a77c",
		limn.Property:    "#35a77c",
		limn.Operator:    "#f57d26",
		limn.Punctuation: "#5c6a72",
		limn.Section:     "#f85552",
		limn.Inserted:    "#8da101",
		limn.Deleted:     "#f85552",
		limn.Error:       "#f85552",
	},
}

// EverforestDark is the Everforest Dark Medium theme.
var EverforestDark = Theme{
	Name:    "everforest-dark",
	Scheme:  SchemeDark,
	Bg:      "#2d353b",
	Fg:      "#d3c6aa",
	Numbers: "#859289",
	Tokens: Palette{
		limn.Keyword:     "#e67e80",
		limn.Type:        "#7fbbb3",
		limn.Constant:    "#d699b6",
		limn.Number:      "#d699b6",
		limn.String:      "#dbbc7f",
		limn.Escape:      "#e69875",
		limn.Comment:     "#859289",
		limn.Func:        "#a7c080",
		limn.Variable:    "#83c092",
		limn.Property:    "#83c092",
		limn.Operator:    "#e69875",
		limn.Punctuation: "#d3c6aa",
		limn.Section:     "#e67e80",
		limn.Inserted:    "#a7c080",
		limn.Deleted:     "#e67e80",
		limn.Error:       "#e67e80",
	},
}

// GruvboxLight is the Gruvbox Light theme.
var GruvboxLight = Theme{
	Name:    "gruvbox-light",
	Scheme:  SchemeLight,
	Bg:      "#fbf1c7",
	Fg:      "#3c3836",
	Numbers: "#928374",
	Tokens: Palette{
		limn.Keyword:     "#9d0006",
		limn.Type:        "#b57614",
		limn.Constant:    "#8f3f71",
		limn.Number:      "#8f3f71",
		limn.String:      "#79740e",
		limn.Escape:      "#af3a03",
		limn.Comment:     "#928374",
		limn.Func:        "#79740e",
		limn.Variable:    "#076678",
		limn.Property:    "#076678",
		limn.Operator:    "#3c3836",
		limn.Punctuation: "#3c3836",
		limn.Section:     "#af3a03",
		limn.Inserted:    "#79740e",
		limn.Deleted:     "#9d0006",
		limn.Error:       "#9d0006",
	},
}

// GruvboxDark is the Gruvbox Dark theme.
var GruvboxDark = Theme{
	Name:    "gruvbox-dark",
	Scheme:  SchemeDark,
	Bg:      "#282828",
	Fg:      "#ebdbb2",
	Numbers: "#928374",
	Tokens: Palette{
		limn.Keyword:     "#fb4934",
		limn.Type:        "#fabd2f",
		limn.Constant:    "#d3869b",
		limn.Number:      "#d3869b",
		limn.String:      "#b8bb26",
		limn.Escape:      "#fe8019",
		limn.Comment:     "#928374",
		limn.Func:        "#b8bb26",
		limn.Variable:    "#83a598",
		limn.Property:    "#83a598",
		limn.Operator:    "#ebdbb2",
		limn.Punctuation: "#ebdbb2",
		limn.Section:     "#fe8019",
		limn.Inserted:    "#b8bb26",
		limn.Deleted:     "#fb4934",
		limn.Error:       "#fb4934",
	},
}

// SolarizedLight is the Solarized Light theme.
var SolarizedLight = Theme{
	Name:    "solarized-light",
	Scheme:  SchemeLight,
	Bg:      "#fdf6e3",
	Fg:      "#657b83",
	Numbers: "#93a1a1",
	Tokens: Palette{
		limn.Keyword:     "#859900",
		limn.Type:        "#b58900",
		limn.Constant:    "#2aa198",
		limn.Number:      "#2aa198",
		limn.String:      "#2aa198",
		limn.Escape:      "#cb4b16",
		limn.Comment:     "#93a1a1",
		limn.Func:        "#268bd2",
		limn.Variable:    "#268bd2",
		limn.Property:    "#268bd2",
		limn.Operator:    "#859900",
		limn.Punctuation: "#657b83",
		limn.Section:     "#268bd2",
		limn.Inserted:    "#859900",
		limn.Deleted:     "#dc322f",
		limn.Error:       "#dc322f",
	},
}

// SolarizedDark is the Solarized Dark theme.
var SolarizedDark = Theme{
	Name:    "solarized-dark",
	Scheme:  SchemeDark,
	Bg:      "#002b36",
	Fg:      "#839496",
	Numbers: "#586e75",
	Tokens: Palette{
		limn.Keyword:     "#859900",
		limn.Type:        "#b58900",
		limn.Constant:    "#2aa198",
		limn.Number:      "#2aa198",
		limn.String:      "#2aa198",
		limn.Escape:      "#cb4b16",
		limn.Comment:     "#586e75",
		limn.Func:        "#268bd2",
		limn.Variable:    "#268bd2",
		limn.Property:    "#268bd2",
		limn.Operator:    "#859900",
		limn.Punctuation: "#839496",
		limn.Section:     "#268bd2",
		limn.Inserted:    "#859900",
		limn.Deleted:     "#dc322f",
		limn.Error:       "#dc322f",
	},
}

// GeistLight is the Geist Light theme.
var GeistLight = Theme{
	Name:    "geist-light",
	Scheme:  SchemeLight,
	Bg:      "#ffffff",
	Fg:      "#171717",
	Numbers: "#a8a8a8",
	Tokens: Palette{
		limn.Keyword:     "#bd2864",
		limn.Type:        "#7c00c7",
		limn.Constant:    "#006bff",
		limn.Number:      "#006bff",
		limn.String:      "#107d32",
		limn.Escape:      "#bd2864",
		limn.Comment:     "#666666",
		limn.Func:        "#7c00c7",
		limn.Variable:    "#006bff",
		limn.Property:    "#006bff",
		limn.Operator:    "#bd2864",
		limn.Punctuation: "#666666",
		limn.Section:     "#006bff",
		limn.Inserted:    "#107d32",
		limn.Deleted:     "#fc0035",
		limn.Error:       "#fc0035",
	},
}

// GeistDark is the Geist Dark theme.
var GeistDark = Theme{
	Name:    "geist-dark",
	Scheme:  SchemeDark,
	Bg:      "#0a0a0a",
	Fg:      "#ededed",
	Numbers: "#878787",
	Tokens: Palette{
		limn.Keyword:     "#f12b82",
		limn.Type:        "#c472fb",
		limn.Constant:    "#006efe",
		limn.Number:      "#006efe",
		limn.String:      "#00ca50",
		limn.Escape:      "#f12b82",
		limn.Comment:     "#a1a1a1",
		limn.Func:        "#c472fb",
		limn.Variable:    "#006efe",
		limn.Property:    "#006efe",
		limn.Operator:    "#f12b82",
		limn.Punctuation: "#a1a1a1",
		limn.Section:     "#006efe",
		limn.Inserted:    "#00ca50",
		limn.Deleted:     "#f13242",
		limn.Error:       "#f13242",
	},
}

// VSCodeLight is the VS Code Light Modern theme.
var VSCodeLight = Theme{
	Name:    "vscode-light-modern",
	Scheme:  SchemeLight,
	Bg:      "#ffffff",
	Fg:      "#3b3b3b",
	Numbers: "#008000",
	Tokens: Palette{
		limn.Keyword:     "#af00db",
		limn.Type:        "#267f99",
		limn.Constant:    "#0000ff",
		limn.Number:      "#098658",
		limn.String:      "#a31515",
		limn.Escape:      "#ee0000",
		limn.Comment:     "#008000",
		limn.Func:        "#795e26",
		limn.Variable:    "#001080",
		limn.Property:    "#001080",
		limn.Operator:    "#000000",
		limn.Punctuation: "#3b3b3b",
		limn.Section:     "#800000",
		limn.Inserted:    "#098658",
		limn.Deleted:     "#cd3131",
		limn.Error:       "#cd3131",
	},
}

// VSCodeDark is the VS Code Dark Modern theme.
var VSCodeDark = Theme{
	Name:    "vscode-dark-modern",
	Scheme:  SchemeDark,
	Bg:      "#1f1f1f",
	Fg:      "#cccccc",
	Numbers: "#6a9955",
	Tokens: Palette{
		limn.Keyword:     "#c586c0",
		limn.Type:        "#4ec9b0",
		limn.Constant:    "#569cd6",
		limn.Number:      "#b5cea8",
		limn.String:      "#ce9178",
		limn.Escape:      "#d7ba7d",
		limn.Comment:     "#6a9955",
		limn.Func:        "#dcdcaa",
		limn.Variable:    "#9cdcfe",
		limn.Property:    "#9cdcfe",
		limn.Operator:    "#d4d4d4",
		limn.Punctuation: "#cccccc",
		limn.Section:     "#569cd6",
		limn.Inserted:    "#b5cea8",
		limn.Deleted:     "#f44747",
		limn.Error:       "#f44747",
	},
}

// TokyoNight is the Tokyo Night theme.
var TokyoNight = Theme{
	Name:    "tokyo-night",
	Scheme:  SchemeDark,
	Bg:      "#1a1b26",
	Fg:      "#a9b1d6",
	Numbers: "#51597d",
	Tokens: Palette{
		limn.Keyword:     "#bb9af7",
		limn.Type:        "#0db9d7",
		limn.Constant:    "#ff9e64",
		limn.Number:      "#ff9e64",
		limn.String:      "#9ece6a",
		limn.Escape:      "#89ddff",
		limn.Comment:     "#51597d",
		limn.Func:        "#7aa2f7",
		limn.Variable:    "#c0caf5",
		limn.Property:    "#73daca",
		limn.Operator:    "#89ddff",
		limn.Punctuation: "#9abdf5",
		limn.Section:     "#f7768e",
		limn.Inserted:    "#449dab",
		limn.Deleted:     "#914c54",
		limn.Error:       "#ff5370",
	},
}

// Nord is the Nord theme.
var Nord = Theme{
	Name:    "nord",
	Scheme:  SchemeDark,
	Bg:      "#2e3440",
	Fg:      "#d8dee9",
	Numbers: "#616e88",
	Tokens: Palette{
		limn.Keyword:     "#81a1c1",
		limn.Type:        "#8fbcbb",
		limn.Constant:    "#81a1c1",
		limn.Number:      "#b48ead",
		limn.String:      "#a3be8c",
		limn.Escape:      "#ebcb8b",
		limn.Comment:     "#616e88",
		limn.Func:        "#88c0d0",
		limn.Variable:    "#d8dee9",
		limn.Property:    "#88c0d0",
		limn.Operator:    "#81a1c1",
		limn.Punctuation: "#eceff4",
		limn.Section:     "#81a1c1",
		limn.Inserted:    "#a3be8c",
		limn.Deleted:     "#bf616a",
		limn.Error:       "#bf616a",
	},
}

// Dracula is the Dracula theme.
var Dracula = Theme{
	Name:    "dracula",
	Scheme:  SchemeDark,
	Bg:      "#282a36",
	Fg:      "#f8f8f2",
	Numbers: "#6272a4",
	Tokens: Palette{
		limn.Keyword:     "#ff79c6",
		limn.Type:        "#8be9fd",
		limn.Constant:    "#bd93f9",
		limn.Number:      "#bd93f9",
		limn.String:      "#f1fa8c",
		limn.Escape:      "#ff79c6",
		limn.Comment:     "#6272a4",
		limn.Func:        "#50fa7b",
		limn.Variable:    "#f8f8f2",
		limn.Property:    "#50fa7b",
		limn.Operator:    "#ff79c6",
		limn.Punctuation: "#f8f8f2",
		limn.Section:     "#ff79c6",
		limn.Inserted:    "#50fa7b",
		limn.Deleted:     "#ff5555",
		limn.Error:       "#ff5555",
	},
}

// Monokai is the Monokai theme.
var Monokai = Theme{
	Name:    "monokai",
	Scheme:  SchemeDark,
	Bg:      "#272822",
	Fg:      "#f8f8f2",
	Numbers: "#75715e",
	Tokens: Palette{
		limn.Keyword:     "#f92672",
		limn.Type:        "#66d9ef",
		limn.Constant:    "#ae81ff",
		limn.Number:      "#ae81ff",
		limn.String:      "#e6db74",
		limn.Escape:      "#ae81ff",
		limn.Comment:     "#75715e",
		limn.Func:        "#a6e22e",
		limn.Variable:    "#f8f8f2",
		limn.Property:    "#a6e22e",
		limn.Operator:    "#f92672",
		limn.Punctuation: "#f8f8f2",
		limn.Section:     "#f92672",
		limn.Inserted:    "#a6e22e",
		limn.Deleted:     "#f92672",
		limn.Error:       "#f92672",
	},
}

// OneLight is the Atom One Light theme.
var OneLight = Theme{
	Name:    "one-light",
	Scheme:  SchemeLight,
	Bg:      "#fafafa",
	Fg:      "#383a42",
	Numbers: "#a0a1a7",
	Tokens: Palette{
		limn.Keyword:     "#a626a4",
		limn.Type:        "#c18401",
		limn.Constant:    "#986801",
		limn.Number:      "#986801",
		limn.String:      "#50a14f",
		limn.Escape:      "#0184bc",
		limn.Comment:     "#a0a1a7",
		limn.Func:        "#4078f2",
		limn.Variable:    "#e45649",
		limn.Property:    "#e45649",
		limn.Operator:    "#383a42",
		limn.Punctuation: "#383a42",
		limn.Section:     "#e45649",
		limn.Inserted:    "#50a14f",
		limn.Deleted:     "#e45649",
		limn.Error:       "#e45649",
	},
}

// AtomDark is the Atom One Dark theme.
var AtomDark = Theme{
	Name:    "atom-dark",
	Scheme:  SchemeDark,
	Bg:      "#161b22",
	Fg:      "#abb2bf",
	Numbers: "#76839a",
	Tokens: Palette{
		limn.Keyword:     "#c678dd",
		limn.Type:        "#e5c07b",
		limn.Constant:    "#d19a66",
		limn.Number:      "#d19a66",
		limn.String:      "#98c379",
		limn.Escape:      "#56b6c2",
		limn.Comment:     "#76839a",
		limn.Func:        "#61afef",
		limn.Variable:    "#e06c75",
		limn.Property:    "#e06c75",
		limn.Operator:    "#c678dd",
		limn.Punctuation: "#abb2bf",
		limn.Section:     "#c678dd",
		limn.Inserted:    "#98c379",
		limn.Deleted:     "#e06c75",
		limn.Error:       "#e06c75",
	},
}

// NightOwl is the Night Owl theme.
var NightOwl = Theme{
	Name:    "night-owl",
	Scheme:  SchemeDark,
	Bg:      "#011627",
	Fg:      "#d6deeb",
	Numbers: "#637777",
	Tokens: Palette{
		limn.Keyword:     "#c792ea",
		limn.Type:        "#ffcb8b",
		limn.Constant:    "#ff5874",
		limn.Number:      "#f78c6c",
		limn.String:      "#ecc48d",
		limn.Escape:      "#f78c6c",
		limn.Comment:     "#637777",
		limn.Func:        "#82aaff",
		limn.Variable:    "#c5e478",
		limn.Property:    "#80cbc4",
		limn.Operator:    "#7fdbca",
		limn.Punctuation: "#d6deeb",
		limn.Section:     "#caece6",
		limn.Inserted:    "#c5e478",
		limn.Deleted:     "#ef5350",
		limn.Error:       "#ef5350",
	},
}

// Vesper is the Vesper theme.
var Vesper = Theme{
	Name:    "vesper",
	Scheme:  SchemeDark,
	Bg:      "#101010",
	Fg:      "#ffffff",
	Numbers: "#505050",
	Tokens: Palette{
		limn.Keyword:     "#a0a0a0",
		limn.Type:        "#ffc799",
		limn.Constant:    "#ffc799",
		limn.Number:      "#ffc799",
		limn.String:      "#99ffe4",
		limn.Escape:      "#ffc799",
		limn.Comment:     "#575757",
		limn.Func:        "#ffc799",
		limn.Variable:    "#ffffff",
		limn.Property:    "#ffffff",
		limn.Operator:    "#a0a0a0",
		limn.Punctuation: "#a0a0a0",
		limn.Section:     "#ffc799",
		limn.Inserted:    "#99ffe4",
		limn.Deleted:     "#ff8080",
		limn.Error:       "#ff8080",
	},
}

// ByName looks up a built-in theme by name (case-insensitive).
func ByName(name string) (Theme, bool) {
	switch strings.ToLower(strings.TrimSpace(name)) {
	case "default":
		return Default, true
	case "dark":
		return Dark, true
	case "github-light":
		return GitHubLight, true
	case "github-dark":
		return GitHubDark, true
	case "github-dim":
		return GitHubDim, true
	case "catppuccin-latte":
		return CatppuccinLatte, true
	case "catppuccin-mocha":
		return CatppuccinMocha, true
	case "everforest-light":
		return EverforestLight, true
	case "everforest-dark":
		return EverforestDark, true
	case "gruvbox-light":
		return GruvboxLight, true
	case "gruvbox-dark":
		return GruvboxDark, true
	case "solarized-light":
		return SolarizedLight, true
	case "solarized-dark":
		return SolarizedDark, true
	case "geist-light":
		return GeistLight, true
	case "geist-dark":
		return GeistDark, true
	case "vscode-light-modern":
		return VSCodeLight, true
	case "vscode-dark-modern":
		return VSCodeDark, true
	case "tokyo-night":
		return TokyoNight, true
	case "nord":
		return Nord, true
	case "dracula":
		return Dracula, true
	case "monokai":
		return Monokai, true
	case "one-light":
		return OneLight, true
	case "atom-dark":
		return AtomDark, true
	case "night-owl":
		return NightOwl, true
	case "vesper":
		return Vesper, true
	default:
		return Theme{}, false
	}
}

// Names returns all built-in theme names in sorted order.
func Names() []string {
	return []string{
		"atom-dark",
		"catppuccin-latte",
		"catppuccin-mocha",
		"dark",
		"default",
		"dracula",
		"everforest-dark",
		"everforest-light",
		"geist-dark",
		"geist-light",
		"github-dark",
		"github-dim",
		"github-light",
		"gruvbox-dark",
		"gruvbox-light",
		"monokai",
		"night-owl",
		"nord",
		"one-light",
		"solarized-dark",
		"solarized-light",
		"tokyo-night",
		"vesper",
		"vscode-dark-modern",
		"vscode-light-modern",
	}
}
