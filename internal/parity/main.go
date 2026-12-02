// Command parity is a minimal binary stdin/stdout adapter invoked by
// tools/verify.ts to verify Go against the shared fixture suite.
package main

import (
	"bufio"
	"encoding/binary"
	"errors"
	"fmt"
	"io"
	"os"

	"github.com/ekesti/limn"
	"github.com/ekesti/limn/lang"
	"github.com/ekesti/limn/render"
	"github.com/ekesti/limn/theme"
)

const (
	opLangNames  = 1
	opTokenize   = 2
	opDetect     = 3
	opRenderHTML = 4
	opRenderANSI = 5
	opRenderCSS  = 6
)

func readU32(r *bufio.Reader) (uint32, error) {
	var b [4]byte
	if _, err := io.ReadFull(r, b[:]); err != nil {
		return 0, err
	}
	return binary.LittleEndian.Uint32(b[:]), nil
}

func readStr(r *bufio.Reader) (string, error) {
	n, err := readU32(r)
	if err != nil {
		return "", err
	}
	buf := make([]byte, n)
	if _, err := io.ReadFull(r, buf); err != nil {
		return "", err
	}
	return string(buf), nil
}

func writeU32(w *bufio.Writer, v uint32) error {
	var b [4]byte
	binary.LittleEndian.PutUint32(b[:], v)
	_, err := w.Write(b[:])
	return err
}

func writeStr(w *bufio.Writer, s string) error {
	if err := writeU32(w, uint32(len(s))); err != nil {
		return err
	}
	_, err := w.WriteString(s)
	return err
}

func lookupTheme(name string) (*theme.Theme, error) {
	if name == "" {
		return nil, nil
	}
	th, ok := theme.ByName(name)
	if !ok {
		return nil, fmt.Errorf("unknown theme %q", name)
	}
	return &th, nil
}

func run() error {
	r := bufio.NewReaderSize(os.Stdin, 64*1024)
	w := bufio.NewWriterSize(os.Stdout, 64*1024)
	reg := lang.All()

	for {
		op, err := r.ReadByte()
		if errors.Is(err, io.EOF) {
			return w.Flush()
		}
		if err != nil {
			return err
		}

		switch op {
		case opLangNames:
			names := reg.Names()
			if err := writeU32(w, uint32(len(names))); err != nil {
				return err
			}
			for _, name := range names {
				if err := writeStr(w, name); err != nil {
					return err
				}
			}

		case opTokenize:
			langName, err := readStr(r)
			if err != nil {
				return err
			}
			src, err := readStr(r)
			if err != nil {
				return err
			}
			toks := reg.Tokenize(src, langName)
			if err := writeU32(w, uint32(len(toks))); err != nil {
				return err
			}
			var rec [9]byte
			for _, tok := range toks {
				binary.LittleEndian.PutUint32(rec[0:4], tok.Start)
				binary.LittleEndian.PutUint32(rec[4:8], tok.End)
				rec[8] = byte(tok.Kind)
				if _, err := w.Write(rec[:]); err != nil {
					return err
				}
			}

		case opDetect:
			src, err := readStr(r)
			if err != nil {
				return err
			}
			if err := writeStr(w, limn.Detect(src)); err != nil {
				return err
			}

		case opRenderHTML:
			langName, err := readStr(r)
			if err != nil {
				return err
			}
			src, err := readStr(r)
			if err != nil {
				return err
			}
			themeName, err := readStr(r)
			if err != nil {
				return err
			}
			classPrefix, err := readStr(r)
			if err != nil {
				return err
			}
			wrapperByte, err := r.ReadByte()
			if err != nil {
				return err
			}
			flags, err := r.ReadByte()
			if err != nil {
				return err
			}
			th, err := lookupTheme(themeName)
			if err != nil {
				return err
			}
			var wrapper render.HTMLWrapper
			switch wrapperByte {
			case 0:
				wrapper = render.WrapperPre
			case 1:
				wrapper = render.WrapperCode
			case 2:
				wrapper = render.WrapperNone
			default:
				return fmt.Errorf("unknown wrapper %d", wrapperByte)
			}
			hr := render.NewHTML(render.HTMLOptions{
				Theme:       th,
				Classes:     flags&1 != 0,
				ClassPrefix: classPrefix,
				Wrapper:     wrapper,
				LineNumbers: flags&2 != 0,
			})
			if err := writeStr(w, hr.Highlight(reg, src, langName)); err != nil {
				return err
			}

		case opRenderANSI:
			langName, err := readStr(r)
			if err != nil {
				return err
			}
			src, err := readStr(r)
			if err != nil {
				return err
			}
			themeName, err := readStr(r)
			if err != nil {
				return err
			}
			italic, err := r.ReadByte()
			if err != nil {
				return err
			}
			th, err := lookupTheme(themeName)
			if err != nil {
				return err
			}
			ar := render.NewANSI(render.ANSIOptions{
				Theme:          th,
				ItalicComments: italic != 0,
			})
			if err := writeStr(w, ar.Highlight(reg, src, langName)); err != nil {
				return err
			}

		case opRenderCSS:
			themeName, err := readStr(r)
			if err != nil {
				return err
			}
			classPrefix, err := readStr(r)
			if err != nil {
				return err
			}
			varsFlag, err := r.ReadByte()
			if err != nil {
				return err
			}
			th, err := lookupTheme(themeName)
			if err != nil {
				return err
			}
			var out string
			if varsFlag != 0 {
				out = render.CSSVars(th, classPrefix)
			} else {
				out = render.CSS(th, classPrefix)
			}
			if err := writeStr(w, out); err != nil {
				return err
			}

		default:
			return fmt.Errorf("unknown opcode %d", op)
		}
	}
}

func main() {
	if err := run(); err != nil {
		fmt.Fprintf(os.Stderr, "parity: %v\n", err)
		os.Exit(1)
	}
}
