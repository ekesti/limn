"""Strictly repo-disjoint dataset builder and Go highlight-equivalence scorer runner."""

from __future__ import annotations

import hashlib
import json
import os
import random
import re
import shutil
import struct
import subprocess
from collections import defaultdict
from pathlib import Path
from typing import Any

import numpy as np

from .paths import CONFIG_PATH, PROCESSED_DIR, RAW_DIR, REPO_ROOT, ROOT, SCORER_BIN, load_languages

MAX_BYTES = 4096

_ANGULAR_SLICE_RE = re.compile(
    r"\{\{|\*ng[A-Z]|@(?:if|else|for|empty|switch|case|default|defer|placeholder|loading|error|let)\s*[({\w]|\[[\w@.-]+\]=|\([\w@.-]+\)=|\[\([\w.-]+\)\]="
)
_BLADE_SLICE_RE = re.compile(
    r"\{\{|\{!!|@(?:if|elseif|else|endif|foreach|endforeach|forelse|empty|endforelse|for|endfor|while|endwhile|switch|case|section|endsection|extends|yield|include|component|slot|props|push|stack|csrf|method|auth|guest|can|error|php|endphp|class|style|vite|livewire)\b"
)
_RAZOR_SLICE_RE = re.compile(
    r"@\*|@(?:page|model|using|inject|inherits|implements|layout|namespace|section|code|functions|if|else|for|foreach|while|switch|try|await|bind|on[a-z]+|ref|key)\b|@\{|@\("
)
_MD_SLICE_RE = re.compile(
    r"(?:^|\n)[ \t]*(?:#{1,6}[ \t]+\S|```|~~~|>[ \t]+\S|[-*+][ \t]+\S|\[[^\]]+\]:[ \t]+\S)"
    r"|`[^`\n]+`"
    r"|!?\[[^\]\n]+\]\([^)\n]+\)"
    r"|\*\*[^*\n]+\*\*"
    r"|~~[^~\n]+~~"
)
# Filter out C++ and Objective-C `.h` headers misclassified under `c` in The Stack.
_C_NON_C_RE = re.compile(
    r"(?:^|\n)[ \t]*(?:template[ \t]*<|namespace[ \t]+[A-Za-z_{]|using[ \t]+namespace\b|(?:public|private|protected)[ \t]*:)"
    r"|\b(?:std::|typename\b|constexpr\b|virtual\b|noexcept\b|decltype\b|nullptr\b|(?:static|reinterpret|dynamic|const)_cast\s*<)"
    r"|(?:^|\n)[ \t]*class[ \t]+[A-Za-z_]\w*(?:[ \t]+final)?[ \t]*[:{;]"
    r"|#include[ \t]*<(?:iostream|vector|string|memory|map|algorithm|unordered_map|unordered_set|functional|optional|variant|sstream|fstream|thread|mutex|atomic|tuple|array|set|queue|stack|deque|list|utility|type_traits|chrono|exception|stdexcept|iterator|numeric|limits|bitset|regex|filesystem|span|string_view)>"
    r"|(?:^|\n)[ \t]*(?:[\w*&<> \t]+)?[A-Za-z_]\w*::[A-Za-z_~]\w*[ \t]*\("
    r"|@(?:interface|implementation|protocol|property|synthesize|dynamic|end|selector|class|optional|required|autoreleasepool)\b"
    r"|(?:^|\n)[ \t]*#import[ \t]+[<\"']"
)


def valid_raw_for_lang(text: str, lang: str) -> bool:
    """Rejects strongly mislabeled raw corpus files (e.g. C++/ObjC `.h` headers in `c`)."""
    if lang == "c":
        return not _C_NON_C_RE.search(text)
    return True


def load_jsonl(path: Path) -> list[dict[str, Any]]:
    with path.open("r", encoding="utf-8") as f:
        return [json.loads(line) for line in f if line.strip()]


def load_equiv_u8(path: Path) -> np.ndarray:
    raw = path.read_bytes()
    n, l = struct.unpack("<II", raw[:8])
    return np.frombuffer(raw, dtype=np.uint8, offset=8).reshape(n, l)


def _norm_hash(text: str) -> str:
    s = "\n".join(line.rstrip() for line in text[:2048].splitlines()).strip()
    return hashlib.sha1(s.encode("utf-8", errors="ignore")).hexdigest()[:16]


def _is_license_boilerplate(chunk: str, *, short: bool = False) -> bool:
    low = chunk.lower()
    if (
        "licensed to the apache software foundation" in low
        or "permission is hereby granted, free of charge" in low
        or "contributor license agreements" in low
        or "distributed under the license is distributed on an" in low
        or "unless required by applicable law" in low
        or "without warranties or conditions of any kind" in low
        or 'the software is provided "as is"' in low
        or "redistribution and use in source and binary forms" in low
        or "gnu general public license" in low
        or "mozilla public license" in low
    ):
        return True
    return short and ("spdx-license-identifier" in low or "all rights reserved" in low)


def _starts_inside_embed(lines: list[str], start: int, lang: str) -> bool:
    if start <= 0:
        return False
    if lang in ("md", "mdx", "typst"):
        in_fence = False
        fence_ch = ""
        fence_len = 0
        fm_delim: str | None = None
        for idx, ln in enumerate(lines[:start]):
            if lang in ("md", "mdx"):
                st = ln.strip()
                if idx == 0 and st in ("---", "+++"):
                    fm_delim = st
                    continue
                if fm_delim is not None:
                    if st == fm_delim:
                        fm_delim = None
                    continue
            s = ln.lstrip(" \t")
            if not s:
                continue
            ch = s[0]
            if ch == "`" or (lang in ("md", "mdx") and ch == "~"):
                run = 0
                while run < len(s) and s[run] == ch:
                    run += 1
                if run >= 3:
                    rest = s[run:]
                    if not in_fence:
                        if ch != "`" or "`" not in rest:
                            in_fence = True
                            fence_ch = ch
                            fence_len = run
                    elif ch == fence_ch and run >= fence_len and rest.strip() == "":
                        in_fence = False
        return in_fence or fm_delim is not None
    if lang == "asciidoc":
        in_delim: str | None = None
        for ln in lines[:start]:
            s = ln.strip()
            if len(s) >= 4 and s[0] in ("-", ".", "+") and set(s) == {s[0]}:
                if in_delim is None:
                    in_delim = s
                elif in_delim == s:
                    in_delim = None
        return in_delim is not None
    if lang in ("angular", "blade", "twig", "erb", "razor", "vue", "svelte", "astro", "html", "svg", "nunjucks", "liquid", "wxml", "jinja", "handlebars"):
        in_script = False
        in_style = False
        in_wxs = False
        in_fm = False
        for idx, ln in enumerate(lines[:start]):
            if lang == "astro":
                if idx == 0 and ln.strip() == "---":
                    in_fm = True
                    continue
                if in_fm:
                    if ln.strip() == "---":
                        in_fm = False
                    continue
            low = ln.lower()
            if "<script" in low and "</script" not in low:
                in_script = True
            elif "</script" in low:
                in_script = False
            if "<style" in low and "</style" not in low:
                in_style = True
            elif "</style" in low:
                in_style = False
            if lang == "wxml":
                if "<wxs" in low and "</wxs" not in low:
                    in_wxs = True
                elif "</wxs" in low:
                    in_wxs = False
        return in_script or in_style or in_wxs or in_fm
    return False


def _valid_slice_for_lang(chunk: str, lang: str) -> bool:
    if lang == "angular":
        return bool(_ANGULAR_SLICE_RE.search(chunk))
    if lang == "blade":
        return bool(_BLADE_SLICE_RE.search(chunk))
    if lang == "twig":
        return "{{" in chunk or "{%" in chunk or "{#" in chunk
    if lang == "erb":
        return "<%" in chunk
    if lang == "razor":
        return bool(_RAZOR_SLICE_RE.search(chunk))
    if lang == "csv":
        return "," in chunk
    if lang == "tsv":
        return "\t" in chunk
    if lang in ("vue", "html", "svg"):
        return "<" in chunk
    if lang == "svelte":
        return "<" in chunk or "{#" in chunk or "{/" in chunk or "{@" in chunk
    if lang == "astro":
        return "<" in chunk or "---" in chunk
    if lang == "wxml":
        return "<" in chunk or "{{" in chunk
    if lang == "nunjucks":
        return "{{" in chunk or "{%" in chunk or "{#" in chunk or "<" in chunk
    if lang == "liquid":
        return "{{" in chunk or "{%" in chunk or "<" in chunk
    if lang == "jinja":
        return "{{" in chunk or "{%" in chunk or "{#" in chunk
    if lang == "handlebars":
        return "{{" in chunk
    if lang == "md":
        return bool(_MD_SLICE_RE.search(chunk))
    if lang == "mdx":
        return "<" in chunk or "import " in chunk or "export " in chunk
    if lang == "codeowners":
        return "@" in chunk
    if lang == "just":
        return any(
            (":" in ln and not ln.lstrip().startswith("#"))
            or "{{" in ln
            or ln.lstrip().startswith(("@", "set ", "alias ", "export ", "import ", "mod "))
            for ln in chunk.splitlines()
        )
    if lang in ("gitignore", "gitattributes", "apache", "caddy"):
        return any(ln.strip() and not ln.strip().startswith("#") for ln in chunk.splitlines())
    return True


def _slice_text(text: str, rng: random.Random, kind: str, min_full: int = 15, lang: str = "") -> str | None:
    lines = text.splitlines()
    if kind == "full":
        out = text[:MAX_BYTES]
        return out if len(out.strip()) >= min_full else None
    if kind == "med":
        if len(lines) < 12:
            return None
        win = rng.randint(10, min(32, len(lines)))
        base_lo = min(max(1, len(lines) // 6), max(0, len(lines) - win))
        hi = max(base_lo, len(lines) - win)
        for attempt in range(8):
            lo = 0 if attempt >= 3 else base_lo
            start = rng.randint(lo, hi)
            if _starts_inside_embed(lines, start, lang):
                continue
            chunk = "\n".join(lines[start : start + win])[:MAX_BYTES]
            if len(chunk.strip()) < 60 or (lang != "plain" and _is_license_boilerplate(chunk)):
                continue
            if not _valid_slice_for_lang(chunk, lang):
                continue
            return chunk
        return None
    if kind == "short":
        if lang == "plain":
            non_empty = [ln.strip() for ln in lines if len(ln.strip()) >= 24]
            if non_empty and rng.random() < 0.45:
                line = rng.choice(non_empty)
                dot = line.find(". ")
                if 20 <= dot <= 160:
                    return line[: dot + 1]
                return line[:180]
        if len(lines) < 2:
            return None
        win = 1 if rng.random() < 0.25 else rng.randint(2, min(8, len(lines)))
        for _ in range(8):
            start = rng.randint(0, max(0, len(lines) - win))
            if _starts_inside_embed(lines, start, lang):
                continue
            chunk = "\n".join(lines[start : start + win])[:MAX_BYTES]
            stripped = chunk.strip()
            if len(stripped) < 20 or sum(1 for c in stripped if c.isalnum()) < 6:
                continue
            if lang != "plain" and _is_license_boilerplate(stripped, short=True):
                continue
            if not _valid_slice_for_lang(stripped, lang):
                continue
            return chunk
        return None
    return None


def _lang_rng(seed: int, lang: str) -> random.Random:
    digest = hashlib.sha256(f"{seed}:{lang}".encode("utf-8")).digest()
    return random.Random(int.from_bytes(digest[:8], "big"))


def _assign_repo_splits(
    by_repo: dict[str, list[dict[str, Any]]],
    rng: random.Random,
    val_frac: float,
    test_frac: float,
) -> tuple[list[dict[str, Any]], list[dict[str, Any]], list[dict[str, Any]]]:
    repos = sorted(by_repo.items(), key=lambda kv: kv[0])
    rng.shuffle(repos)
    total = sum(len(v) for _, v in repos)

    if len(repos) < 3:
        all_rows = [r for _, rows in repos for r in rows]
        rng.shuffle(all_rows)
        nv = max(1, int(round(len(all_rows) * val_frac)))
        nt = max(1, int(round(len(all_rows) * test_frac)))
        return all_rows[nv + nt :], all_rows[:nv], all_rows[nv : nv + nt]

    # Sort largest repos first (preserving random tie order) and assign each repo
    # to the split with the largest proportional deficit so huge repos never starve train.
    repos.sort(key=lambda kv: len(kv[1]), reverse=True)
    tr_frac = 1.0 - val_frac - test_frac
    buckets: list[list[dict[str, Any]]] = [[], [], []]  # tr, va, te
    targets = [tr_frac, val_frac, test_frac]

    # Guarantee at least one repo per split using the smallest two repos for val/test if needed.
    for _, rows in repos:
        deficits = [targets[i] - (len(buckets[i]) / total) for i in range(3)]
        pick = max(range(3), key=lambda i: deficits[i])
        buckets[pick].extend(rows)

    # Ensure non-empty val and test when a single mega-repo took almost everything.
    tr, va, te = buckets
    if not va or not te:
        tr, va, te = [], [], []
        va.extend(repos[-1][1])
        te.extend(repos[-2][1])
        for _, rows in repos[:-2]:
            deficits = [
                tr_frac - len(tr) / total,
                val_frac - len(va) / total,
                test_frac - len(te) / total,
            ]
            pick = max(range(3), key=lambda i: deficits[i])
            if pick == 0:
                tr.extend(rows)
            elif pick == 1:
                va.extend(rows)
            else:
                te.extend(rows)
    return tr, va, te


def _expand_split(
    raw_rows: list[dict[str, Any]],
    rng: random.Random,
    max_raw: int,
    med_ratio: float,
    short_ratio: float,
    *,
    med_count: int = 0,
    short_count: int = 0,
) -> list[dict[str, Any]]:
    rows = list(raw_rows)
    rng.shuffle(rows)
    rows = rows[:max_raw]
    out: list[dict[str, Any]] = []
    for r in rows:
        lang = r["lang"]
        repo = r["repo"]
        src = r.get("source", "hf")
        full = _slice_text(r["text"], rng, "full", min_full=8 if lang == "regex" else 15, lang=lang)
        if full is None:
            continue
        out.append({"lang": lang, "repo": repo, "regime": "full", "source": src, "text": full})
        seen_local = {full}
        if med_count > 0:
            for _ in range(med_count):
                m = _slice_text(r["text"], rng, "med", lang=lang)
                if m is not None and m not in seen_local:
                    seen_local.add(m)
                    out.append({"lang": lang, "repo": repo, "regime": "med", "source": src, "text": m})
        elif rng.random() < med_ratio:
            m = _slice_text(r["text"], rng, "med", lang=lang)
            if m is not None:
                out.append({"lang": lang, "repo": repo, "regime": "med", "source": src, "text": m})
        if short_count > 0:
            for _ in range(short_count):
                s = _slice_text(r["text"], rng, "short", lang=lang)
                if s is not None and s not in seen_local:
                    seen_local.add(s)
                    out.append({"lang": lang, "repo": repo, "regime": "short", "source": src, "text": s})
        elif rng.random() < short_ratio:
            s = _slice_text(r["text"], rng, "short", lang=lang)
            if s is not None:
                out.append({"lang": lang, "repo": repo, "regime": "short", "source": src, "text": s})
    return out


def build_splits(
    *,
    max_per_lang: int = 1200,
    val_frac: float = 0.12,
    test_frac: float = 0.18,
    seed: int = 42,
    quiet: bool = False,
) -> dict[str, int]:
    """Build strictly repo-disjoint train/val/test JSONL files from data/raw/*.jsonl."""
    rng = random.Random(seed)
    langs = load_languages()
    PROCESSED_DIR.mkdir(parents=True, exist_ok=True)

    by_lang_repo: dict[str, dict[str, list[dict[str, Any]]]] = {l: defaultdict(list) for l in langs}
    seen_global: set[str] = set()

    raw_files = sorted(RAW_DIR.glob("*.jsonl"))
    if not raw_files:
        raise SystemExit(
            f"Error: no raw corpus files found in {RAW_DIR}.\n"
            "Run `uv run --project tools/detect limn-detect pull-corpus` first."
        )

    for p in raw_files:
        with p.open("r", encoding="utf-8") as f:
            for line in f:
                if not line.strip():
                    continue
                r = json.loads(line)
                lang = r["lang"]
                if lang not in by_lang_repo:
                    continue
                if not valid_raw_for_lang(r["text"], lang):
                    continue
                h = _norm_hash(r["text"])
                if h in seen_global:
                    continue
                seen_global.add(h)
                by_lang_repo[lang][r["repo"]].append(r)

    train_all: list[dict[str, Any]] = []
    val_all: list[dict[str, Any]] = []
    test_all: list[dict[str, Any]] = []
    missing: list[str] = []

    if not quiet:
        print(f"{'Lang':12s} {'Repos':>5s} {'Raw':>6s} | {'Train':>6s} {'Val':>5s} {'Test':>5s}")
        print("-" * 52)

    for lang in langs:
        repos_map = by_lang_repo[lang]
        raw_total = sum(len(v) for v in repos_map.values())
        if raw_total == 0:
            missing.append(lang)
            if not quiet:
                print(f"{lang:12s} {0:5d} {0:6d} | MISSING!")
            continue

        lang_rng = _lang_rng(seed, lang)
        tr_raw, va_raw, te_raw = _assign_repo_splits(repos_map, lang_rng, val_frac, test_frac)
        if len(repos_map) >= 3:
            tr_r = {r["repo"] for r in tr_raw}
            va_r = {r["repo"] for r in va_raw}
            te_r = {r["repo"] for r in te_raw}
            assert tr_r.isdisjoint(te_r), f"repo leak train/test in {lang}"
            assert va_r.isdisjoint(te_r), f"repo leak val/test in {lang}"
            assert tr_r.isdisjoint(va_r), f"repo leak train/val in {lang}"

        cap_tr = int(max_per_lang * (1.0 - val_frac - test_frac))
        cap_va = max(40, int(max_per_lang * val_frac))
        cap_te = max(60, int(max_per_lang * test_frac))
        med_r = 0.0 if lang == "regex" else 0.55
        short_r = 0.0 if lang == "regex" else 0.45

        is_small = len(tr_raw) < 400
        tr_med = 0 if lang == "regex" else (2 if is_small else 1)
        tr_short = 0 if lang == "regex" else (3 if is_small else 2)
        tr_exp = _expand_split(tr_raw, lang_rng, cap_tr, 0.0, 0.0, med_count=tr_med, short_count=tr_short)
        va_exp = _expand_split(va_raw, lang_rng, cap_va, med_r, short_r)
        te_exp = _expand_split(te_raw, lang_rng, cap_te, med_r, short_r)

        train_all.extend(tr_exp)
        val_all.extend(va_exp)
        test_all.extend(te_exp)
        if not quiet:
            print(f"{lang:12s} {len(repos_map):5d} {raw_total:6d} | {len(tr_exp):6d} {len(va_exp):5d} {len(te_exp):5d}")

    rng.shuffle(train_all)
    rng.shuffle(val_all)
    rng.shuffle(test_all)

    for name, rows in [("train", train_all), ("val", val_all), ("test", test_all)]:
        out_p = PROCESSED_DIR / f"{name}.jsonl"
        with out_p.open("w", encoding="utf-8") as f:
            for r in rows:
                f.write(json.dumps(r, ensure_ascii=False) + "\n")

    print(
        f"Dataset splits -> train={len(train_all)}, val={len(val_all)}, test={len(test_all)} "
        f"(total={len(train_all) + len(val_all) + len(test_all)}, langs={len(langs) - len(missing)}/{len(langs)})"
    )
    if missing:
        print("WARNING: missing languages:", missing)
    return {"train": len(train_all), "val": len(val_all), "test": len(test_all)}


def run_repo_cmd(cwd: Path, cmd: str, env: dict[str, str] | None = None) -> None:
    """Run a toolchain command directly if `go` and `bun` are on PATH, else via devenv shell."""
    full_env = {**os.environ, **(env or {})}
    if shutil.which("go") and shutil.which("bun"):
        subprocess.run(["bash", "-c", cmd], cwd=cwd, env=full_env, check=True)
        return
    if shutil.which("devenv"):
        wrapped = f"cd {cwd} && {cmd}"
        subprocess.run(["devenv", "shell", "--", "bash", "-c", wrapped], cwd=REPO_ROOT, env=full_env, check=True)
        return
    subprocess.run(["bash", "-c", cmd], cwd=cwd, env=full_env, check=True)


def rebuild_scorer() -> None:
    """Build tools/detect/scorer/scorer against the checked-out limn Go module."""
    run_repo_cmd(ROOT, f"go build -o {SCORER_BIN} ./scorer")


def list_limn_languages() -> list[str]:
    """Return canonical sorted language names registered in limn's Go lang.All()."""
    rebuild_scorer()
    out = subprocess.check_output([str(SCORER_BIN), "-list-langs"], text=True)
    return sorted(json.loads(out))


def run_scorer(workers: int = 16) -> None:
    """Compute exact highlight-equivalence matrices across train/val/test."""
    print("Building Go highlight scorer...")
    rebuild_scorer()

    for split in ("val", "test", "train"):
        subprocess.run(
            [
                str(SCORER_BIN),
                "-in", str(PROCESSED_DIR / f"{split}.jsonl"),
                "-langs", str(CONFIG_PATH),
                "-out-equiv", str(PROCESSED_DIR / f"{split}_equiv.u8"),
                "-workers", str(workers),
            ],
            check=True,
        )
