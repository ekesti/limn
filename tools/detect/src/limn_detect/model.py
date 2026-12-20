"""4-stage L2-hypersphere sparse int8 detector trainer & pure-integer predictor.

Pipeline:
  Stage 1: Exact second-order L-BFGS convex warm-start on L2-normalized v4 binary features
  Stage 2: Class-normalized expected-logit-impact sparse pruning
  Stage 3: Clean-plain Highlight-Equivalence Multi-Positive Mixed Loss + int8 STE QAT (decoupled AdamW)
  Stage 4: Validation-only plain bias calibration (false_plain_rate <= 0.8%)
"""

from __future__ import annotations

import gzip
import hashlib
import json
import math
import pickle
import time
from collections import Counter
from pathlib import Path
from typing import Any

import numpy as np
from scipy import sparse
from sklearn.linear_model import LogisticRegression

from .dataset import load_equiv_u8, load_jsonl
from .export import pack_binary_blob
from .features import check_fast_prefix, extract_all_parallel
from .paths import ARTIFACTS_DIR, CACHE_DIR, PROCESSED_DIR, load_languages, load_popularity_tiers

# Base (features, nnz) budgets calibrated for 59 languages; auto-scales gently as languages grow.
# Preserves the exact 7*f + 2*nnz byte budget per tier while allocating more features for RigL-sharpened nnz.
SIZE_TIERS: dict[str, tuple[int, int]] = {
    "24kb": (1460, 7090),
    "32kb": (1950, 9775),
    "41kb": (2450, 12425),
    "52kb": (2940, 16110),
    "62kb": (3430, 19795),
    "80kb": (4040, 25410),
}


def _root_repo(repo: str) -> str:
    """Collapse subpath repo IDs (e.g. gh:owner/repo/subpath) to their root repository."""
    if not repo:
        return ""
    parts = repo.split("/")
    return "/".join(parts[:2]) if len(parts) >= 2 else repo


def _compute_root_repo_stats(
    feat_sets: list[set[str]],
    y: np.ndarray,
    repos: list[str],
    vmap: dict[str, int],
    num_langs: int,
) -> tuple[np.ndarray, np.ndarray, np.ndarray]:
    """Compute per-language, global-feature, and per-(feature, class) distinct root-repo counts."""
    n_f = len(vmap)
    root_ids: dict[str, int] = {}
    sample_rid = np.empty(len(repos), dtype=np.int32)
    lang_roots: list[set[int]] = [set() for _ in range(num_langs)]
    for si, rp in enumerate(repos):
        rr = _root_repo(rp)
        rid = root_ids.get(rr)
        if rid is None:
            rid = len(root_ids)
            root_ids[rr] = rid
        sample_rid[si] = rid
        if rr:
            lang_roots[int(y[si])].add(rid)

    lang_root_cnt = np.array([len(s) for s in lang_roots], dtype=np.int32)
    global_sets: list[set[int]] = [set() for _ in range(n_f)]
    cls_sets: dict[tuple[int, int], set[int]] = {}
    for si, fs in enumerate(feat_sets):
        rid = int(sample_rid[si])
        ci = int(y[si])
        for k in fs:
            fi = vmap.get(k)
            if fi is None:
                continue
            gs = global_sets[fi]
            if len(gs) < 6:
                gs.add(rid)
            key = (fi, ci)
            cs = cls_sets.get(key)
            if cs is None:
                cls_sets[key] = {rid}
            elif len(cs) < 6:
                cs.add(rid)

    global_rc = np.array([len(s) for s in global_sets], dtype=np.uint8)
    cls_rc = np.zeros((n_f, num_langs), dtype=np.uint8)
    for (fi, ci), s in cls_sets.items():
        cls_rc[fi, ci] = len(s)
    return lang_root_cnt, global_rc, cls_rc


def _entry_repo_mults(
    vocab: list[str],
    global_rc: np.ndarray,
    cls_rc: np.ndarray,
    lang_root_cnt: np.ndarray,
) -> tuple[np.ndarray, np.ndarray]:
    """Build 2D positive/negative repo-diversity multipliers blocking single-repo positive ghosts."""
    n_f, num_langs = cls_rc.shape
    is_struct = np.array([k.startswith(("F:", "S:", "LP:")) for k in vocab], dtype=bool)
    lrc = lang_root_cnt[None, :]
    cap = np.minimum(5, np.maximum(1, lrc))

    pos_mult = np.where(cls_rc >= cap, 1.0, 0.75 + 0.05 * cls_rc.astype(np.float32)).astype(np.float32)
    pos_mult = np.where((lrc >= 2) & (lrc < 4) & (cls_rc <= 1), 0.50, pos_mult)
    pos_mult = np.where((lrc >= 4) & (cls_rc <= 1), 0.0, pos_mult)
    pos_mult[is_struct, :] = 1.0

    neg_vec = np.where(is_struct | (global_rc >= 5), 1.0, 0.75 + 0.05 * global_rc.astype(np.float32)).astype(np.float32)
    neg_mult = np.broadcast_to(neg_vec[:, None], (n_f, num_langs)).copy()
    return pos_mult, neg_mult


def build_vocab(
    feat_sets: list[set[str]],
    y: np.ndarray,
    num_langs: int,
    *,
    langs: list[str] | None = None,
    repos: list[str] | None = None,
    min_df: int = 4,
    max_vocab: int = 35000,
) -> tuple[list[str], dict[str, int]]:
    """Select candidate vocabulary by per-class specificity with root-repo diversity filtering."""
    df: Counter[str] = Counter()
    feat_repos: dict[str, set[str]] = {}
    lang_repos: list[set[str]] = [set() for _ in range(num_langs)]
    for si, fs in enumerate(feat_sets):
        repo = _root_repo(repos[si]) if repos is not None else ""
        if repo:
            lang_repos[int(y[si])].add(repo)
        for k in fs:
            df[k] += 1
            if repo:
                s = feat_repos.get(k)
                if s is None:
                    feat_repos[k] = {repo}
                elif len(s) < 6:
                    s.add(repo)

    lang_repo_cnt = np.array([len(s) for s in lang_repos], dtype=np.int32)
    repo_counts = {k: len(s) for k, s in feat_repos.items()}

    kept: list[str] = []
    for k, c in df.items():
        if k.startswith(("F:", "S:", "LP:")):
            if c >= 3:
                kept.append(k)
        elif c >= min_df:
            kept.append(k)

    feat_idx = {k: i for i, k in enumerate(kept)}
    n_f = len(kept)
    rows_i: list[int] = []
    cols_i: list[int] = []
    for si, fs in enumerate(feat_sets):
        ci = int(y[si])
        for k in fs:
            fi = feat_idx.get(k)
            if fi is not None:
                rows_i.append(fi)
                cols_i.append(ci)

    mat = sparse.coo_matrix(
        (np.ones(len(rows_i), dtype=np.float32), (rows_i, cols_i)),
        shape=(n_f, num_langs),
    ).toarray()
    cls_n = np.maximum(np.bincount(y, minlength=num_langs).astype(np.float32), 1.0)
    p_f_given_c = mat / cls_n[None, :]
    dom_cls = p_f_given_c.argmax(axis=1)

    struct_mask = np.array([k.startswith(("F:", "S:", "LP:")) for k in kept], dtype=bool)
    if repos is None:
        elig_mask = np.ones(n_f, dtype=bool)
    else:
        elig_mask = struct_mask.copy()
        for i, k in enumerate(kept):
            if not struct_mask[i]:
                lrc = int(lang_repo_cnt[dom_cls[i]])
                req = 3 if lrc >= 8 else min(2, max(1, lrc))
                if repo_counts.get(k, 0) >= req:
                    elig_mask[i] = True

    # Compute class-balanced mutual information I(F; C), information gain ratio I(F; C)/H(F),
    # and per-class specificity in chunks. Weighting MI by (I/H)^2 with an I/H floor admits
    # concentrated multi-language keywords (LW:package, W:String, W:self, LW:use, W:None, ...)
    # while rejecting high-entropy prose stopwords (W:the, W:a, W:of, W:without, ...) that
    # otherwise flood Stage 2's sparse nnz budget at the expense of syntax symbols.
    mi = np.zeros(n_f, dtype=np.float32)
    igr = np.zeros(n_f, dtype=np.float32)
    spec_mat = np.zeros((n_f, num_langs), dtype=np.float32)
    eps = np.float32(1e-12)
    inv_log2 = np.float32(1.0 / math.log(2.0))
    for st in range(0, n_f, 32768):
        en = min(n_f, st + 32768)
        pf = p_f_given_c[st:en]
        pf1 = np.clip(pf.mean(axis=1, keepdims=True), eps, np.float32(1.0) - eps)
        pf0 = np.float32(1.0) - pf1
        pf0_c = np.float32(1.0) - pf
        t1 = np.where(pf > 0.0, pf * np.log(np.maximum(pf, eps) / pf1), 0.0)
        t0 = np.where(pf0_c > 0.0, pf0_c * np.log(np.maximum(pf0_c, eps) / pf0), 0.0)
        mi_chunk = (t1 + t0).mean(axis=1) * inv_log2
        hf_chunk = (-(pf1 * np.log(pf1) + pf0 * np.log(pf0)).ravel()) * inv_log2
        mi[st:en] = mi_chunk
        igr[st:en] = mi_chunk / np.maximum(hf_chunk, np.float32(1e-6))
        p_c_bal = pf / (pf.sum(axis=1, keepdims=True) + np.float32(1e-6))
        spec_mat[st:en] = p_c_bal * np.sqrt(pf)
    mi_conc = mi * (igr * igr)

    pair_boost = np.zeros(n_f, dtype=np.float32)
    if langs is not None:
        lang_to_id = {l: i for i, l in enumerate(langs)}
        sibling_pairs = (("ts", "js"), ("ts", "arkts"), ("tsx", "jsx"), ("cpp", "c"), ("scss", "css"))
        for a, b in sibling_pairs:
            ia, ib = lang_to_id.get(a), lang_to_id.get(b)
            if ia is not None and ib is not None:
                pair_boost = np.maximum(pair_boost, np.abs(p_f_given_c[:, ia] - p_f_given_c[:, ib]))

    # Reject diffuse low-concentration words (e.g. English stopwords W:the/W:a/W:of/W:in/W:is/W:and
    # with I/H <= 0.092) across all lexical passes so they cannot sneak in via sibling pairs or
    # prose-class round-robin and steal sparse nnz budget from syntax symbols.
    elig_mask &= struct_mask | (igr >= 0.095)

    selected_mask = np.zeros(n_f, dtype=bool)
    # 1. Always keep structural features.
    selected_mask |= struct_mask
    n_sel = int(selected_mask.sum())

    # 2. Reserve ~20% of remaining budget for concentrated multi-language features (I/H >= 0.125).
    rem = max(0, max_vocab - n_sel)
    mi_quota = min(12000, int(round(rem * 0.20)))
    cand_mi = np.flatnonzero(elig_mask & ~selected_mask & (igr >= 0.125))
    if mi_quota > 0 and cand_mi.size > 0:
        if cand_mi.size > mi_quota:
            top_local = np.argpartition(-mi_conc[cand_mi], mi_quota)[:mi_quota]
            selected_mask[cand_mi[top_local]] = True
        else:
            selected_mask[cand_mi] = True
    n_sel = int(selected_mask.sum())

    # 3. Guarantee sibling-pair discriminators (e.g. ts/js, cpp/c, scss/css).
    pair_quota = min(500, max(0, max_vocab - n_sel))
    cand_pair = np.flatnonzero(elig_mask & ~selected_mask & (pair_boost > 0.08))
    if pair_quota > 0 and cand_pair.size > 0:
        if cand_pair.size > pair_quota:
            top_local = np.argpartition(-pair_boost[cand_pair], pair_quota)[:pair_quota]
            selected_mask[cand_pair[top_local]] = True
        else:
            selected_mask[cand_pair] = True
    n_sel = int(selected_mask.sum())

    # 4. Fill remaining slots round-robin across every language by per-class specificity.
    rem = max(0, max_vocab - n_sel)
    if rem > 0 and num_langs > 0:
        per_lang_cap = max(64, (rem // num_langs) + 64)
        elig_non_sel = np.flatnonzero(elig_mask & ~selected_mask)
        if elig_non_sel.size <= rem:
            selected_mask[elig_non_sel] = True
        else:
            per_lang_lists: list[np.ndarray] = []
            for c in range(num_langs):
                col = spec_mat[elig_non_sel, c]
                nz_local = np.flatnonzero(col >= 0.04)
                if nz_local.size == 0:
                    per_lang_lists.append(np.empty(0, dtype=np.int32))
                    continue
                k = min(per_lang_cap, nz_local.size)
                if nz_local.size > k:
                    top_k = nz_local[np.argpartition(-col[nz_local], k)[:k]]
                else:
                    top_k = nz_local
                top_k = top_k[np.argsort(-col[top_k])]
                per_lang_lists.append(elig_non_sel[top_k])

            cursors = [0] * num_langs
            while n_sel < max_vocab:
                progressed = False
                for c in range(num_langs):
                    lst = per_lang_lists[c]
                    cur = cursors[c]
                    while cur < len(lst) and selected_mask[lst[cur]]:
                        cur += 1
                    if cur < len(lst):
                        selected_mask[lst[cur]] = True
                        cursors[c] = cur + 1
                        n_sel += 1
                        progressed = True
                        if n_sel >= max_vocab:
                            break
                    else:
                        cursors[c] = cur
                if not progressed:
                    break

    return sorted(kept[i] for i in np.flatnonzero(selected_mask)), repo_counts


def vectorize(feat_sets: list[set[str]], vocab_map: dict[str, int]) -> sparse.csr_matrix:
    indptr = [0]
    indices: list[int] = []
    for fs in feat_sets:
        for k in fs:
            idx = vocab_map.get(k)
            if idx is not None:
                indices.append(idx)
        indptr.append(len(indices))
    return sparse.csr_matrix(
        (
            np.ones(len(indices), dtype=np.float32),
            np.asarray(indices, dtype=np.int32),
            np.asarray(indptr, dtype=np.int32),
        ),
        shape=(len(feat_sets), len(vocab_map)),
    )


def row_normalize_l2(X: sparse.csr_matrix) -> sparse.csr_matrix:
    rs = np.asarray(X.sum(axis=1)).ravel().astype(np.float32)
    inv = np.zeros_like(rs)
    np.divide(1.0, np.sqrt(rs, where=rs > 0.0, out=np.ones_like(rs)), out=inv, where=rs > 0.0)
    return sparse.diags(inv) @ X


def _softmax(logits: np.ndarray) -> np.ndarray:
    z = logits - logits.max(axis=1, keepdims=True)
    e = np.exp(z)
    return e / e.sum(axis=1, keepdims=True)


def evaluate_arrays(
    preds: np.ndarray,
    y: np.ndarray,
    equiv_u8: np.ndarray,
    regimes: list[str],
    langs: list[str],
    fast_preds: list[str | None] | None = None,
) -> dict[str, Any]:
    lang_to_id = {l: i for i, l in enumerate(langs)}
    final = preds.copy()
    if fast_preds is not None:
        for i, fp in enumerate(fast_preds):
            if fp is not None and fp in lang_to_id:
                final[i] = lang_to_id[fp]

    n = len(y)
    exact = (final == y).astype(np.float64)
    equiv_scores = equiv_u8[np.arange(n), final].astype(np.float64) / 255.0

    f1s: dict[str, float] = {}
    for c, l in enumerate(langs):
        tp = int(((final == c) & (y == c)).sum())
        fp = int(((final == c) & (y != c)).sum())
        fn = int(((final != c) & (y == c)).sum())
        if tp + fn == 0:
            continue
        prec = tp / (tp + fp) if (tp + fp) > 0 else 0.0
        rec = tp / (tp + fn) if (tp + fn) > 0 else 0.0
        f1s[l] = (2 * prec * rec / (prec + rec)) if (prec + rec) > 0 else 0.0

    by_regime: dict[str, dict[str, float]] = {}
    for reg in ("full", "med", "short"):
        mask = np.array([r == reg for r in regimes])
        if mask.any():
            by_regime[reg] = {
                "n": int(mask.sum()),
                "exact_acc": float(exact[mask].mean()),
                "equiv": float(equiv_scores[mask].mean()),
            }

    plain_id = lang_to_id.get("plain", -1)
    plain_mask = y == plain_id if plain_id >= 0 else np.zeros(n, dtype=bool)
    plain_acc = float(exact[plain_mask].mean()) if plain_mask.any() else 0.0
    false_plain = float((final[~plain_mask] == plain_id).mean()) if (plain_id >= 0 and (~plain_mask).any()) else 0.0

    return {
        "n": n,
        "exact_acc": float(exact.mean()),
        "macro_f1": float(np.mean(list(f1s.values()))) if f1s else 0.0,
        "equiv": float(equiv_scores.mean()),
        "plain_acc": plain_acc,
        "false_plain_rate": false_plain,
        "by_regime": by_regime,
        "per_lang_f1": f1s,
    }


def prune_weights(
    W: np.ndarray,
    b: np.ndarray,
    vocab: list[str],
    X_l2: sparse.csr_matrix,
    y_tr: np.ndarray,
    num_langs: int,
    *,
    max_features: int,
    max_nnz: int,
    pos_mult: np.ndarray | None = None,
    neg_mult: np.ndarray | None = None,
) -> tuple[list[str], np.ndarray, np.ndarray, np.ndarray, np.ndarray]:
    """Prune using L2-normalized expected logit impact with hard-class & per-class root-repo diversity."""
    n = X_l2.shape[0]
    Y_oh = sparse.csr_matrix(
        (np.ones(n, dtype=np.float32), (np.arange(n), y_tr)),
        shape=(n, num_langs),
    )
    cls_counts = np.maximum(np.bincount(y_tr, minlength=num_langs).astype(np.float64), 1.0)
    E_pos = (X_l2.T @ Y_oh).toarray().astype(np.float64) / cls_counts[None, :]
    E_neg = np.zeros_like(W, dtype=np.float64)
    tr_loss_cls = np.zeros(num_langs, dtype=np.float64)
    for st in range(0, n, 8192):
        Xb = X_l2[st : st + 8192]
        yb = y_tr[st : st + 8192]
        probs = _softmax((Xb @ W + b).astype(np.float64))
        E_neg += Xb.T @ probs
        p_true = np.clip(probs[np.arange(len(yb)), yb], 1e-7, 1.0)
        np.add.at(tr_loss_cls, yb, -np.log(p_true))
    E_neg /= max(1, n)
    tr_loss_cls /= cls_counts
    diff_ratio = tr_loss_cls / max(1e-6, float(tr_loss_cls.mean()))
    diff_mult = np.clip(diff_ratio ** 0.22, 0.80, 1.35).astype(np.float32)

    impact = np.abs(W) * ((np.maximum(E_pos, num_langs * E_neg)) ** 0.35).astype(np.float32)
    impact *= diff_mult[None, :]
    if pos_mult is not None and neg_mult is not None:
        impact *= np.where(W > 0.0, pos_mult, neg_mult)

    feat_imp = np.max(impact, axis=1) + 0.15 * np.linalg.norm(impact, axis=1)
    keep = np.sort(np.argsort(-feat_imp)[:max_features])
    sub_vocab = [vocab[i] for i in keep]
    sub_W = W[keep].copy()
    sub_imp = impact[keep]

    mask = np.ones_like(sub_W, dtype=np.float32)
    if int(mask.sum()) > max_nnz:
        flat = sub_imp.ravel()
        thresh = np.partition(flat, flat.size - max_nnz)[flat.size - max_nnz]
        mask = ((sub_imp >= thresh) & (sub_imp > 0.0)).astype(np.float32)
    sub_W *= mask
    if pos_mult is not None:
        sub_W = np.where(pos_mult[keep] > 0.0, sub_W, np.minimum(sub_W, 0.0))
    if neg_mult is not None:
        sub_W = np.where(neg_mult[keep] > 0.0, sub_W, np.maximum(sub_W, 0.0))
    nonzero_rows = np.where(mask.sum(axis=1) > 0)[0]
    kept_orig = keep[nonzero_rows]
    return [sub_vocab[i] for i in nonzero_rows], sub_W[nonzero_rows], mask[nonzero_rows], diff_mult, kept_orig


def quantize_int8_l2(W: np.ndarray, b: np.ndarray, clip_pct: float = 99.4) -> tuple[np.ndarray, np.ndarray, float]:
    abs_w = np.abs(W[W != 0])
    max_val = max(float(np.percentile(abs_w, clip_pct)) if abs_w.size > 0 else 1.0, 1e-4)
    scale = 127.0 / max_val
    Wq = np.clip(np.round(W * scale), -127, 127).astype(np.int8)
    bq16 = np.clip(np.round(b * scale * 16.0), -32767, 32767).astype(np.int16)
    return Wq, bq16, scale


def predict_quantized_l2(X_bin: sparse.csr_matrix, Wq: np.ndarray, bq16: np.ndarray) -> np.ndarray:
    """Pure-integer L2-hypersphere prediction matching Go/Rust/TS/Zig bit-for-bit."""
    scores = (X_bin @ Wq.astype(np.int32)).astype(np.int64)
    hits = np.asarray(X_bin.sum(axis=1)).ravel().astype(np.int64)
    mul = np.array([math.isqrt(int(h) * 256) if h > 0 else 16 for h in hits], dtype=np.int64)
    return (scores * 256 + mul[:, None] * bq16.astype(np.int64)[None, :]).argmax(axis=1)


def _qat_finetune(
    X_tr_bin: sparse.csr_matrix,
    y_tr: np.ndarray,
    equiv_tr: np.ndarray,
    regimes_tr: list[str],
    X_va: sparse.csr_matrix,
    y_va: np.ndarray,
    equiv_va: np.ndarray,
    regimes_va: list[str],
    fast_va: list[str | None],
    langs: list[str],
    init_W: np.ndarray,
    init_b: np.ndarray,
    init_mask: np.ndarray,
    *,
    clip_pct: float = 99.4,
    alpha: float = 0.60,
    gamma: float = 6.0,
    cost_margin: float = 0.50,
    wd: float = 0.025,
    bwd: float = 0.05,
    short_drop: float = 0.08,
    long_drop: float = 0.25,
    short_weight: float = 1.15,
    ema_decay: float = 0.98,
    lr: float = 0.06,
    epochs: int = 85,
    batch_size: int = 2048,
    class_balance: float = 0.45,
    tab_feat_idx: int = -1,
    rigl_schedule: dict[int, float] | None = None,
    rigl_drop_mult: np.ndarray | None = None,
    rigl_pos_mult: np.ndarray | None = None,
    rigl_neg_mult: np.ndarray | None = None,
    seed: int = 42,
) -> tuple[np.ndarray, np.ndarray, np.ndarray]:
    rng = np.random.default_rng(seed)
    n, _ = X_tr_bin.shape
    num_langs = len(langs)
    mask_W = init_mask.astype(np.float32).copy()
    W = (init_W.astype(np.float32) * mask_W).copy()
    b = init_b.astype(np.float32).copy()
    ema_W = W.copy()
    ema_b = b.copy()
    is_short_tr = np.array([r == "short" for r in regimes_tr], dtype=bool)

    counts = np.maximum(np.bincount(y_tr, minlength=num_langs).astype(np.float64), 1.0)
    cls_w = (n / (num_langs * counts)) ** class_balance
    cls_w /= cls_w.mean()
    reg_mult = np.array([short_weight if r == "short" else 1.0 for r in regimes_tr], dtype=np.float32)
    reg_mult /= reg_mult.mean()
    sample_w = cls_w[y_tr].astype(np.float32) * reg_mult

    plain_id = langs.index("plain") if "plain" in langs else -1
    eq_lin = equiv_tr.astype(np.float32) / 255.0
    if plain_id >= 0:
        eq_lin[:, plain_id] = 0.0
        eq_lin[y_tr == plain_id] = 0.0
    core_set, niche_set, _ = load_popularity_tiers()
    core_mask_tr = np.array([langs[c] in core_set for c in y_tr], dtype=bool)
    niche_cols = np.array([l in niche_set for l in langs], dtype=bool)
    if core_mask_tr.any() and niche_cols.any():
        eq_lin[np.ix_(core_mask_tr, niche_cols)] = 0.0
    eq_lin[np.arange(n), y_tr] = 1.0
    equiv_w = eq_lin ** gamma
    equiv_w[np.arange(n), y_tr] = 1.0
    cost_mat = ((1.0 - eq_lin) * np.float32(cost_margin)) if cost_margin > 0.0 else None

    mW, vW = np.zeros_like(W), np.zeros_like(W)
    mb, vb = np.zeros_like(b), np.zeros_like(b)
    beta1, beta2, eps = 0.9, 0.999, 1e-8
    step = 0
    best_score, best_W, best_b, best_mask = -1.0, W.copy(), b.copy(), mask_W.copy()
    order = np.arange(n)

    def _calc_scale(Wm: np.ndarray, mm: np.ndarray) -> float:
        nz = np.abs(Wm[mm > 0])
        mv = max(float(np.percentile(nz, clip_pct)) if nz.size > 0 else 1.0, 1e-4)
        return 127.0 / mv

    qat_scale = _calc_scale(W, mask_W)
    rigl_s = rigl_schedule or {}
    last_rigl = max(rigl_s.keys()) if rigl_s else 0
    pos_allow = (rigl_pos_mult > 0.0) if rigl_pos_mult is not None else None
    neg_allow = (rigl_neg_mult > 0.0) if rigl_neg_mult is not None else None

    for ep in range(1, epochs + 1):
        if ep % 5 == 1 and ep > 1:
            qat_scale = _calc_scale(W, mask_W)
        cur_lr = max(lr * 0.5 * (1.0 + math.cos(math.pi * (ep - 1) / max(1, epochs))), lr * 0.02)
        rng.shuffle(order)
        need_acc = ep in rigl_s
        gW_acc = np.zeros_like(W, dtype=np.float32) if need_acc else None

        for start in range(0, n, batch_size):
            idx = order[start : start + batch_size]
            bs = len(idx)
            Xb = X_tr_bin[idx].copy()
            if short_drop > 0.0 or long_drop > 0.0:
                row_nnz = np.diff(Xb.indptr)
                row_p = np.where(is_short_tr[idx], short_drop, long_drop).astype(np.float32)
                keep_f = (rng.random(Xb.data.shape[0]) >= np.repeat(row_p, row_nnz)).astype(np.float32)
                Xb.data *= keep_f
            Xb = row_normalize_l2(Xb)
            yb = y_tr[idx]
            sw = sample_w[idx]
            ew = equiv_w[idx]

            W_eff = (np.clip(np.round(W * qat_scale), -127.0, 127.0) / qat_scale) * mask_W
            b_eff = np.clip(np.round(b * qat_scale * 16.0), -32767.0, 32767.0) / (qat_scale * 16.0)
            logits = Xb @ W_eff + b_eff
            if cost_mat is not None:
                logits = logits + cost_mat[idx]
            probs = _softmax(logits)

            if alpha < 1.0:
                pw = probs * ew
                r = pw / (pw.sum(axis=1, keepdims=True) + 1e-12)
                target = (1.0 - alpha) * r
                target[np.arange(bs), yb] += alpha
            else:
                target = np.zeros_like(probs)
                target[np.arange(bs), yb] = 1.0

            dlogits = (probs - target) * (sw[:, None] / bs)
            gW_raw = np.asarray(Xb.T @ dlogits, dtype=np.float32)
            if need_acc:
                gW_acc += gW_raw
            gW = gW_raw * mask_W
            gb = dlogits.sum(axis=0, dtype=np.float32)

            step += 1
            mW = beta1 * mW + (1.0 - beta1) * gW
            vW = beta2 * vW + (1.0 - beta2) * (gW * gW)
            mb = beta1 * mb + (1.0 - beta1) * gb
            vb = beta2 * vb + (1.0 - beta2) * (gb * gb)

            W *= 1.0 - cur_lr * wd
            b *= 1.0 - cur_lr * bwd
            W -= cur_lr * (mW / (1.0 - beta1**step)) / (np.sqrt(vW / (1.0 - beta2**step)) + eps)
            b -= cur_lr * (mb / (1.0 - beta1**step)) / (np.sqrt(vb / (1.0 - beta2**step)) + eps)
            W *= mask_W
            if pos_allow is not None:
                W = np.where(pos_allow, W, np.minimum(W, 0.0))
            if neg_allow is not None:
                W = np.where(neg_allow, W, np.maximum(W, 0.0))
            if tab_feat_idx >= 0:
                W[tab_feat_idx] = np.clip(W[tab_feat_idx], -12.0 / qat_scale, 28.0 / qat_scale)
            ema_W = ema_decay * ema_W + (1.0 - ema_decay) * W
            ema_b = ema_decay * ema_b + (1.0 - ema_decay) * b

        if need_acc:
            drop_frac = rigl_s[ep]
            active_idx = np.flatnonzero(mask_W)
            k = int(round(len(active_idx) * drop_frac))
            if k > 0:
                drop_scores = (np.abs(W) * rigl_drop_mult) if rigl_drop_mult is not None else np.abs(W)
                drop_flat = active_idx[np.argpartition(drop_scores.ravel()[active_idx], k)[:k]]
                inactive_idx = np.flatnonzero(mask_W == 0)
                if len(inactive_idx) >= k:
                    if rigl_pos_mult is not None and rigl_neg_mult is not None:
                        grow_mult = np.where(gW_acc < 0.0, rigl_pos_mult, rigl_neg_mult)
                        grow_scores = np.abs(gW_acc) * grow_mult
                    else:
                        grow_scores = np.abs(gW_acc)
                    inact_grad = grow_scores.ravel()[inactive_idx]
                    grow_flat = inactive_idx[np.argpartition(inact_grad, len(inact_grad) - k)[len(inact_grad) - k :]]
                    for arr in (mask_W, W, ema_W, mW, vW):
                        arr.ravel()[drop_flat] = 0.0
                    mask_W.ravel()[grow_flat] = 1.0
                    for arr in (W, ema_W, mW, vW):
                        arr.ravel()[grow_flat] = 0.0
                    ema_W *= mask_W

        if ep % 5 == 0 or ep == epochs:
            use_ema = ep >= max(20, last_rigl + 10)
            Wc = (ema_W if use_ema else W) * mask_W
            bc = ema_b if use_ema else b
            sc_ev = _calc_scale(Wc, mask_W)
            W_ev = (np.clip(np.round(Wc * sc_ev), -127.0, 127.0) / sc_ev) * mask_W
            b_ev = np.clip(np.round(bc * sc_ev * 16.0), -32767.0, 32767.0) / (sc_ev * 16.0)
            va_preds = (X_va @ W_ev + b_ev).argmax(axis=1)
            m = evaluate_arrays(va_preds, y_va, equiv_va, regimes_va, langs, fast_va)
            score = 0.5 * m["macro_f1"] + 0.5 * m["equiv"]
            if score > best_score:
                best_score, best_W, best_b, best_mask = score, Wc.copy(), bc.copy(), mask_W.copy()

    return best_W, best_b, best_mask


CORE_PRIOR_LOGIT = 0.21
NICHE_PRIOR_LOGIT = -0.42
SUPERSET_PRIOR_LOGIT = 0.18
FEW_LINES_CORE_PRIOR = 1.05
FEW_LINES_NICHE_PRIOR = -1.85
SINGLE_LINE_CORE_PRIOR = 1.50
SINGLE_LINE_NICHE_PRIOR = -2.45


def _apply_popularity_prior(
    Wq: np.ndarray,
    bq16: np.ndarray,
    scale: float,
    langs: list[str],
    *,
    few_lines_idx: int = -1,
    single_line_idx: int = -1,
    prior_scale: float = 1.0,
) -> tuple[np.ndarray, np.ndarray, tuple[int, int, int, int, int, int, int]]:
    """Apply gentle global/superset bias priors plus short-snippet priors before plain calibration."""
    if prior_scale == 0.0:
        return Wq, bq16, (0, 0, 0, 0, 0, 0, 0)
    core, niche, superset = load_popularity_tiers()
    c_bias = int(round(CORE_PRIOR_LOGIT * prior_scale * scale * 16.0))
    n_bias = int(round(NICHE_PRIOR_LOGIT * prior_scale * scale * 16.0))
    s_bias = int(round(SUPERSET_PRIOR_LOGIT * prior_scale * scale * 16.0))
    c_fl = int(round(FEW_LINES_CORE_PRIOR * prior_scale * scale)) if few_lines_idx >= 0 else 0
    n_fl = int(round(FEW_LINES_NICHE_PRIOR * prior_scale * scale)) if few_lines_idx >= 0 else 0
    c_sl = int(round(SINGLE_LINE_CORE_PRIOR * prior_scale * scale)) if single_line_idx >= 0 else 0
    n_sl = int(round(SINGLE_LINE_NICHE_PRIOR * prior_scale * scale)) if single_line_idx >= 0 else 0

    W_out = Wq.copy()
    b_out = bq16.astype(np.int64)
    for i, lang in enumerate(langs):
        if lang in core or lang == "plain":
            b_out[i] += c_bias
            if few_lines_idx >= 0:
                W_out[few_lines_idx, i] = np.clip(int(W_out[few_lines_idx, i]) + c_fl, -127, 127)
            if single_line_idx >= 0 and lang != "md":
                W_out[single_line_idx, i] = np.clip(int(W_out[single_line_idx, i]) + c_sl, -127, 127)
        elif lang in niche:
            b_out[i] += n_bias
            if few_lines_idx >= 0:
                W_out[few_lines_idx, i] = np.clip(int(W_out[few_lines_idx, i]) + n_fl, -127, 127)
            if single_line_idx >= 0:
                W_out[single_line_idx, i] = np.clip(int(W_out[single_line_idx, i]) + n_sl, -127, 127)
        if lang in superset:
            b_out[i] += s_bias
    return W_out, np.clip(b_out, -32767, 32767).astype(np.int16), (c_bias, n_bias, s_bias, c_fl, n_fl, c_sl, n_sl)


def _calibrate_plain_bias(
    X_va_bin: sparse.csr_matrix,
    Wq: np.ndarray,
    bq16: np.ndarray,
    y_va: np.ndarray,
    equiv_va: np.ndarray,
    regimes_va: list[str],
    langs: list[str],
    fast_va: list[str | None],
) -> tuple[np.ndarray, dict[str, Any], int]:
    if "plain" not in langs:
        m = evaluate_arrays(predict_quantized_l2(X_va_bin, Wq, bq16), y_va, equiv_va, regimes_va, langs, fast_va)
        return bq16, m, 0

    plain_id = langs.index("plain")
    def _plain_obj(m: dict[str, Any]) -> float:
        return 0.45 * m["macro_f1"] + 0.35 * m["equiv"] + 0.20 * m["exact_acc"] + 0.15 * min(m["plain_acc"], 0.988)

    best_delta = 0
    best_bq = bq16.copy()
    best_m = evaluate_arrays(predict_quantized_l2(X_va_bin, Wq, bq16), y_va, equiv_va, regimes_va, langs, fast_va)
    best_obj = _plain_obj(best_m)

    for delta in range(0, 801, 25):
        cand = bq16.copy()
        cand[plain_id] = np.clip(int(cand[plain_id]) + delta, -32767, 32767)
        m = evaluate_arrays(predict_quantized_l2(X_va_bin, Wq, cand), y_va, equiv_va, regimes_va, langs, fast_va)
        if m["false_plain_rate"] > 0.008:
            continue
        obj = _plain_obj(m)
        if obj > best_obj:
            best_obj, best_delta, best_bq, best_m = obj, delta, cand, m
    return best_bq, best_m, best_delta


def _load_or_extract_features(
    train_rows: list[dict[str, Any]],
    val_rows: list[dict[str, Any]],
    workers: int,
) -> tuple[list[set[str]], list[set[str]]]:
    feat_hash = hashlib.sha1((Path(__file__).resolve().parent / "features.py").read_bytes()).hexdigest()[:10]
    ds_sig = f"{(PROCESSED_DIR / 'train.jsonl').stat().st_size}_{len(train_rows)}_{len(val_rows)}"
    CACHE_DIR.mkdir(parents=True, exist_ok=True)
    cache_p = CACHE_DIR / f"feats_{feat_hash}_{ds_sig}.pkl"
    if cache_p.exists():
        with cache_p.open("rb") as f:
            return pickle.load(f)
    for old in CACHE_DIR.glob("feats_*.pkl"):
        old.unlink(missing_ok=True)
    tr_sets = extract_all_parallel([r["text"] for r in train_rows], workers)
    va_sets = extract_all_parallel([r["text"] for r in val_rows], workers)
    with cache_p.open("wb") as f:
        pickle.dump((tr_sets, va_sets), f, protocol=pickle.HIGHEST_PROTOCOL)
    return tr_sets, va_sets


def train_tiers(
    tiers: list[str] | None = None,
    *,
    alpha: float = 0.60,
    gamma: float = 6.0,
    cost_margin: float = 0.50,
    lbfgs_c: float = 4.0,
    class_balance: float = 0.45,
    prior_scale: float = 1.0,
    auto_scale_budget: bool = True,
    workers: int = 8,
) -> dict[str, Path]:
    """Run the full 4-stage pipeline for one or more size tiers and save artifacts/detect_<tier>.json."""
    ARTIFACTS_DIR.mkdir(parents=True, exist_ok=True)
    train_rows = load_jsonl(PROCESSED_DIR / "train.jsonl")
    val_rows = load_jsonl(PROCESSED_DIR / "val.jsonl")
    equiv_tr = load_equiv_u8(PROCESSED_DIR / "train_equiv.u8")
    equiv_va = load_equiv_u8(PROCESSED_DIR / "val_equiv.u8")

    present = {r["lang"] for r in train_rows}
    langs = [l for l in load_languages() if l in present]
    if len(langs) != equiv_tr.shape[1]:
        raise ValueError(
            f"dataset/equiv language count mismatch: {len(langs)} in train.jsonl vs {equiv_tr.shape[1]} in train_equiv.u8; run `limn-detect build`"
        )
    lang_to_id = {l: i for i, l in enumerate(langs)}
    num_langs = len(langs)

    y_tr = np.array([lang_to_id[r["lang"]] for r in train_rows], dtype=np.int32)
    y_va = np.array([lang_to_id[r["lang"]] for r in val_rows], dtype=np.int32)
    regimes_tr = [r["regime"] for r in train_rows]
    regimes_va = [r["regime"] for r in val_rows]
    fast_va = [check_fast_prefix(r["text"]) for r in val_rows]

    t0 = time.time()
    tr_dicts, va_dicts = _load_or_extract_features(train_rows, val_rows, workers)
    repos_tr = [r["repo"] for r in train_rows]
    vocab_budget = max(45000, int(round(300 * num_langs)))
    vocab, _ = build_vocab(tr_dicts, y_tr, num_langs, langs=langs, repos=repos_tr, min_df=5, max_vocab=vocab_budget)
    vmap = {k: i for i, k in enumerate(vocab)}
    lang_root_cnt, global_rc, cls_rc = _compute_root_repo_stats(tr_dicts, y_tr, repos_tr, vmap, num_langs)
    pos_mult_all, neg_mult_all = _entry_repo_mults(vocab, global_rc, cls_rc, lang_root_cnt)
    X_tr_bin = vectorize(tr_dicts, vmap)
    X_va_bin = vectorize(va_dicts, vmap)
    X_tr_l2 = row_normalize_l2(X_tr_bin)
    X_va_l2 = row_normalize_l2(X_va_bin)
    print(f"Prepared features: langs={num_langs}, vocab={len(vocab)}, train={len(train_rows)}, val={len(val_rows)} ({time.time()-t0:.1f}s)")

    # Stage 1: L-BFGS convex warm-start with damped class & short-snippet weights
    t1 = time.time()
    cls_counts = np.maximum(np.bincount(y_tr, minlength=num_langs).astype(np.float64), 1.0)
    cw = (len(y_tr) / (num_langs * cls_counts)) ** class_balance
    cw /= cw.mean()
    reg_mult = np.array([1.25 if r == "short" else 1.0 for r in regimes_tr], dtype=np.float64)
    reg_mult /= reg_mult.mean()
    sw_s1 = cw[y_tr] * reg_mult
    clf = LogisticRegression(
        C=lbfgs_c,
        max_iter=250,
        solver="lbfgs",
        tol=3e-4,
    )
    clf.fit(X_tr_l2, y_tr, sample_weight=sw_s1)
    W_full = clf.coef_.T.astype(np.float32)
    b_full = clf.intercept_.astype(np.float32)
    # Prevent subset languages from holding negative weights on features that identify
    # their superset so DetectIn(..., subset_registry) falls back cleanly (e.g. ts -> js).
    for sub_l, sup_l in (("js", "ts"), ("c", "cpp"), ("css", "scss")):
        isub, isup = lang_to_id.get(sub_l), lang_to_id.get(sup_l)
        if isub is not None and isup is not None:
            neg_mult_all[W_full[:, isup] > 0.75, isub] = 0.0
    m_full = evaluate_arrays((X_va_l2 @ W_full + b_full).argmax(axis=1), y_va, equiv_va, regimes_va, langs, fast_va)
    print(
        f"Stage 1 L-BFGS ({time.time()-t1:.1f}s) | val exact={m_full['exact_acc']*100:.2f}% "
        f"mF1={m_full['macro_f1']*100:.2f}% equiv={m_full['equiv']*100:.2f}%"
    )

    selected = tiers or ["41kb"]
    lang_scale = (num_langs / 59.0) if (auto_scale_budget and num_langs > 59) else 1.0
    written: dict[str, Path] = {}

    for tier in selected:
        if tier not in SIZE_TIERS:
            raise ValueError(f"Unknown tier '{tier}'. Choose from: {list(SIZE_TIERS)}")
        base_f, base_nnz = SIZE_TIERS[tier]
        pf = int(round(base_f * lang_scale))
        pnnz = int(round(base_nnz * lang_scale))

        ts = time.time()
        sub_vocab, sub_W, mask_W, diff_mult, kept_orig = prune_weights(
            W_full, b_full, vocab, X_tr_l2, y_tr, num_langs,
            max_features=pf, max_nnz=pnnz, pos_mult=pos_mult_all, neg_mult=neg_mult_all,
        )
        sub_map = {k: i for i, k in enumerate(sub_vocab)}
        X_tr_sub_bin = vectorize(tr_dicts, sub_map)
        X_va_sub_bin = vectorize(va_dicts, sub_map)
        X_va_sub_l2 = row_normalize_l2(X_va_sub_bin)

        sub_pf = (np.asarray((X_tr_sub_bin != 0).sum(axis=0)).ravel().astype(np.float32) / max(1, len(y_tr)))
        rigl_drop_mult = (sub_pf ** 0.15)[:, None].astype(np.float32)
        rigl_pos_mult = (pos_mult_all[kept_orig] * diff_mult[None, :]).astype(np.float32)
        rigl_neg_mult = (neg_mult_all[kept_orig] * diff_mult[None, :]).astype(np.float32)

        sub_W, sub_b, final_mask = _qat_finetune(
            X_tr_sub_bin, y_tr, equiv_tr, regimes_tr, X_va_sub_l2, y_va, equiv_va, regimes_va, fast_va, langs,
            sub_W, b_full, mask_W,
            alpha=alpha, gamma=gamma, cost_margin=cost_margin, class_balance=class_balance,
            tab_feat_idx=sub_map.get("F:tab_indent", -1),
            rigl_schedule={15: 0.06, 30: 0.04, 45: 0.02},
            rigl_drop_mult=rigl_drop_mult,
            rigl_pos_mult=rigl_pos_mult,
            rigl_neg_mult=rigl_neg_mult,
        )
        Wq, bq16, scale = quantize_int8_l2(sub_W * final_mask, sub_b)
        Wq, bq16_prior, (c_bias, n_bias, s_bias, c_fl, n_fl, c_sl, n_sl) = _apply_popularity_prior(
            Wq, bq16, scale, langs,
            few_lines_idx=sub_map.get("F:few_lines", -1),
            single_line_idx=sub_map.get("F:single_line", -1),
            prior_scale=prior_scale,
        )
        bq16_cal, m_q, p_delta = _calibrate_plain_bias(X_va_sub_bin, Wq, bq16_prior, y_va, equiv_va, regimes_va, langs, fast_va)

        sparse_entries = []
        for fi, feat in enumerate(sub_vocab):
            row = Wq[fi]
            nz = np.nonzero(row)[0]
            if nz.size > 0:
                sparse_entries.append([feat, [[int(c), int(row[c])] for c in nz]])
        sparse_entries.sort(key=lambda kv: kv[0])

        name = f"detect_{tier}"
        model_obj: dict[str, Any] = {
            "name": name,
            "languages": langs,
            "bias": [int(x) for x in bq16_cal],
            "features": sparse_entries,
        }
        blob = pack_binary_blob(model_obj)
        gz = gzip.compress(blob, compresslevel=9)

        out_p = ARTIFACTS_DIR / f"{name}.json"
        out_p.write_text(json.dumps(model_obj, separators=(",", ":"), ensure_ascii=True) + "\n", encoding="utf-8")
        written[tier] = out_p

        reg = m_q["by_regime"]
        print(
            f"  {name:12s} | {len(blob)/1024:5.1f}KB ({len(gz)/1024:4.1f}KB gz) | "
            f"exact={m_q['exact_acc']*100:5.2f}% mF1={m_q['macro_f1']*100:5.2f}% "
            f"equiv={m_q['equiv']*100:5.2f}% plain={m_q['plain_acc']*100:5.2f}% | "
            f"full={reg['full']['exact_acc']*100:5.2f}% med={reg['med']['exact_acc']*100:5.2f}% "
            f"short={reg['short']['exact_acc']*100:5.2f}%/eq={reg['short']['equiv']*100:5.2f}% "
            f"(prior={c_bias:+d}/{n_bias:+d} sup={s_bias:+d} fl={c_fl:+d}/{n_fl:+d} sl={c_sl:+d}/{n_sl:+d}, plain={p_delta:+d}, scale={scale:.2f}, {time.time()-ts:.1f}s)"
        )
    return written
