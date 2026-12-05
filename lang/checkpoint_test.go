package lang_test

import (
	"os"
	"path/filepath"
	"slices"
	"strings"
	"testing"

	"github.com/ekesti/limn"
	"github.com/ekesti/limn/lang"
)

func byteKinds(t *testing.T, length int, toks []limn.Token) []limn.TokenKind {
	t.Helper()
	out := make([]limn.TokenKind, length)
	cursor := 0
	for _, tok := range toks {
		s, e := int(tok.Start), int(tok.End)
		if s != cursor || e <= s || e > length {
			t.Fatalf("invalid token bounds %d..%d (expected start %d, len %d)", s, e, cursor, length)
		}
		for i := s; i < e; i++ {
			out[i] = tok.Kind
		}
		cursor = e
	}
	if cursor != length {
		t.Fatalf("tokens ended at %d, expected %d", cursor, length)
	}
	return out
}

func TestScanFromCheckpointParityAllFixtures(t *testing.T) {
	reg := lang.All()
	root := filepath.Join("..", "fixtures", "testdata")
	dirs, err := os.ReadDir(root)
	if err != nil {
		t.Fatalf("read fixtures/testdata: %v", err)
	}

	totalFiles := 0
	totalCheckpoints := 0
	for _, d := range dirs {
		if !d.IsDir() {
			continue
		}
		langName := d.Name()
		if reg.Lookup(langName) == nil {
			continue
		}
		files, err := os.ReadDir(filepath.Join(root, langName))
		if err != nil {
			t.Fatalf("read dir %s: %v", langName, err)
		}
		for _, f := range files {
			if f.IsDir() {
				continue
			}
			raw, err := os.ReadFile(filepath.Join(root, langName, f.Name()))
			if err != nil {
				t.Fatalf("read fixture: %v", err)
			}
			src := string(raw)
			totalFiles++

			full := reg.Tokenize(src, langName)
			expected := byteKinds(t, len(src), full)

			type cpEntry struct {
				off int
				cp  limn.Checkpoint
			}
			var scanToks []limn.Token
			var cps []cpEntry
			reg.ScanFrom(src, 0, limn.Checkpoint{}, langName, func(tok limn.Token) {
				scanToks = append(scanToks, tok)
			}, func(off int, cp limn.Checkpoint) bool {
				if off <= 0 || off >= len(src) || src[off-1] != '\n' {
					t.Fatalf("%s/%s: invalid checkpoint offset %d", langName, f.Name(), off)
				}
				cps = append(cps, cpEntry{off: off, cp: cp})
				return true
			})
			if !slices.Equal(byteKinds(t, len(src), scanToks), expected) {
				t.Fatalf("%s/%s: initial ScanFrom mismatch", langName, f.Name())
			}

			for idx, entry := range cps {
				totalCheckpoints++
				var resToks []limn.Token
				var resCPs []cpEntry
				reg.ScanFrom(src[entry.off:], entry.off, entry.cp, langName, func(tok limn.Token) {
					resToks = append(resToks, limn.Token{
						Start: tok.Start - uint32(entry.off),
						End:   tok.End - uint32(entry.off),
						Kind:  tok.Kind,
					})
				}, func(off int, cp limn.Checkpoint) bool {
					resCPs = append(resCPs, cpEntry{off: off, cp: cp})
					return true
				})
				got := byteKinds(t, len(src)-entry.off, resToks)
				if !slices.Equal(got, expected[entry.off:]) {
					t.Fatalf("%s/%s: resumed token mismatch at offset %d", langName, f.Name(), entry.off)
				}
				if !slices.Equal(resCPs, cps[idx+1:]) {
					t.Fatalf("%s/%s: resumed checkpoints mismatch at offset %d", langName, f.Name(), entry.off)
				}
			}
		}
	}
	if totalFiles < 350 || totalCheckpoints < 500 {
		t.Fatalf("unexpected counts: files=%d checkpoints=%d", totalFiles, totalCheckpoints)
	}
}

func TestScanFromTier2EmbeddedAndEarlyStop(t *testing.T) {
	reg := lang.All()
	html := "<!doctype html>\n<html>\n<script>\nconst a = 1;\nconst b = 2;\nconst c = 3;\n</script>\n<p>hi</p>\n</html>\n"
	cps := map[int]limn.Checkpoint{}
	reg.ScanFrom(html, 0, limn.Checkpoint{}, "html", nil, func(off int, cp limn.Checkpoint) bool {
		cps[off] = cp
		return true
	})
	bOff := strings.Index(html, "const b = 2;")
	cOff := strings.Index(html, "const c = 3;")
	bCP, ok := cps[bOff]
	if !ok || bCP.IsInitial() {
		t.Fatalf("missing embedded checkpoint at %d", bOff)
	}
	cCP := cps[cOff]
	if bCP != cCP || !bCP.Equal(cCP) {
		t.Fatalf("expected equal checkpoints inside <script>")
	}

	edited := strings.Replace(html, "const b = 2;", "const b = 9;", 1)
	var lineToks []limn.Token
	stoppedAt := -1
	reg.ScanFrom(edited[bOff:], bOff, bCP, "html", func(tok limn.Token) {
		lineToks = append(lineToks, tok)
	}, func(off int, cp limn.Checkpoint) bool {
		if off >= cOff && cp == cCP {
			stoppedAt = off
			return false
		}
		return true
	})
	if stoppedAt != cOff {
		t.Fatalf("expected stop at %d, got %d", cOff, stoppedAt)
	}
	if int(lineToks[0].Start) != bOff || int(lineToks[len(lineToks)-1].End) != cOff {
		t.Fatalf("unexpected token range %d..%d", lineToks[0].Start, lineToks[len(lineToks)-1].End)
	}

	// Early </script> close mid-line and at col 0
	for _, repl := range []string{
		strings.Replace(html, "const b = 2;", "const b = 9;</script><p>x</p>", 1),
		strings.Replace(html, "const b = 2;", "</script><p>x</p>", 1),
	} {
		expected := byteKinds(t, len(repl), reg.Tokenize(repl, "html"))
		var res []limn.Token
		reg.ScanFrom(repl[bOff:], bOff, bCP, "html", func(tok limn.Token) {
			res = append(res, limn.Token{
				Start: tok.Start - uint32(bOff),
				End:   tok.End - uint32(bOff),
				Kind:  tok.Kind,
			})
		}, nil)
		if !slices.Equal(byteKinds(t, len(repl)-bOff, res), expected[bOff:]) {
			t.Fatalf("early </script> close mismatch")
		}
	}
}

func TestCustomScannerCheckpointsAndNewLangs(t *testing.T) {
	custom := limn.NewGrammar("hostlang", func(src string, e *limn.Emitter) {
		inComment := len(e.ResumeState()) > 0
		for i := 0; i < len(src); {
			if inComment {
				start := i
				for i < len(src) {
					if src[i] == '\n' {
						i++
						e.Emit(start, i, limn.Comment)
						if !e.Checkpoint(i, []byte{1}) {
							return
						}
						break
					}
					if i+1 < len(src) && src[i] == '*' && src[i+1] == '/' {
						i += 2
						inComment = false
						e.Emit(start, i, limn.Comment)
						break
					}
					i++
				}
				if i == len(src) && inComment {
					e.Emit(start, i, limn.Comment)
				}
				continue
			}
			if src[i] == '\n' {
				i++
				if !e.Checkpoint(i, nil) {
					return
				}
				continue
			}
			if i+1 < len(src) && src[i] == '/' && src[i+1] == '*' {
				inComment = true
				e.Emit(i, i+2, limn.Comment)
				i += 2
				continue
			}
			i++
		}
	})

	reg := lang.All().With(custom)
	// Verify fish & sass are distinct grammars and wxss resolves to css.
	if reg.Lookup("fish").Name() != "fish" || reg.Lookup("sass").Name() != "sass" {
		t.Fatalf("fish/sass should be distinct grammars")
	}
	if reg.Lookup("wxss").Name() != "css" {
		t.Fatalf("wxss should resolve to css")
	}

	src := "a\n/* c1\nc2\n*/ b\n"
	full := reg.Tokenize(src, "hostlang")
	type cpEntry struct {
		off int
		cp  limn.Checkpoint
	}
	var cps []cpEntry
	reg.ScanFrom(src, 0, limn.Checkpoint{}, "hostlang", nil, func(off int, cp limn.Checkpoint) bool {
		cps = append(cps, cpEntry{off, cp})
		return true
	})
	if len(cps) != 4 || !cps[0].cp.IsInitial() || cps[1].cp.IsInitial() || cps[1].cp != cps[2].cp || !cps[3].cp.IsInitial() {
		t.Fatalf("unexpected custom checkpoints: %+v", cps)
	}
	c2Off := strings.Index(src, "c2")
	var resumed []limn.Token
	reg.ScanFrom(src[c2Off:], c2Off, cps[1].cp, "hostlang", func(tok limn.Token) {
		resumed = append(resumed, tok)
	}, nil)
	if len(resumed) == 0 || resumed[0].Kind != limn.Comment || int(resumed[0].Start) != c2Off {
		t.Fatalf("unexpected resumed tokens: %+v (full=%+v)", resumed, full)
	}

	// Untracked embed must not consume parent's ResumeState, and embedded custom scanner must not emit checkpoints.
	sawEmbedCP := false
	preserved := false
	plug := limn.NewGrammar("plugcp", func(src string, e *limn.Emitter) {
		if e.WantsCheckpoints() {
			sawEmbedCP = true
		}
		e.Emit(0, len(src), limn.String)
		e.Checkpoint(len(src), []byte{1})
	})
	host := limn.NewGrammar("hostembed", func(src string, e *limn.Emitter) {
		e.Embed(src, 0, min(5, len(src)), e.Lookup("js"), limn.Plain)
		if string(e.ResumeState()) == "s7" {
			preserved = true
		}
		e.Emit(0, len(src), limn.Comment)
		e.Checkpoint(1, []byte("bad")) // behind emitted end, ignored
		e.Checkpoint(len(src), []byte("s7"))
	})
	reg2 := lang.All().With(plug, host)
	mdSrc := "```plugcp\nfirst\nsecond\n```\n"
	secOff := strings.Index(mdSrc, "second")
	reg2.ScanFrom(mdSrc, 0, limn.Checkpoint{}, "md", nil, func(off int, _ limn.Checkpoint) bool {
		if off == secOff {
			t.Fatalf("custom scanner emitted checkpoint inside VM fence")
		}
		return true
	})
	if sawEmbedCP {
		t.Fatalf("WantsCheckpoints should be false inside VM embed")
	}
	var hostCPs []cpEntry
	reg2.ScanFrom("const a = 1\n", 0, limn.Checkpoint{}, "hostembed", nil, func(off int, cp limn.Checkpoint) bool {
		hostCPs = append(hostCPs, cpEntry{off, cp})
		return true
	})
	if len(hostCPs) != 1 || hostCPs[0].off != 12 {
		t.Fatalf("unexpected host checkpoints: %+v", hostCPs)
	}
	reg2.ScanFrom("const b = 2\n", 12, hostCPs[0].cp, "hostembed", nil, nil)
	if !preserved {
		t.Fatalf("untracked VM embed consumed parent custom resume state")
	}

	// HTTP scanFrom matches fresh scan when `###` is inserted at a cached JSON-body line start.
	raw := "POST https://example.com\nContent-Type: application/json\n\n{\n  \"ok\": true\n}\n\n\n### Existing\nGET https://example.com/ping\n"
	off := strings.Index(raw, "}\n\n") + 2
	var cpAtOff limn.Checkpoint
	reg2.ScanFrom(raw, 0, limn.Checkpoint{}, "http", nil, func(o int, cp limn.Checkpoint) bool {
		if o == off {
			cpAtOff = cp
		}
		return true
	})
	edited := raw[:off] + "### Health\nGET https://example.com/health\n" + raw[off:]
	var inc []limn.Token
	reg2.ScanFrom(edited[off:], off, cpAtOff, "http", func(tok limn.Token) {
		inc = append(inc, tok)
	}, nil)
	if len(inc) == 0 || inc[0].Kind != limn.Comment || edited[inc[0].Start:inc[0].End] != "### Health" {
		t.Fatalf("unexpected HTTP resumed tokens after inserting separator: %+v", inc)
	}
}
