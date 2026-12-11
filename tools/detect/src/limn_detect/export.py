"""Compact model binary sizing, tools/detect/model.json writer, codegen, and Go parity verification."""

from __future__ import annotations

import json
import math
import struct
import subprocess
import tempfile
from pathlib import Path
from typing import Any

from .dataset import load_jsonl, rebuild_scorer, run_repo_cmd
from .paths import CONFIG_PATH, FIXTURES_DIR, MODEL_PATH, PROCESSED_DIR, REPO_ROOT, SCORER_BIN


def _fnv32(s: str) -> int:
    h = 2166136261
    for b in s.encode("ascii"):
        h ^= b
        h = (h * 16777619) & 0xFFFFFFFF
    return h


def pack_binary_blob(model: dict[str, Any]) -> bytes:
    """Canonical compact binary format matching runtime u32-hash + u16-off + u8-cnt + 2B entries."""
    out = bytearray()
    for x in model["bias"]:
        out.extend(struct.pack("<h", int(x)))
    off = 0
    entries = bytearray()
    for feat, pairs in model["features"]:
        out.extend(struct.pack("<IHB", _fnv32(feat), off, len(pairs)))
        for c, w in pairs:
            entries.append(int(c) & 0xFF)
            entries.append(int(w) & 0xFF)
        off += len(pairs)
    out.extend(entries)
    return bytes(out)


def update_detect_parity(
    model_path: Path = MODEL_PATH,
    parity_path: Path | None = None,
) -> Path:
    """Regenerate fixtures/detect_parity.json scores from `model_path`."""
    from .evaluate import Int8Detector
    from .features import extract_features

    target = parity_path or (FIXTURES_DIR / "detect_parity.json")
    if not target.exists():
        return target
    det = Int8Detector(model_path)
    cases = json.loads(target.read_text(encoding="utf-8"))
    for tc in cases:
        scores = [0] * len(det.langs)
        hits = 0
        for k in extract_features(tc["src"]):
            hl = det.table.get(k)
            if hl is not None:
                hits += 1
                for c, w in hl:
                    scores[c] += w
        mul = math.isqrt(hits * 256) if hits > 0 else 16
        ranked = sorted(
            range(len(det.langs)),
            key=lambda c: (scores[c] * 256 + int(det.bias[c]) * mul, -c),
            reverse=True,
        )
        tc["hits"] = hits
        tc["top"] = [{"lang": det.langs[c], "score": scores[c]} for c in ranked[:3]]
    target.write_text(json.dumps(cases, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
    print(f"Updated {len(cases)} detect parity cases -> {target}")
    return target


def write_limn_model(model_path: Path, out_path: Path = MODEL_PATH) -> Path:
    """Write compact sorted runtime-only JSON to tools/detect/model.json."""
    model = json.loads(model_path.read_text(encoding="utf-8"))
    features = sorted(model["features"], key=lambda kv: kv[0])
    payload: dict[str, Any] = {
        "name": model["name"],
        "languages": model["languages"],
        "bias": [int(x) for x in model["bias"]],
        "features": [[k, [[int(c), int(w)] for c, w in pairs]] for k, pairs in features],
    }

    out_path.parent.mkdir(parents=True, exist_ok=True)
    out_path.write_text(json.dumps(payload, separators=(",", ":"), ensure_ascii=True) + "\n", encoding="utf-8")

    nnz = sum(len(p) for _, p in features)
    blob = pack_binary_blob(payload)
    print(
        f"Wrote '{payload['name']}' -> {out_path} "
        f"({len(payload['languages'])} langs, {len(features)} feats, {nnz} nnz, "
        f"{len(blob)/1024:.1f} KB bin / {out_path.stat().st_size/1024:.1f} KB json)"
    )
    if out_path.resolve() == MODEL_PATH.resolve():
        update_detect_parity(out_path)
    return out_path


def run_limn_gen() -> None:
    """Regenerate Go, Rust, TypeScript, and Zig tables from syntax/ and themes/."""
    run_repo_cmd(REPO_ROOT, "bun tools/compiler/index.ts")


def verify_go_parity(
    model_path: Path = MODEL_PATH,
    *,
    split: str = "val",
    workers: int = 16,
    run_bench: bool = False,
) -> None:
    """Verify 0 allocs/op and 100% bit-exact Go limn.Detect vs Python parity on `split`."""
    from .evaluate import Int8Detector

    det = Int8Detector(model_path)
    data_path = PROCESSED_DIR / f"{split}.jsonl"
    rows = load_jsonl(data_path)
    py_preds = [det.predict(r["text"]) for r in rows]

    rebuild_scorer()
    with tempfile.NamedTemporaryFile("w", suffix=".txt", delete=False, encoding="utf-8") as tf:
        go_preds_path = Path(tf.name)

    try:
        subprocess.run(
            [
                str(SCORER_BIN),
                "-in", str(data_path),
                "-langs", str(CONFIG_PATH),
                "-out-detect", str(go_preds_path),
                "-workers", str(workers),
            ],
            check=True,
        )
        go_preds = go_preds_path.read_text(encoding="utf-8").splitlines()
        if len(go_preds) != len(py_preds):
            raise RuntimeError(f"Prediction count mismatch: go={len(go_preds)} py={len(py_preds)}")
        mismatches = [
            (i, py_preds[i], go_preds[i])
            for i in range(len(py_preds))
            if py_preds[i] != go_preds[i]
        ]
        if mismatches:
            sample = ", ".join(f"#{i}:py={p}/go={g}" for i, p, g in mismatches[:10])
            raise RuntimeError(f"Go/Python parity failed: {len(mismatches)}/{len(py_preds)} mismatches ({sample})")
        print(f"Go/Python parity: {len(py_preds)}/{len(py_preds)} exact (0 mismatches on {split})")

        run_repo_cmd(REPO_ROOT, "go test -count=1 -run 'TestDetect' .")
        if run_bench:
            run_repo_cmd(REPO_ROOT, "go test -bench=BenchmarkDetect -benchmem -run=^$ .")
    finally:
        go_preds_path.unlink(missing_ok=True)
