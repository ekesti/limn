package limn

import (
	"encoding/json"
	"os"
	"path/filepath"
	"testing"
)

type detectParityTop struct {
	Lang  string `json:"lang"`
	Score int32  `json:"score"`
}

type detectParityCase struct {
	Name string            `json:"name"`
	Src  string            `json:"src"`
	Hits int               `json:"hits"`
	Top  []detectParityTop `json:"top"`
}

func TestDetectScoreParity(t *testing.T) {
	data, err := os.ReadFile(filepath.Join("fixtures", "detect_parity.json"))
	if err != nil {
		t.Fatalf("read fixtures/detect_parity.json: %v", err)
	}
	var cases []detectParityCase
	if err := json.Unmarshal(data, &cases); err != nil {
		t.Fatalf("parse fixtures/detect_parity.json: %v", err)
	}
	langIdx := make(map[string]int, detectLangCount)
	for i, name := range detectLangNames {
		langIdx[name] = i
	}
	for _, tc := range cases {
		t.Run(tc.Name, func(t *testing.T) {
			b := tc.Src
			if len(b) > detectMaxBytes {
				b = b[:detectMaxBytes]
			}
			var scorer detectScorer
			scoreDetect(b, &scorer)
			if scorer.hits != tc.Hits {
				t.Errorf("hits = %d, want %d", scorer.hits, tc.Hits)
			}
			for _, want := range tc.Top {
				idx, ok := langIdx[want.Lang]
				if !ok {
					t.Fatalf("unknown lang %q", want.Lang)
				}
				if got := scorer.scores[idx]; got != want.Score {
					t.Errorf("score[%s] = %d, want %d", want.Lang, got, want.Score)
				}
			}
			if got := Detect(tc.Src); got != tc.Top[0].Lang {
				t.Errorf("Detect() = %q, want %q", got, tc.Top[0].Lang)
			}
		})
	}
}
