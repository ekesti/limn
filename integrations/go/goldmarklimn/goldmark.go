// Package goldmarklimn integrates the limn syntax highlighter with goldmark.
package goldmarklimn

import (
	"strings"

	"github.com/ekesti/limn"
	"github.com/ekesti/limn/lang"
	"github.com/ekesti/limn/render"
	"github.com/yuin/goldmark"
	"github.com/yuin/goldmark/ast"
	"github.com/yuin/goldmark/renderer"
	"github.com/yuin/goldmark/util"
)

// DefaultPriority overrides goldmark's built-in HTML renderer (priority 1000).
const DefaultPriority = 200

// Options configures the goldmark limn extension.
type Options struct {
	// Registry supplies grammars for highlighting and detection. Defaults to lang.All().
	Registry *limn.Registry
	// HTML configures the underlying render.HTMLRenderer. Wrapper is always WrapperPre.
	HTML render.HTMLOptions
	// AutoDetect runs limn.DetectIn on fenced code blocks without a language tag.
	AutoDetect bool
	// Priority overrides goldmark's NodeRenderer priority. Defaults to DefaultPriority.
	Priority int
}

// New returns a concurrent-safe goldmark.Extender that highlights fenced code blocks with limn.
func New(opts Options) goldmark.Extender {
	reg := opts.Registry
	if reg == nil {
		reg = lang.All()
	}
	htmlOpts := opts.HTML
	htmlOpts.Wrapper = render.WrapperPre

	priority := opts.Priority
	if priority == 0 {
		priority = DefaultPriority
	}

	return &extender{
		reg:        reg,
		html:       render.NewHTML(htmlOpts),
		autoDetect: opts.AutoDetect,
		priority:   priority,
	}
}

type extender struct {
	reg        *limn.Registry
	html       *render.HTMLRenderer
	autoDetect bool
	priority   int
}

func (e *extender) Extend(m goldmark.Markdown) {
	m.Renderer().AddOptions(
		renderer.WithNodeRenderers(util.Prioritized(e, e.priority)),
	)
}

func (e *extender) RegisterFuncs(reg renderer.NodeRendererFuncRegisterer) {
	reg.Register(ast.KindFencedCodeBlock, e.renderFencedCodeBlock)
}

func (e *extender) renderFencedCodeBlock(
	w util.BufWriter,
	source []byte,
	node ast.Node,
	entering bool,
) (ast.WalkStatus, error) {
	if !entering {
		return ast.WalkContinue, nil
	}

	n := node.(*ast.FencedCodeBlock)
	lines := n.Lines()
	total := 0
	for i := range lines.Len() {
		seg := lines.At(i)
		total += seg.Len()
	}
	var buf strings.Builder
	buf.Grow(total)
	for i := range lines.Len() {
		seg := lines.At(i)
		buf.Write(seg.Value(source))
	}
	code := strings.TrimSuffix(strings.TrimSuffix(buf.String(), "\n"), "\r")

	language := string(n.Language(source))
	if language == "" && e.autoDetect {
		language = limn.DetectIn(code, e.reg)
	}

	if err := e.html.WriteHighlight(w, e.reg, code, language); err != nil {
		return ast.WalkStop, err
	}
	if err := w.WriteByte('\n'); err != nil {
		return ast.WalkStop, err
	}
	return ast.WalkContinue, nil
}
