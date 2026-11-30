"""Evaluation, OOD limn fixture checks, and model-vs-model regression reporting."""

from __future__ import annotations

import json
import math
from collections import Counter
from pathlib import Path
from typing import Any

import numpy as np

from .dataset import load_equiv_u8, load_jsonl
from .export import pack_binary_blob
from .features import check_fast_prefix, extract_features
from .paths import FIXTURES_DIR, PROCESSED_DIR


class Int8Detector:
    """Bit-exact Python replica of the zero-alloc Go/Rust/TS/Zig sparse int8 runtime."""

    def __init__(self, model_path: Path) -> None:
        obj = json.loads(model_path.read_text(encoding="utf-8"))
        self.name: str = obj["name"]
        self.feat_mode: str = obj["feat_mode"]
        self.norm_mode: str = obj.get("norm_mode", "l2")
        self.langs: list[str] = obj["languages"]
        self.lang_to_id = {l: i for i, l in enumerate(self.langs)}
        self.bias = np.array(obj["bias"], dtype=np.int64)
        self.table: dict[str, list[tuple[int, int]]] = {
            feat: [(int(c), int(w)) for c, w in pairs]
            for feat, pairs in obj["features"]
        }
        self.packed_bytes: int = (
            obj["size_stats"]["packed_bytes"]
            if "size_stats" in obj and "packed_bytes" in obj["size_stats"]
            else len(pack_binary_blob(obj))
        )

    def predict(self, text: str) -> str:
        fast = check_fast_prefix(text)
        if fast is not None and fast in self.lang_to_id:
            return fast
        feats = extract_features(text, mode=self.feat_mode)
        if self.norm_mode == "l2":
            scores = np.zeros(len(self.langs), dtype=np.int64)
            hits = 0
            for k in feats:
                hits_list = self.table.get(k)
                if hits_list is not None:
                    hits += 1
                    for c, w in hits_list:
                        scores[c] += w
            mul = math.isqrt(hits * 256) if hits > 0 else 16
            return self.langs[int((scores * 256 + self.bias * mul).argmax())]
        scores_f = self.bias.astype(np.float32).copy()
        for k, v in feats.items():
            hits_list = self.table.get(k)
            if hits_list is not None:
                for c, w in hits_list:
                    scores_f[c] += v * w
        return self.langs[int(scores_f.argmax())]


def summarize_predictions(
    title: str,
    preds: list[str],
    y_true: list[str],
    langs: list[str],
    equiv_u8: np.ndarray | None = None,
    regimes: list[str] | None = None,
    *,
    verbose: bool = True,
) -> dict[str, Any]:
    lang_to_id = {l: i for i, l in enumerate(langs)}
    n = len(y_true)
    exact = np.array([p == t for p, t in zip(preds, y_true)], dtype=np.float64)
    equiv = None
    if equiv_u8 is not None and equiv_u8.shape[1] == len(langs):
        pids = np.array([lang_to_id.get(p, lang_to_id.get("plain", 0)) for p in preds])
        equiv = equiv_u8[np.arange(n), pids].astype(np.float64) / 255.0

    f1s: dict[str, float] = {}
    for l in langs:
        tp = sum(1 for p, t in zip(preds, y_true) if p == l and t == l)
        fp = sum(1 for p, t in zip(preds, y_true) if p == l and t != l)
        fn = sum(1 for p, t in zip(preds, y_true) if p != l and t == l)
        if tp + fn == 0:
            continue
        prec = tp / (tp + fp) if tp + fp > 0 else 0.0
        rec = tp / (tp + fn) if tp + fn > 0 else 0.0
        f1s[l] = (2 * prec * rec / (prec + rec)) if prec + rec > 0 else 0.0

    by_reg: dict[str, dict[str, float]] = {}
    if regimes is not None:
        for reg in ("full", "med", "short"):
            mask = np.array([r == reg for r in regimes])
            if mask.any():
                by_reg[reg] = {
                    "n": int(mask.sum()),
                    "exact_acc": float(exact[mask].mean()),
                    "equiv": float(equiv[mask].mean()) if equiv is not None else 0.0,
                }

    if verbose:
        print(f"\n=== {title} (N={n}) ===")
        print(
            f"  Overall : exact_acc={exact.mean()*100:.2f}%  macro_f1={np.mean(list(f1s.values()))*100:.2f}%"
            + (f"  highlight_equiv={equiv.mean()*100:.2f}%" if equiv is not None else "")
        )
        for reg, st in by_reg.items():
            eq_s = f"  equiv={st['equiv']*100:.2f}%" if equiv is not None else ""
            print(f"  {reg:8s}: n={st['n']:5d}  exact_acc={st['exact_acc']*100:.2f}%{eq_s}")
        plain_mask = np.array([t == "plain" for t in y_true])
        if plain_mask.any():
            print(f"  plain   : acc={exact[plain_mask].mean()*100:.2f}% (n={int(plain_mask.sum())})")
        worst = sorted(f1s.items(), key=lambda kv: kv[1])[:12]
        print("  Worst 12 langs (F1):", ", ".join(f"{k}:{v*100:.1f}%" for k, v in worst))
        conf = Counter((t, p) for p, t in zip(preds, y_true) if p != t)
        print("  Top 10 confusions  :", ", ".join(f"{t}->{p}({c})" for (t, p), c in conf.most_common(10)))

    return {
        "exact_acc": float(exact.mean()),
        "macro_f1": float(np.mean(list(f1s.values()))) if f1s else 0.0,
        "equiv": float(equiv.mean()) if equiv is not None else None,
        "by_regime": by_reg,
        "per_lang_f1": f1s,
    }


def eval_ood_fixtures(det: Int8Detector) -> dict[str, tuple[int, int]]:
    out: dict[str, tuple[int, int]] = {}
    det_path = FIXTURES_DIR / "detect.json"
    if det_path.exists():
        cases = json.loads(det_path.read_text(encoding="utf-8"))
        misses = []
        ok = 0
        for c in cases:
            pred = det.predict(c["src"])
            if pred == c["want"]:
                ok += 1
            else:
                misses.append((c.get("name", "?"), c["want"], pred))
        out["detect.json"] = (ok, len(cases))
        print(f"\n=== OOD fixtures/detect.json: {ok}/{len(cases)} ({ok/len(cases)*100:.1f}%) ===")
        if misses:
            print("  Misses:", misses[:15])

    tok_dir = FIXTURES_DIR / "tokens"
    if tok_dir.exists():
        tot, ok = 0, 0
        misses = []
        for p in sorted(tok_dir.glob("*.json")):
            if p.name == "edge.json":
                continue
            for c in json.loads(p.read_text(encoding="utf-8")):
                tot += 1
                pred = det.predict(c["src"])
                if pred == c["lang"]:
                    ok += 1
                else:
                    misses.append((c["name"], c["lang"], pred))
        out["tokens/*.json"] = (ok, tot)
        print(f"=== OOD fixtures/tokens/*.json: {ok}/{tot} ({ok/tot*100:.1f}%) ===")
        if misses:
            print("  Misses:", misses[:15])
    return out


def eval_model(
    model_path: Path,
    *,
    split: str = "val",
    check_ood: bool = True,
) -> dict[str, Any]:
    det = Int8Detector(model_path)
    rows = load_jsonl(PROCESSED_DIR / f"{split}.jsonl")
    equiv_p = PROCESSED_DIR / f"{split}_equiv.u8"
    equiv = load_equiv_u8(equiv_p) if equiv_p.exists() else None
    y_true = [r["lang"] for r in rows]
    regimes = [r["regime"] for r in rows]
    preds = [det.predict(r["text"]) for r in rows]

    sz_kb = det.packed_bytes / 1024
    res = summarize_predictions(f"Model {det.name} ({sz_kb:.1f} KB) on {split}", preds, y_true, det.langs, equiv, regimes)

    if check_ood:
        eval_ood_fixtures(det)
    return res


def compare_models(
    prev_model: Path,
    new_model: Path,
    *,
    split: str = "val",
    focus_lang: str | None = None,
) -> None:
    """Print regression delta between a previous model and a newly trained model on the same split."""
    rows = load_jsonl(PROCESSED_DIR / f"{split}.jsonl")
    equiv_p = PROCESSED_DIR / f"{split}_equiv.u8"
    equiv = load_equiv_u8(equiv_p) if equiv_p.exists() else None

    old_det = Int8Detector(prev_model)
    new_det = Int8Detector(new_model)
    y_true = [r["lang"] for r in rows]
    regimes = [r["regime"] for r in rows]

    shared = set(old_det.langs) & set(new_det.langs)
    old_preds = [old_det.predict(r["text"]) for r in rows]
    new_preds = [new_det.predict(r["text"]) for r in rows]

    old_m = summarize_predictions("prev", old_preds, y_true, new_det.langs, equiv, regimes, verbose=False)
    new_m = summarize_predictions("new", new_preds, y_true, new_det.langs, equiv, regimes, verbose=False)

    print(f"\n=== Regression Report ({prev_model.name} -> {new_model.name} on {split}) ===")
    print(f"  Overall Exact : {old_m['exact_acc']*100:5.2f}% -> {new_m['exact_acc']*100:5.2f}% ({(new_m['exact_acc']-old_m['exact_acc'])*100:+.2f} pp)")
    print(f"  Macro-F1      : {old_m['macro_f1']*100:5.2f}% -> {new_m['macro_f1']*100:5.2f}% ({(new_m['macro_f1']-old_m['macro_f1'])*100:+.2f} pp)")
    if old_m["equiv"] is not None and new_m["equiv"] is not None:
        print(f"  Highlight Eq  : {old_m['equiv']*100:5.2f}% -> {new_m['equiv']*100:5.2f}% ({(new_m['equiv']-old_m['equiv'])*100:+.2f} pp)")

    if focus_lang and focus_lang in new_m["per_lang_f1"]:
        print(f"  New lang '{focus_lang}' F1 : {new_m['per_lang_f1'][focus_lang]*100:.2f}%")

    deltas = [
        (l, (new_m["per_lang_f1"].get(l, 0.0) - old_m["per_lang_f1"].get(l, 0.0)) * 100.0)
        for l in sorted(shared)
        if l in new_m["per_lang_f1"] and l in old_m["per_lang_f1"]
    ]
    regressions = [(l, d) for l, d in sorted(deltas, key=lambda x: x[1]) if d <= -2.0]
    improvements = [(l, d) for l, d in sorted(deltas, key=lambda x: -x[1]) if d >= 2.0]
    if regressions:
        print("  Existing-lang regressions (<= -2pp):", ", ".join(f"{l}:{d:+.1f}pp" for l, d in regressions[:8]))
    else:
        print("  Existing-lang regressions (<= -2pp): NONE")
    if improvements:
        print("  Existing-lang gains (>= +2pp)      :", ", ".join(f"{l}:{d:+.1f}pp" for l, d in improvements[:8]))
