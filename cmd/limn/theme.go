package main

import (
	"encoding/json"
	"fmt"
	"os"
	"strings"

	"github.com/ekesti/limn"
	"github.com/ekesti/limn/theme"
)

type jsonTokenSpec struct {
	hasColor  bool
	color     string
	bold      *bool
	italic    *bool
	underline *bool
}

func (s *jsonTokenSpec) UnmarshalJSON(data []byte) error {
	var str string
	if err := json.Unmarshal(data, &str); err == nil {
		s.hasColor = true
		s.color = str
		return nil
	}
	var obj struct {
		Color     *string `json:"color"`
		Bold      *bool   `json:"bold"`
		Italic    *bool   `json:"italic"`
		Underline *bool   `json:"underline"`
	}
	if err := json.Unmarshal(data, &obj); err != nil {
		return err
	}
	if obj.Color != nil {
		s.hasColor = true
		s.color = *obj.Color
	}
	s.bold = obj.Bold
	s.italic = obj.Italic
	s.underline = obj.Underline
	return nil
}

type jsonThemeFile struct {
	Name    string                   `json:"name"`
	Extends string                   `json:"extends"`
	Scheme  string                   `json:"scheme"`
	Bg      string                   `json:"bg"`
	Fg      string                   `json:"fg"`
	Numbers string                   `json:"numbers"`
	Tokens  map[string]jsonTokenSpec `json:"tokens"`
}

var tokenKeyByName = func() map[string]limn.TokenKind {
	m := make(map[string]limn.TokenKind, limn.KindCount-1)
	for k := limn.TokenKind(1); k < limn.TokenKind(limn.KindCount); k++ {
		m[k.String()] = k
	}
	return m
}()

func resolveTheme(spec string) (theme.Theme, error) {
	if th, ok := theme.ByName(spec); ok {
		return th, nil
	}
	data, err := os.ReadFile(spec)
	if err != nil {
		if os.IsNotExist(err) && !strings.ContainsAny(spec, `/\`) && !strings.HasSuffix(strings.ToLower(spec), ".json") {
			return theme.Theme{}, fmt.Errorf("unknown theme %q", spec)
		}
		return theme.Theme{}, fmt.Errorf("load theme %q: %w", spec, err)
	}
	return parseThemeJSON(data)
}

func parseThemeJSON(data []byte) (theme.Theme, error) {
	var raw jsonThemeFile
	if err := json.Unmarshal(data, &raw); err != nil {
		return theme.Theme{}, fmt.Errorf("parse theme JSON: %w", err)
	}

	var th theme.Theme
	if raw.Extends != "" {
		base, ok := theme.ByName(raw.Extends)
		if !ok {
			return theme.Theme{}, fmt.Errorf("unknown base theme %q in extends", raw.Extends)
		}
		th = base
	}
	if raw.Name != "" {
		th.Name = raw.Name
	}
	if raw.Scheme != "" {
		switch raw.Scheme {
		case string(theme.SchemeLight):
			th.Scheme = theme.SchemeLight
		case string(theme.SchemeDark):
			th.Scheme = theme.SchemeDark
		default:
			return theme.Theme{}, fmt.Errorf("invalid theme scheme %q (want \"light\" or \"dark\")", raw.Scheme)
		}
	}
	if raw.Bg != "" {
		th.Bg = raw.Bg
	}
	if raw.Fg != "" {
		th.Fg = raw.Fg
	}
	if raw.Numbers != "" {
		th.Numbers = raw.Numbers
	}
	for key, spec := range raw.Tokens {
		kind, ok := tokenKeyByName[key]
		if !ok {
			return theme.Theme{}, fmt.Errorf("unknown token key %q", key)
		}
		if spec.hasColor {
			th.Tokens[kind] = spec.color
		}
		style := th.Styles[kind]
		if spec.bold != nil {
			if *spec.bold {
				style |= theme.StyleBold
			} else {
				style &^= theme.StyleBold
			}
		}
		if spec.italic != nil {
			if *spec.italic {
				style |= theme.StyleItalic
			} else {
				style &^= theme.StyleItalic
			}
		}
		if spec.underline != nil {
			if *spec.underline {
				style |= theme.StyleUnderline
			} else {
				style &^= theme.StyleUnderline
			}
		}
		th.Styles[kind] = style
	}
	return th, nil
}
