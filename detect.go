package limn

import "github.com/ekesti/limn/internal/detect"

// Detect guesses the canonical language name for src using O(1) prefix inspection
// and a single-pass structural/keyword scorer. Returns "plain" if confidence is low.
func Detect(src string) string {
	return detect.Detect(src)
}
