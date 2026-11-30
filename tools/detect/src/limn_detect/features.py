"""Single-pass, zero-alloc, language-agnostic feature extractor (v5) for limn-detect.

Contains zero hardcoded language names or keyword whitelists inside the scanner.
Deterministic shebang/header fast paths live in configuration/generated tables.
"""

from __future__ import annotations

from collections import Counter
from concurrent.futures import ProcessPoolExecutor

MAX_BYTES = 4096

# Fast O(1) shebang and unambiguous header rules (exported as data to target runtimes).
SHEBANG_RULES: list[tuple[bytes, str]] = [
    (b"bash", "bash"),
    (b"zsh", "bash"),
    (b"fish", "bash"),
    (b"pwsh", "powershell"),
    (b"/sh", "bash"),
    (b" sh", "bash"),
    (b"\tsh", "bash"),
    (b"python", "py"),
    (b"node", "js"),
    (b"deno", "js"),
    (b"bun", "js"),
    (b"ruby", "rb"),
    (b"lua", "lua"),
    (b"php", "php"),
    (b"Rscript", "r"),
]

HARD_PREFIX_RULES: list[tuple[bytes, str, bool]] = [
    (b"<?php", "php", False),
    (b"<?xml", "xml", False),
    (b"<!doctype html", "html", True),
    (b"diff --git ", "diff", False),
    (b"HTTP/1.", "http", False),
    (b"HTTP/2", "http", False),
]


def _trim_ascii_ws(b: bytes) -> bytes:
    ts = 0
    n = len(b)
    while ts < n and b[ts] in (32, 9, 10, 13):
        ts += 1
    te = n
    while te > ts and b[te - 1] in (32, 9, 10, 13):
        te -= 1
    return b[ts:te]


def check_fast_prefix(text: str) -> str | None:
    """Deterministic O(1) fast path for unambiguous shebangs and headers (byte-exact)."""
    b = _trim_ascii_ws(text[:MAX_BYTES].encode("utf-8", errors="ignore")[:MAX_BYTES])
    if not b:
        return "plain"
    if b.startswith(b"#!"):
        nl = b.find(10)
        line = b if nl < 0 else b[:nl]
        for needle, lang in SHEBANG_RULES:
            if needle in line:
                return lang
    low_head = b[:32].lower()
    for pfx, lang, fold in HARD_PREFIX_RULES:
        if fold:
            if low_head.startswith(pfx):
                return lang
        elif b.startswith(pfx):
            return lang
    return None


def _is_alpha(c: int) -> bool:
    return (65 <= c <= 90) or (97 <= c <= 122)


def _is_digit(c: int) -> bool:
    return 48 <= c <= 57


def _is_ident_start(c: int) -> bool:
    return _is_alpha(c) or c == 95


def _is_ident_cont(c: int) -> bool:
    return _is_alpha(c) or _is_digit(c) or c == 95


def extract_features(text: str, mode: str = "binary") -> dict[str, float]:
    """Extract purely language-agnostic lexical & structural features from UTF-8 text[:4096]."""
    b = text[:MAX_BYTES].encode("utf-8", errors="ignore")[:MAX_BYTES]
    n = len(b)
    counts: Counter[str] = Counter()

    ts = 0
    while ts < n and b[ts] in (32, 9, 10, 13):
        ts += 1
    te = n
    while te > ts and b[te - 1] in (32, 9, 10, 13):
        te -= 1
    if ts >= te:
        return {"F:empty": 1.0}

    # Global envelope shapes.
    first_b, last_b = b[ts], b[te - 1]
    if first_b == 123 and last_b == 125:
        counts["F:wrap_brace"] += 1
    elif first_b == 91 and last_b == 93:
        counts["F:wrap_bracket"] += 1
    elif first_b == 60 and last_b == 62:
        counts["F:wrap_angle"] += 1

    if b[ts : ts + 4] == b"---\n" and b"\n---" in b[ts + 4 :]:
        counts["F:frontmatter"] += 1

    i = 0
    non_empty_lines = 0
    semi_eol_lines = 0
    colon_eol_lines = 0
    brace_eol_lines = 0
    tab_indent_lines = 0
    space2_indent_lines = 0
    space4_indent_lines = 0
    key_colon_lines = 0
    key_eq_lines = 0
    dot_key_eq_lines = 0
    digit_bol_lines = 0
    col0_pm_lines = 0
    bracket_lines = 0
    quoted_colon_hits = 0
    brace_count = 0
    brace_depth = 0
    max_brace_depth = 0
    punct_chars = 0
    alpha_chars = 0
    non_ascii_bytes = 0
    non_ws_chars = 0
    word_count = 0
    lower_word_count = 0
    upper_word_count = 0
    camel_word_count = 0
    snake_word_count = 0
    prose_punct_hits = 0
    ts_hits = 0
    dotted_quad_hits = 0
    upper_tags = 0
    close_tags = 0
    at_line_start = True

    while i < n:
        c = b[i]

        if at_line_start:
            line_start_pos = i
            indent_spaces = 0
            if c == 9:
                tab_indent_lines += 1
            while i < n and (b[i] == 32 or b[i] == 9):
                if b[i] == 32:
                    indent_spaces += 1
                i += 1
            if i >= n:
                break
            if b[i] == 10 or b[i] == 13:
                i += 1
                continue
            at_line_start = False
            non_empty_lines += 1
            if indent_spaces == 2:
                space2_indent_lines += 1
            elif indent_spaces == 4:
                space4_indent_lines += 1

            nl = b.find(10, i)
            le = n if nl < 0 else nl
            rle = le
            while rle > i and b[rle - 1] in (32, 9, 13):
                rle -= 1
            if rle > i:
                end_ch = b[rle - 1]
                if end_ch == 59:
                    semi_eol_lines += 1
                elif end_ch == 58:
                    colon_eol_lines += 1
                elif end_ch == 123 or end_ch == 125:
                    brace_eol_lines += 1

            c0 = b[i]
            if _is_digit(c0):
                digit_bol_lines += 1
            elif _is_ident_start(c0):
                j = i + 1
                lw_up = 65 <= c0 <= 90
                lw_lo = 97 <= c0 <= 122
                while j < le and _is_ident_cont(b[j]):
                    cj = b[j]
                    if 65 <= cj <= 90:
                        lw_up = True
                    elif 97 <= cj <= 122:
                        lw_lo = True
                    j += 1
                if j - i <= 24:
                    lw = b[i:j].decode("ascii")
                    counts["LW:" + lw] += 1
                    if lw_up and not lw_lo:
                        counts["LWL:" + lw.lower()] += 1
                    k = j
                    has_dot = False
                    while k < le and (b[k] == 45 or b[k] == 46):
                        if b[k] == 46:
                            has_dot = True
                        k += 1
                        while k < le and _is_ident_cont(b[k]):
                            k += 1
                    ks = k
                    while ks < le and (b[ks] == 32 or b[ks] == 9):
                        ks += 1
                    if ks < le and b[ks] == 58 and (ks + 1 == le or b[ks + 1] in (32, 9, 13)):
                        key_colon_lines += 1
                    elif ks < le and b[ks] == 61 and (ks + 1 == le or b[ks + 1] != 61):
                        key_eq_lines += 1
                        if has_dot:
                            dot_key_eq_lines += 1
                    if j - i <= 14:
                        k2 = j
                        while k2 < le and (b[k2] == 32 or b[k2] == 9):
                            k2 += 1
                        if k2 > j and k2 < le:
                            c2 = b[k2]
                            if _is_ident_start(c2):
                                k3 = k2 + 1
                                while k3 < le and _is_ident_cont(b[k3]):
                                    k3 += 1
                                if k3 - k2 <= 14:
                                    counts["LW2:" + lw + " " + b[k2:k3].decode("ascii")] += 1
                            elif c2 == 34:
                                counts["LW2:" + lw + ' "'] += 1
                            elif c2 == 123:
                                counts["LW2:" + lw + " {"] += 1
            elif 33 <= c0 < 128:
                if c0 == 91 and rle - i >= 3 and b[rle - 1] == 93:
                    inner = b[i + 1 : rle - 1]
                    if b"," not in inner and b'"' not in inner and b"{" not in inner:
                        bracket_lines += 1
                j = i
                while j < le and j - i < 3 and 33 <= b[j] < 128 and not _is_ident_cont(b[j]):
                    j += 1
                if j > i:
                    lp = b[i:j].decode("ascii")
                    counts["LP:" + lp] += 1
                    if len(lp) >= 2:
                        counts["LP:" + lp[:1]] += 1
                    if i == line_start_pos and c0 in (43, 45) and j - i == 1:
                        col0_pm_lines += 1
            c = b[i]

        if c == 10:
            at_line_start = True
            i += 1
            continue
        if c in (32, 9, 13):
            i += 1
            continue

        non_ws_chars += 1

        # Non-ASCII UTF-8 bytes (counted as text, not punctuation).
        if c >= 128:
            j = i + 1
            while j < n and b[j] >= 128:
                j += 1
            run = j - i
            non_ascii_bytes += run
            non_ws_chars += run - 1
            i = j
            continue

        # Identifiers and generic immediate-follower tokens.
        if _is_ident_start(c):
            j = i + 1
            has_upper = 65 <= c <= 90
            has_lower = 97 <= c <= 122
            has_under = c == 95
            while j < n and _is_ident_cont(b[j]):
                cj = b[j]
                if 65 <= cj <= 90:
                    has_upper = True
                elif 97 <= cj <= 122:
                    has_lower = True
                elif cj == 95:
                    has_under = True
                j += 1
            wlen = j - i
            alpha_chars += wlen
            non_ws_chars += wlen - 1
            word_count += 1
            if has_lower and not has_upper and not has_under:
                lower_word_count += 1
            if has_upper and has_lower:
                camel_word_count += 1
            if has_upper and not has_lower and wlen >= 2:
                upper_word_count += 1
            if has_under and wlen >= 3:
                snake_word_count += 1

            if wlen <= 24:
                w = b[i:j].decode("ascii")
                counts["W:" + w] += 1
                if has_upper and not has_lower:
                    counts["WL:" + w.lower()] += 1
                if j < n:
                    nx = b[j]
                    if nx == 33:
                        counts["WA:" + w + "!"] += 1
                    elif nx == 58:
                        if j + 1 < n and b[j + 1] == 58:
                            counts["WA:" + w + "::"] += 1
                        else:
                            counts["WA:" + w + ":"] += 1
                            t0 = j + 1
                            while t0 < n and (b[t0] == 32 or b[t0] == 9):
                                t0 += 1
                            if t0 < n and _is_ident_start(b[t0]):
                                t1 = t0 + 1
                                while t1 < n and _is_ident_cont(b[t1]):
                                    t1 += 1
                                if t1 - t0 <= 16:
                                    counts["TCOL:" + b[t0:t1].decode("ascii")] += 1
                    elif nx == 40:
                        counts["WA:" + w + "("] += 1
                    elif nx == 46 and j + 1 < n and _is_alpha(b[j + 1]):
                        counts["WA:" + w + "."] += 1
                    elif nx == 61 and (j + 1 >= n or b[j + 1] != 61):
                        counts["WA:" + w + "="] += 1
                    elif nx == 60 and j + 1 < n and _is_alpha(b[j + 1]):
                        counts["WA:" + w + "<"] += 1
                    elif (nx == 34 or nx == 39) and wlen == 1:
                        counts["WA:" + w + '"'] += 1
                    elif nx == 45 and j + 1 < n and b[j + 1] == 62:
                        counts["WA:" + w + "->"] += 1
                    elif nx == 45 and j + 1 < n and _is_alpha(b[j + 1]):
                        k = j + 1
                        while k < n and (_is_ident_cont(b[k]) or b[k] == 45):
                            k += 1
                        if k - i <= 24:
                            counts["WH:" + b[i:k].decode("ascii")] += 1
                            if wlen <= 6:
                                counts["WA:" + w + "-"] += 1
            i = j
            continue

        # Numbers, generic numeric suffixes, and timestamp / dotted-quad shapes.
        if _is_digit(c):
            j = i + 1
            dots = 0
            while j < n and (_is_digit(b[j]) or b[j] in (46, 95, 120, 88)):
                if b[j] == 46:
                    dots += 1
                j += 1
            if dots == 3 and j - i <= 15:
                dotted_quad_hits += 1
            if j - i == 4 and i + 9 < n and b[i + 4] in (45, 47) and _is_digit(b[i + 5]) and _is_digit(b[i + 6]) and b[i + 7] == b[i + 4]:
                ts_hits += 1
            elif j - i == 2 and i + 7 < n and b[i + 2] == 58 and _is_digit(b[i + 3]) and _is_digit(b[i + 4]) and b[i + 5] == 58:
                ts_hits += 1
            elif j - i == 6 and i + 12 < n and b[i + 6] == 32 and _is_digit(b[i + 7]) and _is_digit(b[i + 8]) and _is_digit(b[i + 12]):
                ts_hits += 1
            if j < n and (_is_alpha(b[j]) or b[j] == 37):
                u = j
                while u < n and (_is_alpha(b[u]) or b[u] == 37) and u - j < 5:
                    u += 1
                if u >= n or not _is_ident_cont(b[u]):
                    counts["U:" + b[j:u].decode("ascii")] += 1
            non_ws_chars += j - i - 1
            i = j
            continue

        # Quoted strings and quoted-key shape.
        if c == 34 or c == 39:
            q = c
            punct_chars += 1
            counts["S:" + chr(q)] += 1
            if i + 2 < n and b[i + 1] == q and b[i + 2] == q:
                counts["S:" + chr(q) * 3] += 1
                i += 3
                continue
            j = i + 1
            while j < n and j - i < 80 and b[j] != q and b[j] != 10:
                if b[j] == 92 and j + 1 < n:
                    j += 2
                    continue
                j += 1
            if j < n and b[j] == q:
                k = j + 1
                while k < n and (b[k] == 32 or b[k] == 9):
                    k += 1
                if k < n and b[k] == 58:
                    quoted_colon_hits += 1
                i = j + 1
                continue
            i += 1
            continue

        # Punctuation, braces, sigil-prefixed identifiers, angle-bracket tags, symbol runs.
        punct_chars += 1
        if c == 123:
            brace_count += 1
            brace_depth += 1
            if brace_depth > max_brace_depth:
                max_brace_depth = brace_depth
        elif c == 125:
            brace_count += 1
            if brace_depth > 0:
                brace_depth -= 1

        if (c == 46 or c == 44) and i + 1 < n and b[i + 1] == 32:
            prose_punct_hits += 1

        if c in (64, 36, 35, 92, 58, 37) and i + 1 < n:
            nx = b[i + 1]
            if _is_alpha(nx) or nx == 95:
                j = i + 2
                while j < n and (_is_ident_cont(b[j]) or (c in (64, 35, 36) and b[j] == 45)):
                    j += 1
                if j - i <= 24:
                    pw = b[i:j].decode("ascii")
                    counts["P:" + pw] += 1
                    counts["S:" + chr(c)] += 1
                    counts["PFX:" + chr(c)] += 1
                    if j < n and b[j] == 58:
                        counts["PFX:" + chr(c) + ":"] += 1
                    i = j
                    continue

        if c == 60 and i + 1 < n:
            nx = b[i + 1]
            if nx == 47 and i + 2 < n and _is_alpha(b[i + 2]):
                close_tags += 1
                j = i + 2
                while j < n and (_is_ident_cont(b[j]) or b[j] in (45, 58)):
                    j += 1
                if j - i <= 24:
                    counts["TC:" + b[i + 2 : j].decode("ascii").lower()] += 1
                counts["S:</"] += 1
                i = j
                continue
            elif _is_alpha(nx):
                j = i + 1
                while j < n and (_is_ident_cont(b[j]) or b[j] in (45, 58)):
                    j += 1
                if j < n and b[j] in (32, 9, 10, 13, 62, 47):
                    tag = b[i + 1 : j].decode("ascii")
                    if 65 <= nx <= 90:
                        upper_tags += 1
                    if len(tag) <= 20:
                        tlow = tag.lower()
                        counts["T:" + tlow] += 1
                        col = tlow.find(":")
                        if col > 0:
                            counts["T:" + tlow[: col + 1]] += 1

        j = i + 1
        while (
            j < n
            and j - i < 3
            and 33 <= b[j] < 128
            and not _is_ident_cont(b[j])
            and b[j] not in (34, 39)
        ):
            j += 1
        if 33 <= c < 128:
            sym = b[i:j].decode("ascii")
            counts["S:" + sym] += 1
            if len(sym) == 3:
                counts["S:" + sym[:2]] += 1
            if len(sym) >= 2:
                counts["S:" + sym[:1]] += 1
        non_ws_chars += j - i - 1
        i = j

    # Generic structural summary bins.
    if non_empty_lines <= 1:
        counts["F:single_line"] += 1
    elif non_empty_lines <= 4:
        counts["F:few_lines"] += 1

    if non_empty_lines > 0:
        if semi_eol_lines >= 2 or (semi_eol_lines / non_empty_lines) >= 0.35:
            counts["F:semi_eol"] += 1
        if colon_eol_lines >= 2 or (colon_eol_lines / non_empty_lines) >= 0.25:
            counts["F:colon_eol"] += 1
        if brace_eol_lines >= 2:
            counts["F:brace_eol"] += 1
        if tab_indent_lines >= 2:
            counts["F:tab_indent"] += 1
        if space2_indent_lines >= 2 or (non_empty_lines <= 5 and space2_indent_lines >= 1):
            counts["F:space2_indent"] += 1
        if space4_indent_lines >= 2 or (non_empty_lines <= 5 and space4_indent_lines >= 1):
            counts["F:space4_indent"] += 1
        if col0_pm_lines >= 1:
            counts["F:col0_pm"] += 1
        if col0_pm_lines >= 3:
            counts["F:col0_pm_many"] += 1
        if key_colon_lines >= 2 or (non_empty_lines <= 5 and key_colon_lines >= 1):
            counts["F:key_colon"] += 1
        if key_eq_lines >= 2 or (non_empty_lines <= 5 and key_eq_lines >= 1):
            counts["F:key_eq"] += 1
        if dot_key_eq_lines >= 2 or (non_empty_lines <= 5 and dot_key_eq_lines >= 1):
            counts["F:dot_key_eq"] += 1
        if digit_bol_lines >= 2:
            counts["F:digit_bol"] += 1
        if digit_bol_lines >= 2 and (digit_bol_lines / non_empty_lines) >= 0.5:
            counts["F:digit_bol_most"] += 1

    if bracket_lines >= 1:
        counts["F:bracket_line"] += 1
    if quoted_colon_hits >= 1:
        counts["F:quoted_colon"] += 1
    if quoted_colon_hits >= 3:
        counts["F:quoted_colon_many"] += 1
    if brace_count == 0:
        counts["F:no_braces"] += 1
    elif brace_count >= 4:
        counts["F:many_braces"] += 1
    if max_brace_depth >= 2:
        counts["F:brace_depth_2"] += 1
    if max_brace_depth >= 3:
        counts["F:brace_depth_3"] += 1
    if ts_hits >= 1:
        counts["F:timestamp"] += 1
    if ts_hits >= 3:
        counts["F:timestamp_many"] += 1
    if dotted_quad_hits >= 1:
        counts["F:dotted_quad"] += 1
    if upper_tags >= 1:
        counts["F:upper_tag"] += 1
    if close_tags >= 1:
        counts["F:close_tag"] += 1

    if non_ws_chars > 0:
        punct_ratio = punct_chars / non_ws_chars
        text_ratio = (alpha_chars + non_ascii_bytes) / non_ws_chars
        if punct_ratio < 0.06:
            counts["F:punct_very_low"] += 1
        elif punct_ratio < 0.14:
            counts["F:punct_low"] += 1
        elif punct_ratio > 0.30:
            counts["F:punct_high"] += 1
        if text_ratio > 0.78 and punct_ratio < 0.08 and (prose_punct_hits >= 2 or non_ascii_bytes >= 12):
            counts["F:prose_like"] += 1
        if (
            word_count >= 4
            and lower_word_count / word_count >= 0.65
            and punct_ratio < 0.08
            and brace_count == 0
        ):
            counts["F:prose_sentence"] += 1
    if word_count >= 5:
        if camel_word_count / word_count >= 0.20:
            counts["F:camel_case"] += 1
        if snake_word_count / word_count >= 0.20:
            counts["F:snake_case"] += 1
        if upper_word_count / word_count >= 0.25:
            counts["F:upper_words"] += 1

    if mode == "binary":
        return {k: 1.0 for k in counts}
    if mode == "count2":
        return {k: float(min(v, 2)) for k, v in counts.items()}
    out: dict[str, float] = {}
    for k, v in counts.items():
        if v == 1:
            out[k] = 1.0
        elif v <= 3:
            out[k] = 1.5
        else:
            out[k] = 2.0
    return out


def _extract_chunk(args: tuple[list[str], str]) -> list[dict[str, float]]:
    texts, mode = args
    return [extract_features(t, mode=mode) for t in texts]


def extract_all_parallel(texts: list[str], mode: str = "binary", workers: int = 8) -> list[dict[str, float]]:
    n = len(texts)
    if n < 2000 or workers <= 1:
        return [extract_features(t, mode=mode) for t in texts]
    chunk_sz = max(500, (n + workers * 2 - 1) // (workers * 2))
    chunks = [(texts[i : i + chunk_sz], mode) for i in range(0, n, chunk_sz)]
    out: list[dict[str, float]] = []
    with ProcessPoolExecutor(max_workers=workers) as ex:
        for res in ex.map(_extract_chunk, chunks):
            out.extend(res)
    return out
