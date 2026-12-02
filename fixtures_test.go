package limn_test

import (
	"encoding/json"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"unicode/utf8"

	"github.com/ekesti/limn"
	"github.com/ekesti/limn/lang"
	"github.com/ekesti/limn/render"
	"github.com/ekesti/limn/theme"
)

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

func stripCaseExt(filename string) string {
	if dot := strings.LastIndexByte(filename, '.'); dot > 0 {
		return filename[:dot]
	}
	return filename
}

func assertTokenInvariants(t *testing.T, src string, toks []limn.Token) {
	t.Helper()
	var prevEnd uint32
	var prevKind limn.TokenKind
	for i, tok := range toks {
		if tok.Start != prevEnd || tok.End <= tok.Start {
			t.Fatalf("token[%d] invalid span {%d,%d} (expected start=%d)", i, tok.Start, tok.End, prevEnd)
		}
		if i > 0 && tok.Kind == prevKind {
			t.Fatalf("adjacent tokens [%d] and [%d] share kind %s", i-1, i, tok.Kind)
		}
		prevEnd = tok.End
		prevKind = tok.Kind
	}
	if int(prevEnd) != len(src) {
		t.Fatalf("tokens ended at %d, want len(src)=%d", prevEnd, len(src))
	}
}

func formatSnapshot(src string, toks []limn.Token) string {
	if len(src) == 0 {
		return ""
	}
	var sb strings.Builder
	pos := 0
	ti := 0
	for pos < len(src) {
		nl := strings.IndexByte(src[pos:], '\n')
		hasNL := nl >= 0
		lineEnd := len(src)
		nextPos := len(src)
		if hasNL {
			lineEnd = pos + nl
			nextPos = lineEnd + 1
		}
		lineText := src[pos:lineEnd]
		if len(lineText) > 0 {
			sb.WriteString("| ")
			sb.WriteString(lineText)
			sb.WriteByte('\n')
		} else {
			sb.WriteString("|\n")
		}

		for ti < len(toks) && int(toks[ti].End) <= pos {
			ti++
		}
		for j := ti; j < len(toks); j++ {
			tok := toks[j]
			if int(tok.Start) >= nextPos {
				break
			}
			if tok.Kind == limn.Plain {
				continue
			}
			segStart := max(int(tok.Start), pos)
			segEnd := min(int(tok.End), lineEnd)
			coversNL := hasNL && int(tok.End) > lineEnd
			nCarets := utf8.RuneCountInString(src[segStart:segEnd])
			if nCarets == 0 && !coversNL {
				continue
			}
			sb.WriteString("  ")
			for _, r := range src[pos:segStart] {
				if r == '\t' {
					sb.WriteByte('\t')
				} else {
					sb.WriteByte(' ')
				}
			}
			for range nCarets {
				sb.WriteByte('^')
			}
			if coversNL {
				sb.WriteByte('~')
			}
			sb.WriteByte(' ')
			sb.WriteString(tok.Kind.String())
			sb.WriteByte('\n')
		}
		pos = nextPos
	}
	return sb.String()
}

func TestFixtureTokens(t *testing.T) {
	casesRoot := filepath.Join("fixtures", "testdata")
	snapsRoot := filepath.Join("fixtures", "snapshots")
	langDirs, err := os.ReadDir(casesRoot)
	if err != nil {
		t.Fatalf("read %s: %v", casesRoot, err)
	}

	reg := lang.All()
	covered := make(map[string]bool)
	expectedSnaps := make(map[string]bool)
	total := 0

	for _, dirEntry := range langDirs {
		if !dirEntry.IsDir() {
			continue
		}
		langName := dirEntry.Name()
		g := reg.Lookup(langName)
		if g == nil {
			t.Fatalf("unknown language directory fixtures/testdata/%s", langName)
		}
		covered[g.Name()] = true

		files, err := os.ReadDir(filepath.Join(casesRoot, langName))
		if err != nil {
			t.Fatalf("read fixtures/testdata/%s: %v", langName, err)
		}
		for _, f := range files {
			if f.IsDir() || strings.HasPrefix(f.Name(), ".") {
				continue
			}
			stem := stripCaseExt(f.Name())
			casePath := filepath.Join(casesRoot, langName, f.Name())
			snapRel := filepath.Join(langName, stem+".snap")
			snapPath := filepath.Join(snapsRoot, snapRel)
			if expectedSnaps[snapRel] {
				t.Fatalf("duplicate case stem %s/%s", langName, stem)
			}
			expectedSnaps[snapRel] = true
			total++

			t.Run(langName+"/"+stem, func(t *testing.T) {
				rawSrc, err := os.ReadFile(casePath)
				if err != nil {
					t.Fatalf("read %s: %v", casePath, err)
				}
				rawSnap, err := os.ReadFile(snapPath)
				if err != nil {
					t.Fatalf("read %s: %v (run `just snap-update`)", snapPath, err)
				}
				src := string(rawSrc)
				toks := reg.Tokenize(src, langName)
				assertTokenInvariants(t, src, toks)
				got := formatSnapshot(src, toks)
				want := string(rawSnap)
				if got != want {
					t.Fatalf("snapshot mismatch for %s/%s\n--- want ---\n%s--- got ---\n%s", langName, stem, want, got)
				}
			})
		}
	}

	if total == 0 {
		t.Fatal("loaded 0 token fixture cases")
	}
	for _, name := range reg.Names() {
		if !covered[name] {
			t.Fatalf("missing fixture cases for language %s", name)
		}
	}

	snapDirs, err := os.ReadDir(snapsRoot)
	if err != nil {
		t.Fatalf("read %s: %v", snapsRoot, err)
	}
	for _, d := range snapDirs {
		if !d.IsDir() {
			continue
		}
		files, err := os.ReadDir(filepath.Join(snapsRoot, d.Name()))
		if err != nil {
			t.Fatalf("read fixtures/snapshots/%s: %v", d.Name(), err)
		}
		for _, f := range files {
			if !strings.HasSuffix(f.Name(), ".snap") {
				continue
			}
			rel := filepath.Join(d.Name(), f.Name())
			if !expectedSnaps[rel] {
				t.Fatalf("orphan snapshot fixtures/snapshots/%s (run `just snap-update`)", rel)
			}
		}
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
