"""Canonical paths and language configuration loader for tools/detect."""

from __future__ import annotations

import json
from pathlib import Path
from typing import Any

ROOT = Path(__file__).resolve().parent.parent.parent
REPO_ROOT = ROOT.parent.parent
MODEL_PATH = ROOT / "model.json"
FIXTURES_DIR = REPO_ROOT / "fixtures"

CONFIG_PATH = ROOT / "configs" / "languages.json"
DATA_DIR = ROOT / "data"
RAW_DIR = DATA_DIR / "raw"
PROCESSED_DIR = DATA_DIR / "processed"
CACHE_DIR = DATA_DIR / "cache"
ARTIFACTS_DIR = ROOT / "artifacts"
SCORER_DIR = ROOT / "scorer"
SCORER_BIN = SCORER_DIR / "scorer"


def load_config() -> dict[str, Any]:
    return json.loads(CONFIG_PATH.read_text(encoding="utf-8"))


def save_config(cfg: dict[str, Any]) -> None:
    cfg["languages"] = sorted(set(cfg["languages"]))
    CONFIG_PATH.write_text(json.dumps(cfg, indent=2) + "\n", encoding="utf-8")


def load_languages() -> list[str]:
    return list(load_config()["languages"])


def load_corpus_spec() -> dict[str, str]:
    corpus = load_config().get("corpus", {})
    return {str(k): str(v) for k, v in corpus.items()}


def save_corpus_spec(version: str, url: str, sha256: str) -> None:
    cfg = load_config()
    updated: dict[str, Any] = {"corpus": {"version": version, "url": url, "sha256": sha256}}
    for k, v in cfg.items():
        if k != "corpus":
            updated[k] = v
    save_config(updated)


def load_popularity_tiers() -> tuple[set[str], set[str], set[str]]:
    tiers = load_config().get("popularity_tiers", {})
    return set(tiers.get("core", ())), set(tiers.get("niche", ())), set(tiers.get("superset", ()))


def register_language(
    lang: str,
    *,
    hf_stack_dir: str | None = None,
    github_repos: list[str] | None = None,
    extensions: list[str] | None = None,
    filenames: list[str] | None = None,
) -> bool:
    """Register a language in configs/languages.json. Returns True if newly added."""
    cfg = load_config()
    added = lang not in cfg["languages"]
    if added:
        cfg["languages"].append(lang)
    if hf_stack_dir:
        cfg.setdefault("stack_smol_xl", {})[lang] = hf_stack_dir
    if github_repos or extensions or filenames:
        custom = cfg.setdefault("custom_sources", {})
        entry = custom.get(lang, {})
        if github_repos:
            entry["repos"] = sorted(set(entry.get("repos", [])) | set(github_repos))
        if extensions:
            norm_exts = [e if e.startswith(".") else f".{e}" for e in extensions]
            entry["extensions"] = sorted(set(entry.get("extensions", [])) | set(norm_exts))
        if filenames:
            entry["filenames"] = sorted(set(entry.get("filenames", [])) | set(filenames))
        custom[lang] = entry
    save_config(cfg)
    return added
