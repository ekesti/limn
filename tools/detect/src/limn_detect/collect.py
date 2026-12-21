"""Reusable multi-source corpus collector for limn-detect.

Supports:
  - bigcode/the-stack-smol-xl (87 languages by directory name)
  - Any public HuggingFace dataset via datasets-server /rows API
  - GitHub repositories (shallow --filter=blob:limit=200k clone in temp dir, auto-cleaned)
  - Local directories (for proprietary or experimental grammars)
"""

from __future__ import annotations

import hashlib
import io
import json
import os
import subprocess
import tempfile
from collections import Counter
from concurrent.futures import ThreadPoolExecutor, as_completed
from pathlib import Path
from typing import Any

import pyarrow.parquet as pq
import requests
from requests.adapters import HTTPAdapter
from urllib3.util.retry import Retry

from .dataset import valid_raw_for_lang
from .paths import RAW_DIR

SKIP_DIRS = frozenset((".git", "node_modules", "vendor", "dist", "build", "target", ".venv"))


def _http_session() -> requests.Session:
    s = requests.Session()
    retry = Retry(total=4, backoff_factor=0.5, status_forcelist=(429, 500, 502, 503, 504))
    adapter = HTTPAdapter(max_retries=retry)
    s.mount("https://", adapter)
    s.mount("http://", adapter)
    return s


def clean_source_text(text: str, min_chars: int = 30, max_chars: int = 12000) -> str | None:
    if not text or "\x00" in text:
        return None
    text = text.replace("\r\n", "\n").replace("\r", "\n")[:max_chars]
    s = text.strip()
    if len(s) < min_chars:
        return None
    lines = s.split("\n")
    if len(lines) == 1 and len(s) > 400:
        return None
    non_print = sum(1 for c in s[:1024] if ord(c) < 32 and c not in "\n\t")
    if non_print > 10:
        return None
    return text


def _hash_prefix(text: str) -> str:
    return hashlib.sha1(text[:1024].encode("utf-8", errors="ignore")).hexdigest()[:16]


def write_raw_jsonl(out_path: Path, rows: list[dict[str, Any]]) -> Path:
    out_path.parent.mkdir(parents=True, exist_ok=True)
    with out_path.open("w", encoding="utf-8") as f:
        for r in rows:
            f.write(json.dumps(r, ensure_ascii=False) + "\n")
    return out_path


def list_stack_smol_xl_langs() -> list[str]:
    r = _http_session().get("https://huggingface.co/api/datasets/bigcode/the-stack-smol-xl/tree/main/data", timeout=20)
    r.raise_for_status()
    return sorted(x["path"].split("/", 1)[1] for x in r.json() if x.get("type") == "directory")


def collect_from_stack_smol_xl(
    lang: str,
    hf_dir: str,
    *,
    target: int = 1200,
    max_per_repo: int = 15,
    out_path: Path | None = None,
) -> list[dict[str, Any]]:
    """Stream files for one language from bigcode/the-stack-smol-xl/data/<hf_dir>."""
    sess = _http_session()
    tree_url = f"https://huggingface.co/api/datasets/bigcode/the-stack-smol-xl/tree/main/data/{hf_dir}"
    r = sess.get(tree_url, timeout=30)
    r.raise_for_status()
    files = sorted(
        x["path"]
        for x in r.json()
        if x.get("type") == "file" and x["path"].endswith((".parquet", ".jsonl", ".json"))
    )
    if not files:
        raise RuntimeError(f"No data files found at bigcode/the-stack-smol-xl/data/{hf_dir}")

    rows: list[dict[str, Any]] = []
    seen: set[str] = set()
    repo_cnt: Counter[str] = Counter()

    for fp in files:
        if len(rows) >= target:
            break
        url = f"https://huggingface.co/datasets/bigcode/the-stack-smol-xl/resolve/main/{fp}"
        is_parquet = fp.endswith(".parquet")
        if is_parquet:
            with sess.get(url, timeout=180) as resp:
                resp.raise_for_status()
                pf = pq.ParquetFile(io.BytesIO(resp.content))
                avail = set(pf.schema_arrow.names)
                cols = [c for c in ("content", "repository_name", "path") if c in avail]
                tbl = pf.read(columns=cols)
                contents = tbl.column("content").to_pylist()
                repos = tbl.column("repository_name").to_pylist() if "repository_name" in cols else [None] * len(contents)
                paths = tbl.column("path").to_pylist() if "path" in cols else [""] * len(contents)
                records = zip(contents, repos, paths)
        else:
            def _iter_json_lines(stream_url: str):
                buf = bytearray()
                offset = 0
                for attempt in range(6):
                    headers = {"Accept-Encoding": "identity"}
                    if offset > 0:
                        headers["Range"] = f"bytes={offset}-"
                    try:
                        with sess.get(stream_url, headers=headers, timeout=180, stream=True) as resp:
                            if offset > 0 and resp.status_code == 416:
                                break
                            resp.raise_for_status()
                            if offset > 0 and resp.status_code != 206:
                                offset = 0
                                buf.clear()
                            for chunk in resp.iter_content(chunk_size=131072):
                                if not chunk:
                                    continue
                                offset += len(chunk)
                                buf.extend(chunk)
                                pos = 0
                                while True:
                                    nl = buf.find(b"\n", pos)
                                    if nl < 0:
                                        break
                                    line = bytes(buf[pos:nl]).strip()
                                    pos = nl + 1
                                    if not line:
                                        continue
                                    d = json.loads(line)
                                    yield (d.get("content", ""), d.get("repository_name"), d.get("path", ""))
                                if pos:
                                    del buf[:pos]
                        break
                    except (requests.exceptions.ChunkedEncodingError, requests.exceptions.ConnectionError):
                        if attempt == 5:
                            raise
                if buf:
                    line = bytes(buf).strip()
                    if line:
                        d = json.loads(line)
                        yield (d.get("content", ""), d.get("repository_name"), d.get("path", ""))
            records = _iter_json_lines(url)

        for i, (txt, rp, rel_path) in enumerate(records):
            if len(rows) >= target:
                break
            t = clean_source_text(str(txt))
            if not t or not valid_raw_for_lang(t, lang):
                continue
            repo_id = f"hf:{rp}" if rp else f"hf:unknown_{len(rows)}_{i}"
            if repo_cnt[repo_id] >= max_per_repo:
                continue
            h = _hash_prefix(t)
            if h in seen:
                continue
            seen.add(h)
            repo_cnt[repo_id] += 1
            rows.append(
                {
                    "lang": lang,
                    "repo": repo_id,
                    "path": str(rel_path or f"file_{len(rows)}.{lang}"),
                    "source": f"stack-smol-xl:{hf_dir}",
                    "text": t,
                }
            )

    dest = out_path or (RAW_DIR / f"hf_{lang}.jsonl")
    write_raw_jsonl(dest, rows)
    print(f"Collected {len(rows)} files for '{lang}' across {len(repo_cnt)} repos -> {dest.name}")
    return rows


def collect_from_hf_dataset(
    lang: str,
    dataset: str,
    *,
    config: str = "default",
    split: str = "train",
    target: int = 900,
    max_per_repo: int = 15,
    out_path: Path | None = None,
) -> list[dict[str, Any]]:
    """Fast paginated fetch from any public HuggingFace dataset via /rows API."""
    rows: list[dict[str, Any]] = []
    seen: set[str] = set()
    repo_cnt: Counter[str] = Counter()
    offset = 0

    sess = _http_session()
    while len(rows) < target and offset < target * 4:
        url = (
            f"https://datasets-server.huggingface.co/rows"
            f"?dataset={dataset}&config={config}&split={split}&offset={offset}&length=100"
        )
        r = sess.get(url, timeout=30)
        if r.status_code != 200:
            break
        batch = r.json().get("rows", [])
        if not batch:
            break
        offset += len(batch)
        for item in batch:
            row = item["row"]
            txt = (
                row.get("content")
                or row.get("code")
                or row.get("text")
                or row.get("source")
                or ""
            )
            t = clean_source_text(str(txt))
            if not t or not valid_raw_for_lang(t, lang):
                continue
            rp = (
                row.get("repo_name")
                or row.get("repository_name")
                or row.get("max_stars_repo_name")
                or row.get("repo")
                or f"row_{len(rows)}"
            )
            repo_id = f"hf:{dataset}:{str(rp)[:80]}"
            if repo_cnt[repo_id] >= max_per_repo:
                continue
            h = _hash_prefix(t)
            if h in seen:
                continue
            seen.add(h)
            repo_cnt[repo_id] += 1
            rows.append(
                {
                    "lang": lang,
                    "repo": repo_id,
                    "path": f"file_{len(rows)}.{lang}",
                    "source": f"hf:{dataset}",
                    "text": t,
                }
            )
            if len(rows) >= target:
                break

    dest = out_path or (RAW_DIR / f"hf_{lang}.jsonl")
    write_raw_jsonl(dest, rows)
    print(f"Collected {len(rows)} files for '{lang}' across {len(repo_cnt)} repos -> {dest.name}")
    return rows


def _scan_dir_for_lang(
    root: Path,
    lang: str,
    repo_id: str,
    exts: set[str],
    max_files: int,
    source: str,
    filenames: set[str] | None = None,
) -> list[dict[str, Any]]:
    rows: list[dict[str, Any]] = []
    fnames = filenames or set()
    for p in root.rglob("*"):
        if len(rows) >= max_files:
            break
        if not p.is_file() or (SKIP_DIRS & set(p.parts)):
            continue
        name_low = p.name.lower()
        if not any(name_low.endswith(e) for e in exts) and name_low not in fnames:
            continue
        try:
            sz = p.stat().st_size
            if sz < 30 or sz > 200_000:
                continue
            txt = p.read_text(encoding="utf-8", errors="ignore")
        except Exception:
            continue
        t = clean_source_text(txt)
        if not t:
            continue
        rows.append(
            {
                "lang": lang,
                "repo": repo_id,
                "path": str(p.relative_to(root)),
                "source": source,
                "text": t,
            }
        )
    return rows


def collect_from_github_repos(
    lang: str,
    repos: list[str],
    extensions: list[str],
    *,
    filenames: list[str] | None = None,
    max_per_repo: int = 80,
    workers: int = 6,
    out_path: Path | None = None,
) -> list[dict[str, Any]]:
    """Shallow-clone GitHub repos into a temp directory, extract matching files, and clean up."""
    exts = {e.lower() if e.startswith(".") else f".{e.lower()}" for e in extensions}
    fnames = {fn.lower() for fn in (filenames or [])}
    env = {**os.environ, "GIT_TERMINAL_PROMPT": "0"}
    all_rows: list[dict[str, Any]] = []
    seen: set[str] = set()

    with tempfile.TemporaryDirectory(prefix=f"limn_detect_{lang}_") as tmp:
        tmp_dir = Path(tmp)

        def fetch_one(repo: str) -> list[dict[str, Any]]:
            dest = tmp_dir / repo.replace("/", "__")
            try:
                r = subprocess.run(
                    [
                        "git", "clone", "--depth", "1", "--single-branch",
                        "--filter=blob:limit=200k", "--quiet",
                        f"https://github.com/{repo}.git", str(dest),
                    ],
                    env=env,
                    timeout=90,
                    capture_output=True,
                )
                if r.returncode != 0:
                    return []
            except Exception:
                return []
            return _scan_dir_for_lang(dest, lang, f"gh:{repo}", exts, max_per_repo, "github", filenames=fnames)

        with ThreadPoolExecutor(max_workers=workers) as ex:
            for fut in as_completed([ex.submit(fetch_one, rp) for rp in repos]):
                for row in fut.result():
                    h = _hash_prefix(row["text"])
                    if h not in seen:
                        seen.add(h)
                        all_rows.append(row)

    dest = out_path or (RAW_DIR / f"gh_{lang}.jsonl")
    write_raw_jsonl(dest, all_rows)
    n_repos = len({r["repo"] for r in all_rows})
    print(f"Collected {len(all_rows)} files for '{lang}' across {n_repos} repos -> {dest.name}")
    return all_rows


def collect_from_local_dir(
    lang: str,
    directory: Path,
    extensions: list[str],
    *,
    filenames: list[str] | None = None,
    max_files: int = 500,
    out_path: Path | None = None,
) -> list[dict[str, Any]]:
    """Collect matching files from a local directory (grouping top-level subdirs as distinct repos)."""
    exts = {e.lower() if e.startswith(".") else f".{e.lower()}" for e in extensions}
    fnames = {fn.lower() for fn in (filenames or [])}
    rows: list[dict[str, Any]] = []
    seen: set[str] = set()

    subdirs = [d for d in sorted(directory.iterdir()) if d.is_dir() and d.name not in SKIP_DIRS]
    if len(subdirs) >= 3:
        per_sub = max(20, max_files // len(subdirs))
        for sd in subdirs:
            for row in _scan_dir_for_lang(sd, lang, f"local:{sd.name}", exts, per_sub, "local", filenames=fnames):
                h = _hash_prefix(row["text"])
                if h not in seen:
                    seen.add(h)
                    rows.append(row)
    else:
        for row in _scan_dir_for_lang(directory, lang, f"local:{directory.name}", exts, max_files, "local", filenames=fnames):
            h = _hash_prefix(row["text"])
            if h not in seen:
                seen.add(h)
                rows.append(row)

    dest = out_path or (RAW_DIR / f"local_{lang}.jsonl")
    write_raw_jsonl(dest, rows)
    n_repos = len({r["repo"] for r in rows})
    print(f"Collected {len(rows)} files for '{lang}' across {n_repos} local groups -> {dest.name}")
    return rows
