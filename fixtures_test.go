package limn_test

import (
	"encoding/json"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"github.com/ekesti/limn"
	"github.com/ekesti/limn/lang"
	"github.com/ekesti/limn/render"
	"github.com/ekesti/limn/theme"
)

type fixtureTokenCase struct {
	Name   string         `json:"name"`
	Lang   string         `json:"lang"`
	Src    string         `json:"src"`
	Tokens []fixtureToken `json:"tokens"`
}

type fixtureToken struct {
	Start uint32 `json:"start"`
	End   uint32 `json:"end"`
	Kind  string `json:"kind"`
}

type fixtureDetectCase struct {
	Name string `json:"name"`
	Src  string `json:"src"`
	Want string `json:"want"`
}

type fixtureRenderCase struct {
	Name           string `json:"name"`
	Op             string `json:"op"`
	Lang           string `json:"lang"`
	Theme          string `json:"theme"`
	Src            string `json:"src"`
	Classes        bool   `json:"classes,omitempty"`
	ClassPrefix    string `json:"classPrefix,omitempty"`
	Wrapper        string `json:"wrapper,omitempty"`
	LineNumbers    bool   `json:"lineNumbers,omitempty"`
	ItalicComments bool   `json:"italicComments,omitempty"`
	Want           string `json:"want"`
}

func TestFixtureTokens(t *testing.T) {
	files, err := filepath.Glob(filepath.Join("fixtures", "tokens", "*.json"))
	if err != nil {
		t.Fatalf("glob fixtures/tokens/*.json: %v", err)
	}
	if len(files) == 0 {
		t.Fatal("no fixture files found in fixtures/tokens/*.json")
	}

	reg := lang.All()
	total := 0

	for _, f := range files {
		raw, err := os.ReadFile(f)
		if err != nil {
			t.Fatalf("read %s: %v", f, err)
		}
		var cases []fixtureTokenCase
		if err := json.Unmarshal(raw, &cases); err != nil {
			t.Fatalf("parse %s: %v", f, err)
		}
		group := strings.TrimSuffix(filepath.Base(f), ".json")
		for _, tc := range cases {
			total++
			t.Run(group+"/"+tc.Name, func(t *testing.T) {
				toks := reg.Tokenize(tc.Src, tc.Lang)
				if len(toks) != len(tc.Tokens) {
					t.Fatalf("len(tokens) = %d, want %d\ngot=%+v", len(toks), len(tc.Tokens), toks)
				}
				for i, tok := range toks {
					want := tc.Tokens[i]
					if tok.Start != want.Start || tok.End != want.End || tok.Kind.String() != want.Kind {
						t.Fatalf("token[%d] = {%d,%d,%s}, want {%d,%d,%s}",
							i, tok.Start, tok.End, tok.Kind.String(), want.Start, want.End, want.Kind)
					}
				}
			})
		}
	}

	if total == 0 {
		t.Fatal("loaded 0 token fixture cases")
	}
}

func TestFixtureDetect(t *testing.T) {
	raw, err := os.ReadFile(filepath.Join("fixtures", "detect.json"))
	if err != nil {
		t.Fatalf("read fixtures/detect.json: %v", err)
	}
	var cases []fixtureDetectCase
	if err := json.Unmarshal(raw, &cases); err != nil {
		t.Fatalf("parse fixtures/detect.json: %v", err)
	}
	if len(cases) == 0 {
		t.Fatal("loaded 0 detect fixture cases")
	}

	for _, dc := range cases {
		t.Run(dc.Name, func(t *testing.T) {
			if got := limn.Detect(dc.Src); got != dc.Want {
				t.Fatalf("Detect() = %q, want %q", got, dc.Want)
			}
		})
	}
}

func TestFixtureRender(t *testing.T) {
	raw, err := os.ReadFile(filepath.Join("fixtures", "render.json"))
	if err != nil {
		t.Fatalf("read fixtures/render.json: %v", err)
	}
	var cases []fixtureRenderCase
	if err := json.Unmarshal(raw, &cases); err != nil {
		t.Fatalf("parse fixtures/render.json: %v", err)
	}
	if len(cases) == 0 {
		t.Fatal("loaded 0 render fixture cases")
	}

	reg := lang.All()

	for _, rc := range cases {
		t.Run(rc.Name, func(t *testing.T) {
			var thPtr *theme.Theme
			var th theme.Theme
			if rc.Theme != "" {
				var ok bool
				th, ok = theme.ByName(rc.Theme)
				if !ok {
					t.Fatalf("unknown theme %q", rc.Theme)
				}
				thPtr = &th
			}
			var got string
			switch rc.Op {
			case "html":
				wrapper := render.WrapperPre
				switch rc.Wrapper {
				case "", "pre":
					wrapper = render.WrapperPre
				case "code":
					wrapper = render.WrapperCode
				case "none":
					wrapper = render.WrapperNone
				default:
					t.Fatalf("unknown wrapper %q", rc.Wrapper)
				}
				r := render.NewHTML(render.HTMLOptions{
					Theme:       thPtr,
					Classes:     rc.Classes,
					ClassPrefix: rc.ClassPrefix,
					Wrapper:     wrapper,
					LineNumbers: rc.LineNumbers,
				})
				got = r.Highlight(reg, rc.Src, rc.Lang)
			case "ansi":
				r := render.NewANSI(render.ANSIOptions{
					Theme:          thPtr,
					ItalicComments: rc.ItalicComments,
				})
				got = r.Highlight(reg, rc.Src, rc.Lang)
			case "css":
				got = render.CSS(thPtr, rc.ClassPrefix)
			case "css_vars":
				got = render.CSSVars(thPtr, rc.ClassPrefix)
			default:
				t.Fatalf("unknown render op %q", rc.Op)
			}
			if got != rc.Want {
				t.Fatalf("render %s mismatch:\ngot:\n%s\nwant:\n%s", rc.Op, got, rc.Want)
			}
		})
	}
}
