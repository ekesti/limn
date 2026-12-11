"""CLI for limn's offline language-detection training toolchain (tools/detect)."""

from __future__ import annotations

import argparse
import json
import shutil
import sys
import tempfile
from pathlib import Path

from .collect import (
    collect_from_github_repos,
    collect_from_hf_dataset,
    collect_from_local_dir,
    collect_from_stack_smol_xl,
    list_stack_smol_xl_langs,
)
from .corpus import DEFAULT_REPO, DEFAULT_TARGET, pack_corpus, publish_corpus, pull_corpus
from .dataset import build_splits, list_limn_languages, run_scorer
from .evaluate import Int8Detector, compare_models, eval_model
from .export import run_limn_gen, update_detect_parity, verify_go_parity, write_limn_model
from .model import SIZE_TIERS, train_tiers
from .paths import ARTIFACTS_DIR, DATA_DIR, MODEL_PATH, RAW_DIR, load_config, load_languages, register_language


def _csv(val: str | None) -> list[str]:
    if not val:
        return []
    return [x.strip() for x in val.split(",") if x.strip()]


def cmd_list_hf(_args: argparse.Namespace) -> None:
    cfg = load_config()
    used = set(cfg.get("stack_smol_xl", {}).values())
    all_dirs = list_stack_smol_xl_langs()
    avail = [d for d in all_dirs if d not in used]
    print(f"bigcode/the-stack-smol-xl languages ({len(all_dirs)} total, {len(avail)} not yet in configs/languages.json):")
    print("  Available:", ", ".join(avail))


def cmd_pull_corpus(args: argparse.Namespace) -> None:
    pull_corpus(
        url=args.url,
        sha256=args.sha256,
        dest_dir=Path(args.dest),
        force=args.force,
    )


def cmd_sync_corpus(args: argparse.Namespace) -> None:
    dest_dir = Path(args.dest)
    raw_dir = dest_dir / "raw"
    if not args.skip_pull:
        pull_corpus(dest_dir=dest_dir, force=args.force)

    cfg = load_config()
    present: set[str] = set()
    if raw_dir.exists():
        for p in sorted(raw_dir.glob("*.jsonl")):
            with p.open("r", encoding="utf-8") as f:
                for line in f:
                    if not line.strip():
                        continue
                    try:
                        present.add(json.loads(line)["lang"])
                    except Exception:
                        continue

    missing = [l for l in cfg.get("languages", []) if l not in present]
    if not missing:
        print(f"All {len(cfg.get('languages', []))} configured languages already present in {raw_dir}.")
        return

    print(f"Collecting raw corpus for {len(missing)} missing language(s): {', '.join(missing)}")
    stack_map = cfg.get("stack_smol_xl", {})
    custom_map = cfg.get("custom_sources", {})
    collected = 0
    for lang in missing:
        if lang in stack_map:
            rows = collect_from_stack_smol_xl(
                lang,
                stack_map[lang],
                target=args.target,
                max_per_repo=args.max_per_repo,
                out_path=raw_dir / f"hf_{lang}.jsonl",
            )
            if rows:
                collected += 1
        elif lang in custom_map:
            src = custom_map[lang]
            repos = src.get("repos", [])
            exts = src.get("extensions", [])
            fnames = src.get("filenames")
            if not repos or not (exts or fnames):
                print(f"WARNING: skipping '{lang}' (custom_sources needs repos + extensions/filenames).")
                continue
            rows = collect_from_github_repos(
                lang,
                repos,
                exts,
                filenames=fnames,
                max_per_repo=args.max_per_repo,
                workers=args.workers,
                out_path=raw_dir / f"gh_{lang}.jsonl",
            )
            if rows:
                collected += 1
        else:
            print(f"WARNING: '{lang}' has no source in stack_smol_xl or custom_sources; skipping.")
    print(f"Synced {collected}/{len(missing)} missing language(s) into {raw_dir}.")


def cmd_update_parity(args: argparse.Namespace) -> None:
    update_detect_parity(Path(args.model))


def cmd_pack_corpus(args: argparse.Namespace) -> None:
    pack_corpus(
        version=args.version,
        out_dir=Path(args.out_dir),
        raw_dir=Path(args.raw_dir),
        repo=args.repo,
        allow_missing=args.allow_missing,
    )


def cmd_publish_corpus(args: argparse.Namespace) -> None:
    publish_corpus(
        version=args.version,
        repo=args.repo,
        target=args.target,
        raw_dir=Path(args.raw_dir),
        dry_run=args.dry_run,
        allow_missing=args.allow_missing,
        keep_dir=Path(args.keep_dir) if args.keep_dir else None,
    )


def cmd_check_langs(_args: argparse.Namespace) -> None:
    limn_langs = list_limn_languages()
    cfg_langs = sorted(load_languages())
    model_langs = sorted(json.loads(MODEL_PATH.read_text(encoding="utf-8"))["languages"]) if MODEL_PATH.exists() else []

    print(
        f"limn grammars: {len(limn_langs)} | configs/languages.json: {len(cfg_langs)} | "
        f"tools/detect/model.json: {len(model_langs)}"
    )
    missing_cfg = sorted(set(limn_langs) - set(cfg_langs))
    missing_model = sorted(set(limn_langs) - set(model_langs))
    extra_cfg = sorted(set(cfg_langs) - set(limn_langs))
    if missing_cfg:
        print("  Missing in configs/languages.json:", ", ".join(missing_cfg))
    if missing_model:
        print("  Missing in tools/detect/model.json:", ", ".join(missing_model))
    if extra_cfg:
        print("  In configs/languages.json but not in limn:", ", ".join(extra_cfg))
    if not missing_cfg and not missing_model and not extra_cfg:
        print("  All language lists match 100%.")


def cmd_add_lang(args: argparse.Namespace) -> None:
    lang = args.lang.strip().lower()
    repos = _csv(args.repos)
    exts = _csv(args.ext)
    filenames = _csv(args.filenames)

    if not any((args.hf_stack, args.hf_dataset, repos, args.local_dir)):
        raise SystemExit(
            "Error: specify at least one data source: --hf-stack, --hf-dataset, --repos (+ --ext/--filenames), or --local-dir (+ --ext/--filenames)."
        )
    if (repos or args.local_dir) and not (exts or filenames):
        raise SystemExit("Error: --ext or --filenames is required when using --repos or --local-dir.")

    added = register_language(
        lang,
        hf_stack_dir=args.hf_stack,
        github_repos=repos or None,
        extensions=exts or None,
        filenames=filenames or None,
    )
    print(f"[1/6] Language '{lang}' {'registered' if added else 'updated'} in configs/languages.json ({len(load_languages())} langs total).")

    print(f"[2/6] Collecting raw corpus for '{lang}'...")
    total_rows = 0
    if args.hf_stack:
        rows = collect_from_stack_smol_xl(
            lang, args.hf_stack, target=args.target, max_per_repo=args.max_per_repo,
            out_path=RAW_DIR / f"hf_{lang}.jsonl",
        )
        total_rows += len(rows)
    if args.hf_dataset:
        rows = collect_from_hf_dataset(
            lang, args.hf_dataset, config=args.hf_config, split=args.hf_split,
            target=args.target, max_per_repo=args.max_per_repo,
            out_path=RAW_DIR / f"hfds_{lang}.jsonl",
        )
        total_rows += len(rows)
    if repos:
        rows = collect_from_github_repos(
            lang, repos, exts, filenames=filenames or None, max_per_repo=args.max_per_repo,
            out_path=RAW_DIR / f"gh_{lang}.jsonl",
        )
        total_rows += len(rows)
    if args.local_dir:
        rows = collect_from_local_dir(
            lang, Path(args.local_dir), exts, filenames=filenames or None, max_files=args.target,
            out_path=RAW_DIR / f"local_{lang}.jsonl",
        )
        total_rows += len(rows)

    if total_rows == 0:
        raise SystemExit(f"Error: collected 0 files for '{lang}'. Check source names/extensions.")
    if args.collect_only:
        print(f"Done (--collect-only). Collected {total_rows} files for '{lang}'. Run `limn-detect build && limn-detect train --apply` when ready.")
        return

    tiers = list(SIZE_TIERS) if args.all_tiers else _csv(args.tier)
    primary_tier = "41kb" if "41kb" in tiers else tiers[0]

    prev_snapshot: Path | None = None
    tmp_dir: tempfile.TemporaryDirectory[str] | None = None
    if MODEL_PATH.exists():
        tmp_dir = tempfile.TemporaryDirectory(prefix="limn_detect_prev_")
        prev_snapshot = Path(tmp_dir.name) / MODEL_PATH.name
        shutil.copy2(MODEL_PATH, prev_snapshot)

    try:
        print("[3/6] Rebuilding strictly repo-disjoint train/val/test splits...")
        build_splits(max_per_lang=args.max_per_lang, quiet=True)

        print("[4/6] Running Go highlight scorer across all grammars...")
        run_scorer(workers=args.workers)

        print(f"[5/6] Training L2-hypersphere int8 model(s): {', '.join(tiers)}...")
        written = train_tiers(tiers, workers=min(8, args.workers))
        new_model = written[primary_tier]

        if prev_snapshot is not None:
            compare_models(prev_snapshot, new_model, split="val", focus_lang=lang)
        else:
            eval_model(new_model, split="val")

        print(f"[6/6] Writing tools/detect/model.json, running codegen, and verifying Go parity...")
        write_limn_model(new_model)
        run_limn_gen()
        if not args.skip_verify:
            verify_go_parity(MODEL_PATH, split="val", workers=args.workers)
        print(f"\nLanguage '{lang}' integrated into tools/detect/model.json and all 4 targets.")
    finally:
        if tmp_dir is not None:
            tmp_dir.cleanup()


def cmd_build(args: argparse.Namespace) -> None:
    build_splits(max_per_lang=args.max_per_lang, seed=args.seed, quiet=args.quiet)
    if not args.skip_scorer:
        run_scorer(workers=args.workers)


def cmd_train(args: argparse.Namespace) -> None:
    tiers = list(SIZE_TIERS) if args.all_tiers else _csv(args.tiers)
    written = train_tiers(
        tiers,
        alpha=args.alpha,
        gamma=args.gamma,
        lbfgs_c=args.lbfgs_c,
        class_balance=args.class_balance,
        prior_scale=args.prior_scale,
        auto_scale_budget=not args.no_auto_scale,
        workers=args.workers,
    )
    if args.apply:
        primary_tier = "41kb" if "41kb" in written else tiers[0]
        write_limn_model(written[primary_tier])
        run_limn_gen()
        if not args.skip_verify:
            verify_go_parity(MODEL_PATH, split="val", workers=args.workers)


def cmd_eval(args: argparse.Namespace) -> None:
    model_p = Path(args.model)
    if args.compare_to:
        compare_models(Path(args.compare_to), model_p, split=args.split, focus_lang=args.focus_lang)
    else:
        eval_model(model_p, split=args.split, check_ood=not args.no_ood)


def cmd_apply(args: argparse.Namespace) -> None:
    model_p = Path(args.model)
    write_limn_model(model_p)
    run_limn_gen()
    if args.verify or args.bench:
        verify_go_parity(MODEL_PATH, split=args.split, workers=args.workers, run_bench=args.bench)


def cmd_verify(args: argparse.Namespace) -> None:
    verify_go_parity(Path(args.model), split=args.split, workers=args.workers, run_bench=args.bench)


def cmd_predict(args: argparse.Namespace) -> None:
    det = Int8Detector(Path(args.model))
    if args.files:
        for fp in args.files:
            text = Path(fp).read_text(encoding="utf-8", errors="ignore")
            print(f"{det.predict(text):12s}  {fp}")
    else:
        text = sys.stdin.read()
        print(det.predict(text))


def build_parser() -> argparse.ArgumentParser:
    p = argparse.ArgumentParser(prog="limn-detect", description="Offline language-detection training toolchain for limn.")
    sub = p.add_subparsers(dest="command", required=True)

    al = sub.add_parser("add-lang", help="One-command add/update a language: collect -> build -> scorer -> train -> apply -> gen -> verify.")
    al.add_argument("lang", help="Canonical limn language name (e.g. elixir, haskell, odin)")
    al.add_argument("--hf-stack", help="Directory name inside bigcode/the-stack-smol-xl/data/ (see `limn-detect list-hf`)")
    al.add_argument("--hf-dataset", help="Public HuggingFace dataset id (owner/name)")
    al.add_argument("--hf-config", default="default", help="HF dataset config name")
    al.add_argument("--hf-split", default="train", help="HF dataset split name")
    al.add_argument("--repos", help="Comma-separated GitHub owner/repo list")
    al.add_argument("--local-dir", help="Local directory of sample source files")
    al.add_argument("--ext", help="Comma-separated file extensions (e.g. .ex,.exs)")
    al.add_argument("--filenames", help="Comma-separated exact filenames (case-insensitive, e.g. Justfile,.gitignore)")
    al.add_argument("--target", type=int, default=1200, help="Target raw files to collect")
    al.add_argument("--max-per-repo", type=int, default=40, help="Max files per repository")
    al.add_argument("--max-per-lang", type=int, default=1200, help="Max raw files per language when building splits")
    al.add_argument("--tier", default="41kb", help="Comma-separated size tier(s) to retrain (24kb,32kb,41kb,52kb,62kb,80kb)")
    al.add_argument("--all-tiers", action="store_true", help="Retrain all 5 Pareto size tiers")
    al.add_argument("--workers", type=int, default=16, help="Parallel worker count for scorer & feature extraction")
    al.add_argument("--collect-only", action="store_true", help="Only register language & collect raw data (skip retrain)")
    al.add_argument("--skip-verify", action="store_true", help="Skip Go parity & zero-alloc verification")
    al.set_defaults(func=cmd_add_lang)

    pc = sub.add_parser("pull-corpus", help="Download and verify the pinned raw training corpus snapshot into tools/detect/data/.")
    pc.add_argument("--force", action="store_true", help="Re-download and overwrite existing files under data/raw/")
    pc.add_argument("--dest", default=str(DATA_DIR), help="Destination data directory (default: tools/detect/data)")
    pc.add_argument("--url", help="Override corpus archive URL")
    pc.add_argument("--sha256", help="Override expected SHA-256 hex digest (empty string skips verification)")
    pc.set_defaults(func=cmd_pull_corpus)

    sc = sub.add_parser("sync-corpus", help="Pull pinned corpus snapshot and collect any configured languages missing from data/raw/.")
    sc.add_argument("--force", action="store_true", help="Re-download pinned corpus archive")
    sc.add_argument("--skip-pull", action="store_true", help="Skip downloading pinned archive and only collect missing languages")
    sc.add_argument("--dest", default=str(DATA_DIR), help="Destination data directory (default: tools/detect/data)")
    sc.add_argument("--target", type=int, default=1200, help="Target raw files for HF sources")
    sc.add_argument("--max-per-repo", type=int, default=40, help="Max files per repository")
    sc.add_argument("--workers", type=int, default=8, help="Parallel GitHub clone workers")
    sc.set_defaults(func=cmd_sync_corpus)

    up = sub.add_parser("update-parity", help="Regenerate fixtures/detect_parity.json scores from model.json.")
    up.add_argument("--model", default=str(MODEL_PATH))
    up.set_defaults(func=cmd_update_parity)

    pk = sub.add_parser("pack-corpus", help="Audit tools/detect/data/raw/ and build a deterministic .tar.xz + .sha256 + release notes.")
    pk.add_argument("--version", help="Corpus release tag (default: auto-increment from configs/languages.json, never starts with 'v')")
    pk.add_argument("--out-dir", default=str(ARTIFACTS_DIR / "corpus"), help="Output directory for archive, checksum, and release notes")
    pk.add_argument("--raw-dir", default=str(RAW_DIR), help="Raw corpus directory (default: tools/detect/data/raw)")
    pk.add_argument("--repo", default=DEFAULT_REPO, help=f"GitHub owner/repo for release notes (default: {DEFAULT_REPO})")
    pk.add_argument("--allow-missing", action="store_true", help="Allow packing when some configured languages have no raw files")
    pk.set_defaults(func=cmd_pack_corpus)

    pb = sub.add_parser(
        "publish-corpus",
        help="Audit, pack, publish a GitHub Release on the corpus repo via `gh`, and update configs/languages.json.",
    )
    pb.add_argument("--version", help="Corpus release tag (default: auto-increment from configs/languages.json, never starts with 'v')")
    pb.add_argument("--repo", default=DEFAULT_REPO, help=f"GitHub owner/repo (default: {DEFAULT_REPO})")
    pb.add_argument("--target", default=DEFAULT_TARGET, help=f"Branch or commit SHA for the release tag (default: {DEFAULT_TARGET})")
    pb.add_argument("--raw-dir", default=str(RAW_DIR), help="Raw corpus directory (default: tools/detect/data/raw)")
    pb.add_argument("--keep-dir", help="Keep packed archive/checksum/notes in this directory instead of cleaning up")
    pb.add_argument("--dry-run", action="store_true", help="Audit and pack locally, then print the gh command and config diff without publishing")
    pb.add_argument("--allow-missing", action="store_true", help="Allow publishing when some configured languages have no raw files")
    pb.set_defaults(func=cmd_publish_corpus)

    cl = sub.add_parser("check-langs", help="Check language parity across limn grammars, configs/languages.json, and tools/detect/model.json.")
    cl.set_defaults(func=cmd_check_langs)

    lh = sub.add_parser("list-hf", help="List languages available in bigcode/the-stack-smol-xl.")
    lh.set_defaults(func=cmd_list_hf)

    b = sub.add_parser("build", help="Rebuild strictly repo-disjoint train/val/test splits & run Go highlight scorer.")
    b.add_argument("--max-per-lang", type=int, default=1200)
    b.add_argument("--seed", type=int, default=42)
    b.add_argument("--workers", type=int, default=16)
    b.add_argument("--skip-scorer", action="store_true")
    b.add_argument("--quiet", action="store_true")
    b.set_defaults(func=cmd_build)

    t = sub.add_parser("train", help="Train 4-stage L2-hypersphere int8 detector model(s).")
    t.add_argument("--tiers", default="41kb", help="Comma-separated tiers: 24kb,32kb,41kb,52kb,62kb,80kb")
    t.add_argument("--all-tiers", action="store_true", help="Train all 5 Pareto tiers")
    t.add_argument("--alpha", type=float, default=0.60, help="CE weight in Highlight-Equiv mixed loss (1.0 = pure CE)")
    t.add_argument("--gamma", type=float, default=6.0, help="Highlight-equivalence sharpening exponent")
    t.add_argument("--lbfgs-c", type=float, default=4.0, help="Stage 1 L-BFGS inverse regularization C")
    t.add_argument("--class-balance", type=float, default=0.45, help="Class frequency balance power")
    t.add_argument("--prior-scale", type=float, default=1.0, help="Stage 4 popularity prior multiplier (0 disables)")
    t.add_argument("--no-auto-scale", action="store_true", help="Do not auto-scale budgets when num_langs > 59")
    t.add_argument("--workers", type=int, default=8)
    t.add_argument("--apply", action="store_true", help="Write tools/detect/model.json, run `just gen`, and verify Go parity")
    t.add_argument("--skip-verify", action="store_true", help="Skip Go parity verification when --apply is set")
    t.set_defaults(func=cmd_train)

    e = sub.add_parser("eval", help="Evaluate model on val/test and fixtures/.")
    e.add_argument("--model", default=str(MODEL_PATH))
    e.add_argument("--split", choices=["val", "test"], default="val")
    e.add_argument("--compare-to", help="Previous model JSON to compute regression diff against")
    e.add_argument("--focus-lang", help="Highlight a specific language's F1 in regression diff")
    e.add_argument("--no-ood", action="store_true", help="Skip fixtures/ checks")
    e.set_defaults(func=cmd_eval)

    ap = sub.add_parser("apply", help="Write a trained tier JSON to tools/detect/model.json and run `just gen`.")
    ap.add_argument("--model", default=str(ARTIFACTS_DIR / "detect_41kb.json"))
    ap.add_argument("--verify", action="store_true", help="Verify Go/Python parity and zero allocations")
    ap.add_argument("--bench", action="store_true", help="Run Go BenchmarkDetect -benchmem")
    ap.add_argument("--split", choices=["val", "test"], default="val")
    ap.add_argument("--workers", type=int, default=16)
    ap.set_defaults(func=cmd_apply)

    v = sub.add_parser("verify", help="Verify 100% Go/Python bit-exact parity and Go zero-allocation tests.")
    v.add_argument("--model", default=str(MODEL_PATH))
    v.add_argument("--split", choices=["val", "test"], default="val")
    v.add_argument("--workers", type=int, default=16)
    v.add_argument("--bench", action="store_true", help="Also run Go BenchmarkDetect -benchmem")
    v.set_defaults(func=cmd_verify)

    pr = sub.add_parser("predict", help="Predict language for one or more files (or stdin).")
    pr.add_argument("files", nargs="*", help="Files to classify (reads stdin if omitted)")
    pr.add_argument("--model", default=str(MODEL_PATH))
    pr.set_defaults(func=cmd_predict)

    return p


def main(argv: list[str] | None = None) -> None:
    parser = build_parser()
    args = parser.parse_args(argv)
    args.func(args)
