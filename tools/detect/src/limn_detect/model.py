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
from .paths import ARTIFACTS_DIR, CACHE_DIR, PROCESSED_DIR, load_languages

# Base (features, nnz) budgets calibrated for 59 languages; auto-scales gently as languages grow.
SIZE_TIERS: dict[str, tuple[int, int]] = {
    "20kb": (1000, 5500),
    "36kb": (1600, 11000),
    "58kb": (2400, 18000),
    "88kb": (3300, 28000),
    "130kb": (4500, 44000),
}


def build_vocab(
    feat_dicts: list[dict[str, float]],
    y: np.ndarray,
    num_langs: int,
    *,
    min_df: int = 4,
    max_vocab: int = 35000,
) -> list[str]:
    """Select candidate vocabulary by per-class specificity while preserving structural cues."""
    df: Counter[str] = Counter()
    for d in feat_dicts:
        for k in d:
            df[k] += 1

    kept = [
        k
        for k, c in df.items()
        if c >= min_df or (c >= 3 and k.startswith(("F:", "S:", "LP:", "U:", "PFX:")))
    ]
    if len(kept) <= max_vocab:
        kept.sort()
        return kept

    feat_idx = {k: i for i, k in enumerate(kept)}
    n_f = len(kept)
    class_counts = np.bincount(y, minlength=num_langs).astype(np.float64) + 1.0
    rows_i: list[int] = []
    cols_i: list[int] = []
    for si, d in enumerate(feat_dicts):
        ci = int(y[si])
        for k in d:
            fi = feat_idx.get(k)
            if fi is not None:
                rows_i.append(fi)
                cols_i.append(ci)

    mat = sparse.coo_matrix(
        (np.ones(len(rows_i), dtype=np.float32), (rows_i, cols_i)),
        shape=(n_f, num_langs),
    ).toarray()
    p_c_given_f = mat / (mat.sum(axis=1, keepdims=True) + 1e-6)
    p_f_given_c = mat / class_counts[None, :]
    specificity = (p_c_given_f * np.sqrt(p_f_given_c)).max(axis=1)
    for i, k in enumerate(kept):
        if k.startswith(("F:", "S:", "LP:", "U:", "PFX:")):
            specificity[i] += 10.0

    top_idx = np.argsort(-specificity)[:max_vocab]
    return sorted(kept[i] for i in top_idx)


def vectorize(feat_dicts: list[dict[str, float]], vocab_map: dict[str, int]) -> sparse.csr_matrix:
    indptr = [0]
    indices: list[int] = []
    data: list[float] = []
    for d in feat_dicts:
        for k, v in d.items():
            idx = vocab_map.get(k)
            if idx is not None:
                indices.append(idx)
                data.append(v)
        indptr.append(len(indices))
    return sparse.csr_matrix(
        (
            np.asarray(data, dtype=np.float32),
            np.asarray(indices, dtype=np.int32),
            np.asarray(indptr, dtype=np.int32),
        ),
        shape=(len(feat_dicts), len(vocab_map)),
    )


def row_normalize_l2(X: sparse.csr_matrix) -> sparse.csr_matrix:
    rs = np.asarray(X.sum(axis=1)).ravel().astype(np.float32)
    inv = np.where(rs > 0.0, rs ** (-0.5), 0.0).astype(np.float32)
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
    vocab: list[str],
    X_bin: sparse.csr_matrix,
    y_tr: np.ndarray,
    num_langs: int,
    *,
    max_features: int,
    max_nnz: int,
) -> tuple[list[str], np.ndarray, np.ndarray]:
    """Prune using class-normalized expected logit impact: |W[f,c]| * max(p(f|c), p(f))^0.25."""
    n = X_bin.shape[0]
    X_b = (X_bin != 0).astype(np.float32)
    p_f = np.asarray(X_b.sum(axis=0)).ravel() / max(1, n)

    Y_oh = sparse.csr_matrix(
        (np.ones(n, dtype=np.float32), (np.arange(n), y_tr)),
        shape=(n, num_langs),
    )
    cls_counts = np.maximum(np.bincount(y_tr, minlength=num_langs).astype(np.float32), 1.0)
    p_f_given_c = (X_b.T @ Y_oh).toarray() / cls_counts[None, :]
    impact = np.abs(W) * (np.maximum(p_f_given_c, p_f[:, None]) ** 0.25)

    feat_imp = np.max(impact, axis=1) + 0.25 * np.linalg.norm(impact, axis=1)
    keep = np.sort(np.argsort(-feat_imp)[:max_features])
    sub_vocab = [vocab[i] for i in keep]
    sub_W = W[keep].copy()
    sub_imp = impact[keep]

    mask = np.ones_like(sub_W, dtype=np.float32)
    if int(mask.sum()) > max_nnz:
        flat = sub_imp.ravel()
        thresh = np.partition(flat, flat.size - max_nnz)[flat.size - max_nnz]
        mask = (sub_imp >= thresh).astype(np.float32)
    sub_W *= mask
    nonzero_rows = np.where(mask.sum(axis=1) > 0)[0]
    return [sub_vocab[i] for i in nonzero_rows], sub_W[nonzero_rows], mask[nonzero_rows]


def quantize_int8_l2(W: np.ndarray, b: np.ndarray, clip_pct: float = 99.6) -> tuple[np.ndarray, np.ndarray, float]:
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
    X_tr: sparse.csr_matrix,
    y_tr: np.ndarray,
    equiv_tr: np.ndarray,
    X_va: sparse.csr_matrix,
    y_va: np.ndarray,
    equiv_va: np.ndarray,
    regimes_va: list[str],
    fast_va: list[str | None],
    langs: list[str],
    init_W: np.ndarray,
    init_b: np.ndarray,
    mask_W: np.ndarray,
    qat_scale: float,
    *,
    alpha: float = 0.60,
    gamma: float = 6.0,
    wd: float = 0.015,
    bwd: float = 0.005,
    lr: float = 0.10,
    epochs: int = 45,
    batch_size: int = 8192,
    class_balance: float = 0.60,
    seed: int = 42,
) -> tuple[np.ndarray, np.ndarray]:
    rng = np.random.default_rng(seed)
    n, _ = X_tr.shape
    num_langs = len(langs)
    W = (init_W.astype(np.float32) * mask_W).copy()
    b = init_b.astype(np.float32).copy()

    counts = np.maximum(np.bincount(y_tr, minlength=num_langs).astype(np.float64), 1.0)
    cls_w = (n / (num_langs * counts)) ** class_balance
    cls_w /= cls_w.mean()
    sample_w = cls_w[y_tr].astype(np.float32)

    plain_id = langs.index("plain") if "plain" in langs else -1
    equiv_w = (equiv_tr.astype(np.float32) / 255.0) ** gamma
    if plain_id >= 0:
        equiv_w[:, plain_id] = 0.0
        equiv_w[y_tr == plain_id] = 0.0
    equiv_w[np.arange(n), y_tr] = 1.0

    mW, vW = np.zeros_like(W), np.zeros_like(W)
    mb, vb = np.zeros_like(b), np.zeros_like(b)
    beta1, beta2, eps = 0.9, 0.999, 1e-8
    step = 0
    best_score, best_W, best_b = -1.0, W.copy(), b.copy()
    order = np.arange(n)

    for ep in range(1, epochs + 1):
        cur_lr = max(lr * 0.5 * (1.0 + math.cos(math.pi * (ep - 1) / max(1, epochs))), lr * 0.02)
        rng.shuffle(order)

        for start in range(0, n, batch_size):
            idx = order[start : start + batch_size]
            Xb = X_tr[idx]
            yb = y_tr[idx]
            sw = sample_w[idx]
            ew = equiv_w[idx]
            bs = len(idx)

            W_eff = (np.clip(np.round(W * qat_scale), -127.0, 127.0) / qat_scale) * mask_W
            b_eff = np.clip(np.round(b * qat_scale * 16.0), -32767.0, 32767.0) / (qat_scale * 16.0)
            probs = _softmax(Xb @ W_eff + b_eff)

            if alpha < 1.0:
                pw = probs * ew
                r = pw / (pw.sum(axis=1, keepdims=True) + 1e-12)
                target = (1.0 - alpha) * r
                target[np.arange(bs), yb] += alpha
            else:
                target = np.zeros_like(probs)
                target[np.arange(bs), yb] = 1.0

            dlogits = (probs - target) * (sw[:, None] / bs)
            gW = np.asarray(Xb.T @ dlogits, dtype=np.float32) * mask_W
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

        if ep % 5 == 0 or ep == epochs:
            W_ev = (np.clip(np.round(W * qat_scale), -127.0, 127.0) / qat_scale) * mask_W
            b_ev = np.clip(np.round(b * qat_scale * 16.0), -32767.0, 32767.0) / (qat_scale * 16.0)
            va_preds = (X_va @ W_ev + b_ev).argmax(axis=1)
            m = evaluate_arrays(va_preds, y_va, equiv_va, regimes_va, langs, fast_va)
            score = 0.5 * m["macro_f1"] + 0.5 * m["equiv"]
            if score > best_score:
                best_score, best_W, best_b = score, W.copy(), b.copy()

    return best_W, best_b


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
    best_delta = 0
    best_bq = bq16.copy()
    best_m = evaluate_arrays(predict_quantized_l2(X_va_bin, Wq, bq16), y_va, equiv_va, regimes_va, langs, fast_va)
    best_obj = 0.45 * best_m["macro_f1"] + 0.35 * best_m["equiv"] + 0.20 * best_m["exact_acc"]

    for delta in range(0, 801, 25):
        cand = bq16.copy()
        cand[plain_id] = np.clip(int(cand[plain_id]) + delta, -32767, 32767)
        m = evaluate_arrays(predict_quantized_l2(X_va_bin, Wq, cand), y_va, equiv_va, regimes_va, langs, fast_va)
        if m["false_plain_rate"] > 0.008:
            continue
        obj = 0.45 * m["macro_f1"] + 0.35 * m["equiv"] + 0.20 * m["exact_acc"] + (0.008 if m["plain_acc"] >= 0.96 else 0.0)
        if obj > best_obj:
            best_obj, best_delta, best_bq, best_m = obj, delta, cand, m
    return best_bq, best_m, best_delta


def _load_or_extract_features(
    train_rows: list[dict[str, Any]],
    val_rows: list[dict[str, Any]],
    workers: int,
) -> tuple[list[dict[str, float]], list[dict[str, float]]]:
    feat_hash = hashlib.sha1((Path(__file__).resolve().parent / "features.py").read_bytes()).hexdigest()[:10]
    ds_sig = f"{(PROCESSED_DIR / 'train.jsonl').stat().st_size}_{len(train_rows)}_{len(val_rows)}"
    CACHE_DIR.mkdir(parents=True, exist_ok=True)
    cache_p = CACHE_DIR / f"feats_binary_{feat_hash}_{ds_sig}.pkl"
    if cache_p.exists():
        with cache_p.open("rb") as f:
            return pickle.load(f)
    # Clean stale caches to keep disk footprint minimal.
    for old in CACHE_DIR.glob("feats_*.pkl"):
        old.unlink(missing_ok=True)
    tr_dicts = extract_all_parallel([r["text"] for r in train_rows], "binary", workers)
    va_dicts = extract_all_parallel([r["text"] for r in val_rows], "binary", workers)
    with cache_p.open("wb") as f:
        pickle.dump((tr_dicts, va_dicts), f, protocol=pickle.HIGHEST_PROTOCOL)
    return tr_dicts, va_dicts


def train_tiers(
    tiers: list[str] | None = None,
    *,
    alpha: float = 0.60,
    gamma: float = 6.0,
    lbfgs_c: float = 6.0,
    class_balance: float = 0.60,
    auto_scale_budget: bool = True,
    workers: int = 8,
) -> dict[str, Path]:
    """Run the full 4-stage pipeline for one or more size tiers and save artifacts/detect_<tier>.json."""
    ARTIFACTS_DIR.mkdir(parents=True, exist_ok=True)
    langs = load_languages()
    lang_to_id = {l: i for i, l in enumerate(langs)}
    num_langs = len(langs)

    train_rows = load_jsonl(PROCESSED_DIR / "train.jsonl")
    val_rows = load_jsonl(PROCESSED_DIR / "val.jsonl")
    equiv_tr = load_equiv_u8(PROCESSED_DIR / "train_equiv.u8")
    equiv_va = load_equiv_u8(PROCESSED_DIR / "val_equiv.u8")

    y_tr = np.array([lang_to_id[r["lang"]] for r in train_rows], dtype=np.int32)
    y_va = np.array([lang_to_id[r["lang"]] for r in val_rows], dtype=np.int32)
    regimes_va = [r["regime"] for r in val_rows]
    fast_va = [check_fast_prefix(r["text"]) for r in val_rows]

    t0 = time.time()
    tr_dicts, va_dicts = _load_or_extract_features(train_rows, val_rows, workers)
    vocab = build_vocab(tr_dicts, y_tr, num_langs, min_df=4, max_vocab=35000)
    vmap = {k: i for i, k in enumerate(vocab)}
    X_tr_bin = vectorize(tr_dicts, vmap)
    X_va_bin = vectorize(va_dicts, vmap)
    X_tr_l2 = row_normalize_l2(X_tr_bin)
    X_va_l2 = row_normalize_l2(X_va_bin)
    print(f"Prepared features: langs={num_langs}, vocab={len(vocab)}, train={len(train_rows)}, val={len(val_rows)} ({time.time()-t0:.1f}s)")

    # Stage 1: L-BFGS convex warm-start
    t1 = time.time()
    counts = np.maximum(np.bincount(y_tr, minlength=num_langs).astype(np.float64), 1.0)
    cls_w = (len(y_tr) / (num_langs * counts)) ** class_balance
    cls_w /= cls_w.mean()
    clf = LogisticRegression(C=lbfgs_c, max_iter=200, solver="lbfgs")
    clf.fit(X_tr_l2, y_tr, sample_weight=cls_w[y_tr])
    W_full = clf.coef_.T.astype(np.float32)
    b_full = clf.intercept_.astype(np.float32)
    m_full = evaluate_arrays((X_va_l2 @ W_full + b_full).argmax(axis=1), y_va, equiv_va, regimes_va, langs, fast_va)
    print(
        f"Stage 1 L-BFGS ({time.time()-t1:.1f}s) | val exact={m_full['exact_acc']*100:.2f}% "
        f"mF1={m_full['macro_f1']*100:.2f}% equiv={m_full['equiv']*100:.2f}%"
    )

    selected = tiers or ["58kb"]
    lang_scale = (num_langs / 59.0) if (auto_scale_budget and num_langs > 59) else 1.0
    written: dict[str, Path] = {}

    for tier in selected:
        if tier not in SIZE_TIERS:
            raise ValueError(f"Unknown tier '{tier}'. Choose from: {list(SIZE_TIERS)}")
        base_f, base_nnz = SIZE_TIERS[tier]
        pf = int(round(base_f * lang_scale))
        pnnz = int(round(base_nnz * lang_scale))

        ts = time.time()
        sub_vocab, sub_W, mask_W = prune_weights(W_full, vocab, X_tr_bin, y_tr, num_langs, max_features=pf, max_nnz=pnnz)
        sub_map = {k: i for i, k in enumerate(sub_vocab)}
        X_tr_sub_bin = vectorize(tr_dicts, sub_map)
        X_va_sub_bin = vectorize(va_dicts, sub_map)
        X_tr_sub_l2 = row_normalize_l2(X_tr_sub_bin)
        X_va_sub_l2 = row_normalize_l2(X_va_sub_bin)

        _, _, init_scale = quantize_int8_l2(sub_W, b_full)
        sub_W, sub_b = _qat_finetune(
            X_tr_sub_l2, y_tr, equiv_tr, X_va_sub_l2, y_va, equiv_va, regimes_va, fast_va, langs,
            sub_W, b_full, mask_W, init_scale,
            alpha=alpha, gamma=gamma, class_balance=class_balance,
        )
        Wq, bq16, scale = quantize_int8_l2(sub_W, sub_b)
        bq16_cal, m_q, p_delta = _calibrate_plain_bias(X_va_sub_bin, Wq, bq16, y_va, equiv_va, regimes_va, langs, fast_va)

        sparse_entries = []
        for fi, feat in enumerate(sub_vocab):
            row = Wq[fi]
            nz = np.nonzero(row)[0]
            if nz.size > 0:
                sparse_entries.append([feat, [[int(c), int(row[c])] for c in nz]])

        name = f"detect_{tier}"
        str_bytes = sum(len(s.encode("ascii", errors="ignore")) + 1 for s in sub_vocab)
        nnz = int((Wq != 0).sum())
        model_obj: dict[str, Any] = {
            "name": name,
            "feat_mode": "binary",
            "norm_mode": "l2",
            "languages": langs,
            "bias": [int(x) for x in bq16_cal],
            "scale": float(scale),
            "features": sparse_entries,
            "size_stats": {
                "features": len(sub_vocab),
                "nnz": nnz,
                "str_bytes": str_bytes,
                "total_bytes": str_bytes + len(sub_vocab) * 2 + nnz * 2 + len(bq16_cal) * 2,
            },
            "val_metrics": {k: v for k, v in m_q.items() if k != "per_lang_f1"},
            "val_per_lang_f1": m_q["per_lang_f1"],
            "hyperparams": {
                "tier": tier,
                "lbfgs_C": lbfgs_c,
                "alpha": alpha,
                "gamma": gamma,
                "class_balance": class_balance,
                "prune_features": pf,
                "prune_nnz": pnnz,
                "plain_bias_delta": p_delta,
            },
        }
        blob = pack_binary_blob(model_obj)
        gz = gzip.compress(blob, compresslevel=9)
        model_obj["size_stats"]["packed_bytes"] = len(blob)
        model_obj["size_stats"]["gzip_bytes"] = len(gz)

        out_p = ARTIFACTS_DIR / f"{name}.json"
        out_p.write_text(json.dumps(model_obj, separators=(",", ":")), encoding="utf-8")
        written[tier] = out_p

        reg = m_q["by_regime"]
        print(
            f"  {name:12s} | {len(blob)/1024:5.1f}KB ({len(gz)/1024:4.1f}KB gz) | "
            f"exact={m_q['exact_acc']*100:5.2f}% mF1={m_q['macro_f1']*100:5.2f}% "
            f"equiv={m_q['equiv']*100:5.2f}% plain={m_q['plain_acc']*100:5.2f}% | "
            f"full={reg['full']['exact_acc']*100:5.2f}% med={reg['med']['exact_acc']*100:5.2f}% "
            f"short={reg['short']['exact_acc']*100:5.2f}%/eq={reg['short']['equiv']*100:5.2f}% ({time.time()-ts:.1f}s)"
        )
    return written
