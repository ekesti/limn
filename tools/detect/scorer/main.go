package main

import (
	"bufio"
	"encoding/binary"
	"encoding/json"
	"flag"
	"fmt"
	"math"
	"os"
	"runtime"
	"sync"

	"github.com/ekesti/limn"
	"github.com/ekesti/limn/lang"
)

type sample struct {
	Lang string `json:"lang"`
	Text string `json:"text"`
}

type langConfig struct {
	Languages []string `json:"languages"`
}

const maxBytes = 4096

func isWS(b byte) bool {
	return b == ' ' || b == '\t' || b == '\r' || b == '\n'
}

func fillKinds(dst []uint8, toks []limn.Token) {
	clear(dst)
	for _, t := range toks {
		k := uint8(t.Kind)
		if k == 0 {
			continue
		}
		a, b := int(t.Start), int(t.End)
		if a < 0 {
			a = 0
		}
		if b > len(dst) {
			b = len(dst)
		}
		for p := a; p < b; p++ {
			dst[p] = k
		}
	}
}

func highlightSim(src string, ref, cand []uint8, refIsPlain bool) float32 {
	n := len(src)
	if refIsPlain {
		nonWS := 0
		plainOK := 0
		for i := 0; i < n; i++ {
			if isWS(src[i]) {
				continue
			}
			nonWS++
			if cand[i] == 0 {
				plainOK++
			}
		}
		if nonWS == 0 {
			return 1.0
		}
		return float32(plainOK) / float32(nonWS)
	}
	aCnt, bCnt, inter := 0, 0, 0
	for i := 0; i < n; i++ {
		if isWS(src[i]) {
			continue
		}
		rk := ref[i]
		ck := cand[i]
		if rk != 0 {
			aCnt++
		}
		if ck != 0 {
			bCnt++
		}
		if rk != 0 && rk == ck {
			inter++
		}
	}
	if aCnt == 0 && bCnt == 0 {
		return 1.0
	}
	return float32(2*inter) / float32(aCnt+bCnt)
}

func main() {
	inPath := flag.String("in", "", "input JSONL file with {lang, text}")
	cfgPath := flag.String("langs", "configs/languages.json", "languages.json path")
	outEquiv := flag.String("out-equiv", "", "output uint8 highlight-equivalence matrix (N x L), 0..255")
	outDetect := flag.String("out-detect", "", "output limn.Detect predictions (one per line)")
	listLangs := flag.Bool("list-langs", false, "print JSON array of canonical limn languages and exit")
	workers := flag.Int("workers", runtime.NumCPU(), "parallel worker goroutines")
	flag.Parse()

	if *listLangs {
		out, err := json.Marshal(lang.All().Names())
		if err != nil {
			panic(err)
		}
		fmt.Println(string(out))
		return
	}

	if *inPath == "" {
		fmt.Fprintln(os.Stderr, "usage: scorer -in data.jsonl -langs configs/languages.json [-out-equiv equiv.u8] [-out-detect preds.txt]")
		os.Exit(1)
	}

	cfgBytes, err := os.ReadFile(*cfgPath)
	if err != nil {
		panic(err)
	}
	var cfg langConfig
	if err := json.Unmarshal(cfgBytes, &cfg); err != nil {
		panic(err)
	}
	langs := cfg.Languages
	L := len(langs)
	langIdx := make(map[string]int, L)
	for i, l := range langs {
		langIdx[l] = i
	}

	reg := lang.All()
	for _, l := range langs {
		_ = reg.Tokenize("x", l)
	}

	f, err := os.Open(*inPath)
	if err != nil {
		panic(err)
	}
	defer f.Close()

	var samples []sample
	sc := bufio.NewScanner(f)
	sc.Buffer(make([]byte, 1024*1024), 16*1024*1024)
	for sc.Scan() {
		line := sc.Bytes()
		if len(line) == 0 {
			continue
		}
		var s sample
		if err := json.Unmarshal(line, &s); err != nil {
			panic(err)
		}
		if len(s.Text) > maxBytes {
			s.Text = s.Text[:maxBytes]
		}
		samples = append(samples, s)
	}
	if err := sc.Err(); err != nil {
		panic(err)
	}

	N := len(samples)
	var equivBuf []byte
	if *outEquiv != "" {
		equivBuf = make([]byte, N*L)
	}
	var detectPreds []string
	if *outDetect != "" {
		detectPreds = make([]string, N)
	}

	jobs := make(chan int, 1024)
	var wg sync.WaitGroup
	for w := 0; w < *workers; w++ {
		wg.Add(1)
		go func() {
			defer wg.Done()
			tokBuf := make([]limn.Token, 0, 1024)
			refKinds := make([]uint8, maxBytes)
			candKinds := make([]uint8, maxBytes)
			for idx := range jobs {
				s := samples[idx]
				if detectPreds != nil {
					detectPreds[idx] = limn.Detect(s.Text)
				}
				if equivBuf != nil {
					n := len(s.Text)
					rk := refKinds[:n]
					ck := candKinds[:n]
					refIsPlain := s.Lang == "plain"
					if refIsPlain {
						clear(rk)
					} else {
						tokBuf = reg.TokenizeAppend(tokBuf[:0], s.Text, s.Lang)
						fillKinds(rk, tokBuf)
					}
					rowOff := idx * L
					trueIdx, hasTrue := langIdx[s.Lang]
					for li, candLang := range langs {
						if hasTrue && li == trueIdx {
							equivBuf[rowOff+li] = 255
							continue
						}
						var sim float32
						if candLang == "plain" {
							if refIsPlain {
								sim = 1.0
							} else {
								styled := false
								for p := 0; p < n; p++ {
									if !isWS(s.Text[p]) && rk[p] != 0 {
										styled = true
										break
									}
								}
								if !styled {
									sim = 1.0
								}
							}
						} else {
							tokBuf = reg.TokenizeAppend(tokBuf[:0], s.Text, candLang)
							fillKinds(ck, tokBuf)
							sim = highlightSim(s.Text, rk, ck, refIsPlain)
						}
						v := int(math.Round(float64(sim) * 255.0))
						if v < 0 {
							v = 0
						}
						if v > 255 {
							v = 255
						}
						equivBuf[rowOff+li] = uint8(v)
					}
				}
			}
		}()
	}

	for i := 0; i < N; i++ {
		jobs <- i
	}
	close(jobs)
	wg.Wait()

	if *outEquiv != "" {
		out, err := os.Create(*outEquiv)
		if err != nil {
			panic(err)
		}
		var hdr [8]byte
		binary.LittleEndian.PutUint32(hdr[0:4], uint32(N))
		binary.LittleEndian.PutUint32(hdr[4:8], uint32(L))
		if _, err := out.Write(hdr[:]); err != nil {
			panic(err)
		}
		if _, err := out.Write(equivBuf); err != nil {
			panic(err)
		}
		if err := out.Close(); err != nil {
			panic(err)
		}
	}

	if *outDetect != "" {
		out, err := os.Create(*outDetect)
		if err != nil {
			panic(err)
		}
		bw := bufio.NewWriter(out)
		for _, p := range detectPreds {
			_, _ = bw.WriteString(p)
			_ = bw.WriteByte('\n')
		}
		if err := bw.Flush(); err != nil {
			panic(err)
		}
		if err := out.Close(); err != nil {
			panic(err)
		}
	}
	fmt.Printf("scorer: processed %d samples across %d languages\n", N, L)
}
